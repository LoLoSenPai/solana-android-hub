import { createHmac } from "node:crypto";
import { SecurityRepository } from "@hub/database";
import { requestCandidates, verifyRequestCandidate, type RequestCandidate } from "./app-requests-catalog";
import { listCatalog } from "./catalog-service";
import { database, hubConfig } from "./runtime";

const security = new SecurityRepository(database);
const environment = hubConfig.appEnvironment;
const limit = 20;

function digest(value: string) {
  const pepper = hubConfig.sessionPepper ?? (environment === "local" ? "local-development-session-pepper-v1" : null);
  if (!pepper) throw new Error("Missing session pepper");
  return createHmac("sha256", pepper).update(`app-requests|${environment}|${value}`).digest();
}

export async function allowAppRequest(request: Request, packageName?: string) {
  const ip = request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  async function allow(routeClass: string, maximum: number, seconds: number, subject = "") {
    const windowMs = seconds * 1000;
    const start = Math.floor(Date.now() / windowMs) * windowMs;
    const result = await security.consumeRateLimit({
      routeClass, limit: maximum, bucketStart: new Date(start), expiresAt: new Date(start + 2 * windowMs),
      subjectHash: digest(`${routeClass}|${start}|${ip}|${subject}`)
    });
    return result.allowed;
  }
  if (request.method === "GET") return allow("app_request_search", 90, 60);
  // Limit IPs independently of the visitor UUID, which a client can freely regenerate.
  return await allow("app_request_write", 30, 300)
    && (!packageName || await allow("app_request_package", 6, 3600, packageName));
}

export async function getAppRequestCounts(packageNames: readonly string[]): Promise<Map<string, number>> {
  if (!packageNames.length) return new Map();
  const rows = await database<{ package_name: string; count: number }[]>`
    select package_name, count(*)::int as count from hub.app_requests
    where environment = ${environment} and package_name = any(${[...packageNames]}::text[])
    group by package_name
  `;
  return new Map(rows.map((row) => [row.package_name, row.count]));
}

async function availablePackages() {
  const apps = await listCatalog({ channel: "approved" });
  return new Set(apps.filter((app) => !app.latestRelease.previewOnly).map((app) => app.latestRelease.packageName));
}

function matches(candidate: RequestCandidate, query: string) {
  return candidate.name.toLowerCase().includes(query) || candidate.packageName.toLowerCase().includes(query);
}

async function savedRequests(available: Set<string>, query: string) {
  const rows = await database<(RequestCandidate & { count: number })[]>`
    select package_name as "packageName", display_name as name, publisher, count from (
      select distinct on (package_name) package_name, display_name, publisher,
        (count(*) over (partition by package_name))::int as count
      from hub.app_requests
      where environment = ${environment} and not (package_name = any(${[...available]}::text[]))
      order by package_name, requested_at desc, visitor_hash
    ) ranked
    where strpos(lower(display_name), ${query}) > 0 or strpos(lower(package_name), ${query}) > 0
    order by count desc, display_name, package_name limit ${limit}
  `;
  return [...rows];
}

export async function listAppRequests(query: string) {
  const search = query.toLowerCase();
  const available = await availablePackages();
  if (!search) {
    const saved = await savedRequests(available, "");
    if (!saved.length) return saved;
    const candidates = await requestCandidates().catch(() => []);
    const icons = new Map(candidates.map((app) => [app.packageName, app.iconUrl]));
    return saved.map((app) => ({ ...app, iconUrl: icons.get(app.packageName) }));
  }
  const candidates = await requestCandidates().catch(() => null);
  if (!candidates) {
    const saved = await savedRequests(available, search);
    if (saved.length) return saved;
    throw new Error("Search unavailable");
  }
  const results = candidates.filter((app) => !available.has(app.packageName) && matches(app, search));
  const counts = await getAppRequestCounts(results.map((app) => app.packageName));
  const rank = (app: RequestCandidate) => {
    const name = app.name.toLowerCase();
    if (name === search || app.packageName.toLowerCase() === search) return 0;
    return name.startsWith(search) ? 1 : 2;
  };
  return results.map(({ name, publisher, packageName, iconUrl }) =>
    ({ name, publisher, packageName, iconUrl, count: counts.get(packageName) ?? 0 }))
    .sort((a, b) => rank(a) - rank(b) || b.count - a.count || a.name.localeCompare(b.name)).slice(0, limit);
}

export async function setAppRequest(input: { packageName: string; visitorId: string; requested: boolean }) {
  const { packageName, visitorId, requested } = input;
  const visitorHash = digest(`visitor|${packageName}|${visitorId.toLowerCase()}`);
  // Withdrawal remains possible even after publication or a provider outage.
  const candidate = requested ? await verifyRequestCandidate(packageName) : null;
  if (requested && !candidate) return "APP_NOT_FOUND";
  if (requested && (await availablePackages()).has(packageName)) return "APP_ALREADY_AVAILABLE";
  return database.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('app_requests'), hashtext(${packageName}))`;
    if (candidate) {
      await tx`
        insert into hub.app_requests (environment, package_name, visitor_hash, display_name, publisher)
        values (${environment}, ${packageName}, ${visitorHash}, ${candidate.name}, ${candidate.publisher})
        on conflict do nothing
      `;
    } else {
      await tx`
        delete from hub.app_requests
        where environment = ${environment} and package_name = ${packageName} and visitor_hash = ${visitorHash}
      `;
    }
    const [row] = await tx<{ count: number }[]>`
      select count(*)::int as count from hub.app_requests where environment = ${environment} and package_name = ${packageName}
    `;
    return { requested, count: row!.count };
  });
}

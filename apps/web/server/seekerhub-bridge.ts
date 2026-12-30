import type { CatalogAppDto } from "@hub/api-client";
import { z } from "zod";
import { readLimitedJson } from "./limited-json";
import { isMintOrWallet, reply } from "./seekerhub-handler";

const identity = z.strictObject({
  appMint: z.string().refine(isMintOrWallet),
  packageName: z.string().max(255).regex(/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/)
});
type Identity = z.infer<typeof identity>;
const publicPage = identity.extend({ liveId: z.uuidv4().nullable() });
const disabled = { enabled: false, origin: null, liveId: null };

function requestedApp(request: Request) {
  const params = new URL(request.url).searchParams;
  if (params.size !== 2) return null;
  const result = identity.safeParse(Object.fromEntries(params));
  return result.success ? result.data : null;
}

// A fresh public navigation hint, never a publisher claim or a download grant.
export async function feedbackPage(request: Request) {
  const app = requestedApp(request);
  if (!app || process.env.SEEKERHUB_BRIDGE_ENABLED !== "true") return reply(200, disabled);
  const localPort = process.env.SEEKERHUB_LOCAL_PORT;
  const origin = process.env.APP_ENV === "local" && localPort && /^\d{4,5}$/.test(localPort)
    ? "http://127.0.0.1:" + localPort : "https://seeker-hub.lololabs.xyz";
  try {
    const url = new URL("/api/store-feedback/page", origin);
    url.search = new URLSearchParams(app).toString();
    const response = await fetch(url, {
      signal: AbortSignal.timeout(2200), redirect: "error", cache: "no-store", credentials: "omit"
    });
    if (response.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) {
      return reply(200, disabled);
    }
    const result = publicPage.parse(await readLimitedJson(response, 1024));
    if (result.appMint !== app.appMint || result.packageName !== app.packageName) return reply(200, disabled);
    return reply(200, { enabled: true, origin, ...result });
  } catch {
    return reply(200, disabled);
  }
}

export async function distributionListing(request: Request, find: (app: Identity) => Promise<readonly CatalogAppDto[]>) {
  const app = requestedApp(request);
  if (!app || process.env.SEEKERHUB_BRIDGE_ENABLED !== "true") return reply(404, {});
  try {
    const matches = await find(app);
    const item = matches[0];
    if (matches.length !== 1 || !item || item.appMint !== app.appMint || item.latestRelease.packageName !== app.packageName ||
      item.latestRelease.previewOnly || item.latestRelease.trust.distributionConsent !== "active" ||
      item.latestRelease.trust.solanaMobileApproval !== "verified_approved") return reply(404, {});
    return reply(200, { ...app, slug: item.slug });
  } catch {
    return reply(503, {});
  }
}

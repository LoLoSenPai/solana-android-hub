import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET, POST } from "../app/api/v1/requests/route";
import { getAppRequestCounts, setAppRequest } from "../server/app-requests";
import { database } from "../server/runtime";

const mocks = vi.hoisted(() => ({ lookup: vi.fn(), catalogue: vi.fn() }));
vi.mock("next/cache", () => ({ unstable_cache: (read: () => unknown) => read }));
vi.mock("../server/solana-mobile-approval-provider", () => ({
  OfficialSolanaMobileApprovalProvider: class { lookupLatestVisibleRelease = mocks.lookup; }
}));
vi.mock("../server/catalog-service", () => ({ listCatalog: mocks.catalogue }));
vi.mock("../server/runtime", async () => {
  const { connectDatabase } = await import("@hub/database");
  return {
    database: connectDatabase(process.env.DATABASE_TEST_URL ?? "postgres://127.0.0.1:1/disabled"),
    hubConfig: { appEnvironment: "local", hubOrigin: "https://dapport.app" }
  };
});

// Only run against a migrated disposable database. Both upstream services are simulated.
describe.skipIf(!process.env.DATABASE_TEST_URL)("app requests (PostgreSQL)", () => {
  const packageName = "qa.p" + randomUUID().replaceAll("-", "");
  const visitorId = randomUUID();
  const endpoint = "https://dapport.app/api/v1/requests";
  const ip = randomUUID();
  const headers = { "content-type": "application/json", "x-real-ip": ip };
  const post = (requested: boolean, visitor: string = visitorId) => POST(new Request(endpoint, {
    method: "POST", headers, body: JSON.stringify({ packageName, visitorId: visitor, requested })
  }));
  const get = async (q = "") => {
    const response = await GET(new Request(endpoint + "?q=" + encodeURIComponent(q), { headers }));
    expect(response.status).toBe(200);
    return (await response.json() as { items: unknown[] }).items;
  };
  const iconUrl = "https://solanaappstore.com/a/" + "a".repeat(64) + ".png";
  const app = {
    androidPackage: packageName, status: "active", removedAt: null,
    lastRelease: { displayName: "Hillside - Launcher", publisherDetails: { name: "KLKR Studio", twitter: "@exampleQA", supportEmail: "private@example.org" }, icon: { uri: iconUrl } }
  };
  const savedItem = { packageName, name: "Hillside - Launcher", publisher: "KLKR Studio", xHandle: "exampleQA", iconUrl, count: 0 };
  const item = { ...savedItem, category: "productivity" };
  const available = [{ latestRelease: { packageName, previewOnly: false } }];
  const fetchTracker = vi.fn((url: string) => {
    if (url.endsWith("?package=" + packageName)) return Promise.resolve(Response.json({ app }));
    const edges = [app, app, { ...app, androidPackage: "test.removed", status: "removed" }].map((node) => ({ node }));
    const wallets = Array.from({ length: 23 }, (_, i) => ({ node: {
      ...app, androidPackage: `com.test.wallet${i}`,
      lastRelease: { displayName: `Wallet ${i}`, publisherDetails: { name: "Wallet Lab" } }
    } }));
    return Promise.resolve(Response.json({ data: { explore: { units: { edges: [
      { node: { category: { name: "Productivity & Utility" }, dApps: { edges } } },
      { node: { category: { name: "Top Picks" }, dApps: { edges } } },
      { node: { category: { name: "Wallets" }, dApps: { edges: wallets } } }
    ] } } } }));
  });

  beforeAll(() => {
    vi.stubGlobal("fetch", fetchTracker);
    mocks.lookup.mockResolvedValue({ status: "visible", androidPackage: packageName });
    mocks.catalogue.mockResolvedValue([]);
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await database`delete from hub.app_requests where environment = 'local' and package_name = ${packageName}`;
    await database.end();
  });

  it("searches cached active listings by name or package, deduplicates and omits installable apps", async () => {
    expect(await get("HILLSIDE")).toEqual([item]);
    expect(await get("KLKR Studio")).toEqual([item]);
    expect(await get(packageName)).toEqual([item]);
    expect(fetchTracker).toHaveBeenCalledTimes(1);
    expect(fetchTracker.mock.calls[0]?.[0]).toBe("https://seekertracker.com/api/dappstore?status=active");
    expect(mocks.lookup).not.toHaveBeenCalled();
    mocks.catalogue.mockResolvedValueOnce(available);
    expect(await get("Hillside")).toEqual([]);
  });

  it("filters before ranking and paginating and never leaks installable or unrelated apps", async () => {
    const page = async (params: string) => {
      const response = await GET(new Request(endpoint + "?" + params, { headers }));
      expect(response.status).toBe(200);
      return await response.json() as { items: typeof item[]; nextOffset: number | null };
    };
    mocks.catalogue.mockResolvedValue([{ latestRelease: { packageName: "com.test.wallet1", previewOnly: false } }]);
    try {
      const first = await page("category=wallets&browse=1");
      expect(first.items).toHaveLength(20);
      expect(first.nextOffset).toBe(20);
      const last = await page("category=wallets&offset=20");
      expect(last.nextOffset).toBeNull();
      const all = [...first.items, ...last.items];
      expect(new Set(all.map(app => app.packageName)).size).toBe(22);
      expect(all.every(app => app.category === "wallets" && app.packageName !== "com.test.wallet1")).toBe(true);
      expect((await page("category=wallets&q=Hillside")).items).toEqual([]);
      expect((await page("q=Wallet%202")).items[0]?.packageName).toBe("com.test.wallet2");
      expect((await page("category=productivity&browse=1")).items).toEqual([item]);
      expect((await page("browse=1")).items).toHaveLength(20);
    } finally {
      mocks.catalogue.mockResolvedValue([]);
    }
  });

  it("serializes concurrent retries, stores a package-scoped digest and counts independent visitors", async () => {
    const first = await Promise.all([post(true), post(true, visitorId.toUpperCase())]);
    for (const response of first) expect(await response.json()).toEqual({ requested: true, count: 1 });
    const second = randomUUID();
    expect(await (await post(true, second)).json()).toEqual({ requested: true, count: 2 });
    expect(await get()).toContainEqual({ ...savedItem, count: 2 });
    expect(await get(packageName)).toEqual([{ ...item, count: 2 }]);
    expect((await getAppRequestCounts([packageName])).get(packageName)).toBe(2);
    const rows = await database`select * from hub.app_requests where package_name = ${packageName}`;
    expect(rows).toHaveLength(2);
    expect(rows[0]?.visitor_hash).toHaveLength(32);
    for (const value of [ip, visitorId, second]) expect(JSON.stringify(rows)).not.toContain(value);
    mocks.catalogue.mockResolvedValue(available);
    expect(await get()).not.toContainEqual({ ...savedItem, count: 2 });
    expect((await post(true)).status).toBe(409);
    const checks = mocks.lookup.mock.calls.length;
    for (const visitor of [visitorId, visitorId, second]) {
      expect(await (await post(false, visitor)).json()).toEqual({ requested: false, count: visitor === second ? 0 : 1 });
    }
    expect(mocks.lookup.mock.calls).toHaveLength(checks);
    mocks.catalogue.mockResolvedValue([]);
  });

  it("refuses a mismatch, a hidden app and an unavailable provider without recording a vote", async () => {
    const input = { packageName, visitorId, requested: true };
    fetchTracker.mockResolvedValueOnce(Response.json({ app: { ...app, androidPackage: "some.other" } }));
    expect(await setAppRequest(input)).toBe("APP_NOT_FOUND");
    mocks.lookup.mockResolvedValueOnce({ status: "not_visible" });
    expect(await setAppRequest(input)).toBe("APP_NOT_FOUND");
    mocks.lookup.mockResolvedValueOnce({ status: "unavailable" });
    await expect(setAppRequest(input)).rejects.toThrow("Store unavailable");
    expect((await getAppRequestCounts([packageName])).has(packageName)).toBe(false);
  });

  it("limits repeated submissions even if the visitor rotates the UUID", async () => {
    const origin = randomUUID();
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      const request = new Request(endpoint, {
        method: "POST", headers: { ...headers, "x-real-ip": origin },
        body: JSON.stringify({ packageName, requested: true, visitorId: randomUUID() })
      });
      statuses.push((await POST(request)).status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 429]);
  });
});

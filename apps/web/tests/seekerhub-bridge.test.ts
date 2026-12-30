import { HubApiClient, type CatalogAppDto } from "@hub/api-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as page } from "../app/api/v1/integrations/seekerhub/page/route";
import { GET as listing } from "../app/api/v1/integrations/seekerhub/listing/route";
import { distributionListing } from "../server/seekerhub-bridge";

const app = { appMint: "1".repeat(32), packageName: "test.pilot" };
const origin = "https://seeker-hub.lololabs.xyz";
const liveId = "dfcc07ff-8614-48b3-aeb0-531d62c18a05";
const query = new URLSearchParams(app).toString();
const request = (search = query) => new Request("https://dapport.app/api/v1/integrations/seekerhub/page?" + search, {
  headers: { cookie: "local-only=1", authorization: "Bearer do-not-forward" }
});

beforeEach(() => {
  vi.stubEnv("SEEKERHUB_BRIDGE_ENABLED", "true");
  vi.stubEnv("APP_ENV", "production");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("feedback navigation", () => {
  it("only sends app identity and lets the mobile client consume the public result", async () => {
    vi.stubEnv("SEEKERHUB_LOCAL_PORT", "3100");
    const upstream = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ...app, liveId }));
    vi.stubGlobal("fetch", upstream);
    const api = new HubApiClient("https://dapport.app", async input => {
      expect(new Request(input).url).toBe(request().url);
      const response = await page(request());
      expect(response.headers.get("cache-control")).toBe("no-store");
      return response;
    });
    expect(await api.getAppFeedback(app.appMint, app.packageName)).toEqual({ ...app, liveId });
    const [target, init] = upstream.mock.calls[0]!;
    expect(target).toEqual(new URL(origin + "/api/store-feedback/page?" + query));
    const { signal, ...options } = init!;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(options).toEqual({ cache: "no-store", credentials: "omit", redirect: "error" });
  });

  it("allows setup but offers no public page when missing or private", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(Response.json({ ...app, liveId: null })));
    expect(await (await page(request())).json()).toEqual({ ...app, liveId: null, enabled: true, origin });
  });

  it("does not contact the other service for invalid queries or a disabled bridge", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    for (const bad of [query + "&appMint=x", query + "&wallet=x", "packageName=a.b&appMint=bad", ""]) {
      expect(await (await page(request(bad))).json()).toMatchObject({ enabled: false });
    }
    vi.stubEnv("SEEKERHUB_BRIDGE_ENABLED", "false");
    expect(await (await page(request())).json()).toMatchObject({ enabled: false });
    expect((await distributionListing(request(), fetch)).status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("hides controls for unavailable or mismatched services", async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(Response.json({ ...app, liveId, packageName: "wrong.app" }))
      .mockResolvedValueOnce(Response.json({ ...app, liveId, appMint: "123" }))
      .mockResolvedValueOnce(Response.json({ ...app, liveId: "x".repeat(2000) }))
      .mockResolvedValueOnce(Response.json({ ...app, liveId, privateData: true }))
      .mockResolvedValueOnce(Response.json({ ...app, liveId }, { status: 503 }));
    vi.stubGlobal("fetch", fetch);
    for (let i = 0; i < 6; i++) expect(await (await page(request())).json()).toEqual({ enabled: false, origin: null, liveId: null });
  });
});

describe("approved Dapport listing", () => {
  const trust = { distributionConsent: "active", solanaMobileApproval: "verified_approved" };
  const latestRelease = { packageName: app.packageName, apkUrl: "secret", previewOnly: false, trust };
  const item = { appMint: app.appMint, slug: "hello", latestRelease };
  it("does not expose APKs, versions or publisher data", async () => {
    const response = await distributionListing(request(), () => Promise.resolve([item as CatalogAppDto]));
    expect(await response.json()).toEqual({ ...app, slug: "hello" });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it.each([
    [], [item, item], [{ ...item, appMint: "other" }],
    [{ ...item, latestRelease: { ...latestRelease, packageName: "a.b" } }],
    [{ ...item, latestRelease: { ...latestRelease, previewOnly: true } }],
    [{ ...item, latestRelease: { ...latestRelease, trust: { ...trust, distributionConsent: "revoked" } } }],
    [{ ...item, latestRelease: { ...latestRelease, trust: { ...trust, solanaMobileApproval: "unknown" } } }]
  ].map(items => ({ items })))("suppresses ineligible and ambiguous matches %#", async ({ items }) => {
    const response = await distributionListing(request(), () => Promise.resolve(items as CatalogAppDto[]));
    expect(response.status).toBe(404);
  });
});

// Opt in only with the disposable Dapport fixture. No writes or wallet.
if (process.env.REVIEW_DAPPORT_LISTING === "true") {
  it("reads only the expected listing from the local approved catalogue", async () => {
    vi.stubEnv("APP_ENV", "local");
    const db = new URL(process.env.DATABASE_URL!);
    expect(db.hostname).toBe("127.0.0.1");
    const mint = process.env.ALLOWED_PREVIEW_APP_MINTS!;
    const identity = { appMint: mint, packageName: "com.lololabs.hubfixture" };
    const response = await listing(request(new URLSearchParams(identity).toString()));
    if (process.env.REVIEW_DAPPORT_WITHDRAWN === "true") {
      expect(response.status).toBe(404);
    } else {
      expect(await response.json()).toEqual({ ...identity, slug: "hub-install-fixture" });
    }
    expect((await listing(request(new URLSearchParams({ ...identity, packageName: "wrong.app" }).toString()))).status).toBe(404);
    const { database } = await import("../server/runtime");
    await database.end();
  });
}

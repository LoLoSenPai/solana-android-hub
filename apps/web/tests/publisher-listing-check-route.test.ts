import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "../app/api/v1/publisher/listing-check/route";
import type * as CatalogSources from "../server/app-requests-catalog";

const mocks = vi.hoisted(() => ({
  allow: vi.fn(), official: vi.fn(), candidates: vi.fn(), catalog: vi.fn(), counts: vi.fn()
}));
vi.mock("../server/app-requests", () => ({ allowAppRequest: mocks.allow, getAppRequestCounts: mocks.counts }));
vi.mock("../server/app-requests-catalog", async (importOriginal) => ({
  ...await importOriginal<typeof CatalogSources>(),
  requestCandidates: mocks.candidates
}));
vi.mock("../server/public-store-index", () => ({ lookupPublicRelease: mocks.official }));
vi.mock("../server/catalog-service", () => ({ listCatalog: mocks.catalog }));

const packageName = "app.hillside";
const endpoint = "https://dapport.app/api/v1/publisher/listing-check";
const visible = { status: "visible", androidPackage: packageName, versionCode: 42n, sourceReference: "provider details" };
const tracker = {
  packageName, name: "Tracked title", publisher: "Tracked studio", iconUrl: "https://example.com/icon.png",
  versionCode: "42", versionName: "4.2", contactEmail: "studio@example.com"
};
const release = {
  packageName, previewOnly: false, versionCode: "41", versionName: "4.1", apkUrl: "https://example.com/example.apk",
  trust: { releaseAuthenticity: "server_binary_valid", solanaMobileApproval: "verified_approved" }
};
const listing = { name: "Dapport title", slug: "example", publisher: null, iconUrl: null, latestRelease: release };

function get(query = `?package=${packageName}`) {
  return GET(new Request(endpoint + query));
}

describe("public publisher listing check", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.allow.mockResolvedValue(true);
    mocks.official.mockResolvedValue(visible);
    mocks.candidates.mockResolvedValue([tracker]);
    mocks.catalog.mockResolvedValue([]);
    mocks.counts.mockResolvedValue(new Map([[packageName, 8]]));
  });
  afterEach(() => { vi.useRealTimers(); });

  it("returns selected public fields, keeping the official and Dapport versions separate", async () => {
    mocks.catalog.mockResolvedValue([listing]);
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      kind: "checked", packageName, name: listing.name, publisher: tracker.publisher, iconUrl: tracker.iconUrl, count: 8,
      store: { status: "visible", versionCode: "42", versionName: "4.2" },
      live: { slug: listing.slug, versionCode: "41", versionName: "4.1" }
    });
    expect(mocks.official).toHaveBeenCalledExactlyOnceWith(packageName);
    expect(mocks.catalog).toHaveBeenCalledExactlyOnceWith({ channel: "approved" });
    expect(mocks.counts).toHaveBeenCalledExactlyOnceWith([packageName]);
  });

  it("ignores nonmatching, preview and unapproved local releases and mismatched tracker versions", async () => {
    mocks.catalog.mockResolvedValue([
      { ...listing, latestRelease: { ...release, packageName: "app.hillside.demo" } },
      { ...listing, latestRelease: { ...release, previewOnly: true } },
      { ...listing, latestRelease: { ...release, trust: { ...release.trust, solanaMobileApproval: "unknown" } } }
    ]);
    mocks.candidates.mockResolvedValue([{ ...tracker, packageName: "app.hillside.demo" }, { ...tracker, versionCode: "41" }]);
    expect(await (await get()).json()).toMatchObject({
      name: tracker.name, store: { status: "visible", versionCode: "42", versionName: null }, live: null
    });
  });

  it.each(["not_visible", "unavailable"])("keeps a local listing independent when the official status is %s", async (status) => {
    mocks.catalog.mockResolvedValue([listing]);
    mocks.official.mockResolvedValue({ ...visible, status });
    expect(await (await get()).json()).toMatchObject({
      name: listing.name, store: { status }, live: { slug: listing.slug, versionCode: "41", versionName: "4.1" }
    });
    expect(mocks.candidates).not.toHaveBeenCalled();
  });

  it("uses the verified local version name if tracker enrichment fails", async () => {
    mocks.catalog.mockResolvedValue([{ ...listing, latestRelease: { ...release, versionCode: "42" } }]);
    mocks.candidates.mockRejectedValue(new Error("Tracker down"));
    expect(await (await get()).json()).toMatchObject({
      store: { status: "visible", versionCode: "42", versionName: "4.1" }
    });
  });

  it("returns confirmed official data when the tracker exceeds its deadline", async () => {
    vi.useFakeTimers();
    mocks.candidates.mockReturnValue(new Promise(() => {}));
    const response = get();
    await vi.advanceTimersByTimeAsync(2000);
    expect(await (await response).json()).toMatchObject({
      kind: "checked", name: null, count: 8, store: { status: "visible", versionCode: "42", versionName: null }
    });
  });

  it("validates and rate limits requests before checking upstream sources", async () => {
    for (const query of ["", "?package=app", `?package=${packageName}&package=${packageName}`, `?package=app.${"a".repeat(252)}`]) {
      expect((await get(query)).status).toBe(400);
    }
    expect(mocks.allow).not.toHaveBeenCalled();
    mocks.allow.mockResolvedValue(false);
    expect((await get()).status).toBe(429);
    expect(mocks.official).not.toHaveBeenCalled();
    expect(mocks.catalog).not.toHaveBeenCalled();
    expect(mocks.candidates).not.toHaveBeenCalled();
    expect(mocks.counts).not.toHaveBeenCalled();
  });

  it("returns a generic temporary error if the local count cannot be read", async () => {
    mocks.counts.mockRejectedValue(new Error("database details"));
    const response = await get();
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).not.toContain("database details");
  });
});

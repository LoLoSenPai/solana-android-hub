import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadListingPreview, publisherStatsSchema } from "../app/publisher/publisher-preview";

const lookup = vi.fn<typeof fetch>();
const signal = new AbortController().signal;
const packageName = "app.hillside";
const requested = { packageName, name: "Example", publisher: "A studio", count: 8 };
const release = {
  packageName, previewOnly: false,
  trust: { releaseAuthenticity: "server_binary_valid", solanaMobileApproval: "verified_approved" }
};
const listing = { name: "Example", slug: "example", publisher: null, latestRelease: release };

beforeEach(() => {
  lookup.mockReset();
  vi.stubGlobal("fetch", lookup);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("publisher listing preview", () => {
  it("uses only the exact requested package and its aggregate count before sign-in", async () => {
    lookup.mockResolvedValueOnce(Response.json({ items: [] }))
      .mockResolvedValueOnce(Response.json({ items: [
        { ...requested, packageName: "app.hillside.demo", count: 300 },
        { ...requested, logo: "https://example.com/image.jpg" }
      ] }));
    await expect(loadListingPreview(packageName, signal)).resolves.toEqual({
      kind: "requested", name: "Example", publisher: "A studio", count: 8
    });
    expect(lookup).toHaveBeenLastCalledWith("/api/v1/requests?q=app.hillside", { signal, cache: "no-store" });
  });

  it("links to an existing eligible listing without contacting the requests service", async () => {
    lookup.mockResolvedValueOnce(Response.json({ items: [listing] }));
    await expect(loadListingPreview(packageName, signal)).resolves.toEqual({
      kind: "live", name: "Example", publisher: null, slug: "example"
    });
    expect(lookup).toHaveBeenCalledOnce();
    expect(lookup).toHaveBeenCalledWith("/api/v1/catalog?channel=approved&query=app.hillside", { signal, cache: "no-store" });
  });

  it("never promotes partial matches, previews or unconfirmed versions to live listings", async () => {
    lookup.mockResolvedValueOnce(Response.json({ items: [
      { ...listing, latestRelease: { ...release, packageName: "app.hillside.demo" } },
      { ...listing, latestRelease: { ...release, previewOnly: true } },
      { ...listing, latestRelease: { ...release, trust: { ...release.trust, solanaMobileApproval: "unknown" } } }
    ] })).mockResolvedValueOnce(Response.json({ items: [] }));
    await expect(loadListingPreview(packageName, signal)).resolves.toEqual({ kind: "missing" });
  });

  it("distinguishes an unavailable service from an empty search", async () => {
    lookup.mockResolvedValueOnce(Response.json({ items: [] })).mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(loadListingPreview(packageName, signal)).resolves.toEqual({ kind: "unavailable" });
  });

  it("rejects malformed package names before any request", async () => {
    await expect(loadListingPreview("app.hillside?extra", signal)).resolves.toEqual({ kind: "invalid" });
    expect(lookup).not.toHaveBeenCalled();
  });
});

it("keeps install intents distinct and rejects unavailable or invalid counts instead of showing zero", () => {
  const counts = { requests: 0, views: 27, installIntents: 2 };
  expect(publisherStatsSchema.parse(counts)).toEqual(counts);
  expect(publisherStatsSchema.safeParse({ requests: 0, views: 27, installs: 2 }).success).toBe(false);
  expect(publisherStatsSchema.safeParse({ ...counts, requests: -1 }).success).toBe(false);
});

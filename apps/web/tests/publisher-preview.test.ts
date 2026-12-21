import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadListingPreview, publisherStatsSchema } from "../app/publisher/publisher-preview";

const lookup = vi.fn<typeof fetch>();
const signal = new AbortController().signal;
const packageName = "app.hillside";
const checked = {
  kind: "checked", packageName, name: "Example", publisher: "A studio", iconUrl: "https://example.com/image.jpg", count: 8,
  store: { status: "visible", versionCode: "40", versionName: "4.0" },
  live: { slug: "example", versionCode: "35", versionName: "3.5" }
};

beforeEach(() => {
  lookup.mockReset();
  vi.stubGlobal("fetch", lookup);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("publisher listing preview", () => {
  it("loads both public release statuses and the aggregate count in one request", async () => {
    lookup.mockResolvedValueOnce(Response.json(checked));
    await expect(loadListingPreview(packageName, signal)).resolves.toEqual(checked);
    expect(lookup).toHaveBeenCalledExactlyOnceWith("/api/v1/publisher/listing-check?package=app.hillside", { signal, cache: "no-store" });
  });

  it("preserves a full package name longer than the catalogue search limit", async () => {
    const longPackage = `app.${"a".repeat(251)}`;
    lookup.mockResolvedValueOnce(Response.json({ ...checked, packageName: longPackage }));
    await expect(loadListingPreview(longPackage, signal)).resolves.toMatchObject({ kind: "checked", packageName: longPackage });
    expect(lookup.mock.calls[0]?.[0]).toBe(`/api/v1/publisher/listing-check?package=${longPackage}`);
  });

  it("keeps official availability independent of the public Dapport release", async () => {
    lookup.mockResolvedValueOnce(Response.json({ ...checked, store: { status: "unavailable" } }));
    await expect(loadListingPreview(packageName, signal)).resolves.toMatchObject({
      kind: "checked", store: { status: "unavailable" }, live: checked.live
    });
  });

  it.each([
    { ...checked, packageName: "app.hillside.demo" },
    { ...checked, count: -1 },
    { ...checked, store: { status: "visible", versionCode: 40 } }
  ])("rejects an incorrect response for the requested package", async (body) => {
    lookup.mockResolvedValueOnce(Response.json(body));
    await expect(loadListingPreview(packageName, signal)).resolves.toEqual({ kind: "unavailable" });
  });

  it("returns unavailable on service failure or an aborted request", async () => {
    lookup.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(loadListingPreview(packageName, signal)).resolves.toEqual({ kind: "unavailable" });
    lookup.mockRejectedValueOnce(new DOMException("Aborted", "AbortError"));
    await expect(loadListingPreview(packageName, AbortSignal.abort())).resolves.toEqual({ kind: "unavailable" });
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

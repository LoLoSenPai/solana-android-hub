import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AvailableRequests } from "../app/catalog/AppRequests";
import { storeIcon } from "../app/catalog/store-icon";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchCandidates, readRequests, requestKey, setRequested, storeRequests, submitRequest } from "../app/catalog/requests";

const app = { packageName: "org.example.game", name: "Puzzle" };
const request = vi.fn<typeof fetch>();
const cache = new Map<string, string>();

beforeEach(() => {
  cache.clear();
  request.mockReset();
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => cache.get(key) ?? null,
    setItem: (key: string, value: string) => cache.set(key, value)
  });
});

afterEach(() => { vi.unstubAllGlobals(); });

describe("app requests in this browser", () => {
  it("accepts only supported image paths on the store asset host", () => {
    const url = "https://solanaappstore.com/a/" + "c".repeat(64) + ".png";
    expect(storeIcon(url)).toBe(url);
    for (const unsafe of [url + "?ref=123", url.replace(".com", ".com.example"), url.replace("png", "svg"),
      url.replace("https:", "http:"), url.replace("/a/", "/../"), null, "data:image/svg+xml,..."]) {
      expect(storeIcon(unsafe)).toBeUndefined();
    }
  });
  it("browses suggestions without generating an ID or sharing it with searches", async () => {
    const signal = new AbortController().signal;
    request.mockResolvedValueOnce(Response.json({ items: [{ ...app, publisher: null, count: 2 }] }));
    expect(await fetchCandidates("Pixel & Puzzle", signal)).toEqual([{ ...app, publisher: null, count: 2 }]);
    expect(request).toHaveBeenCalledWith("/api/v1/requests?q=Pixel%20%26%20Puzzle", { signal, cache: "no-store" });
    request.mockResolvedValueOnce(Response.json({ items: [] }));
    expect(await fetchCandidates("", signal)).toEqual([]);
    expect(request).toHaveBeenCalledWith("/api/v1/requests", { signal, cache: "no-store" });
    expect(cache.size).toBe(0);
  });

  it("keeps the same ID on retries, deduplicates by package and lets the visitor remove a request", async () => {
    request.mockRejectedValueOnce(new TypeError("offline"));
    await expect(submitRequest(app, true)).rejects.toThrow("offline");
    const visitorId = readRequests()?.visitorId;
    expect(visitorId).toMatch(/^[a-f0-9-]{36}$/);
    expect(readRequests()?.items).toEqual([]);
    request.mockResolvedValueOnce(Response.json({ requested: true, count: 3 }));
    const result = await submitRequest(app, true);
    expect(result.next.items).toEqual([app]);
    expect(setRequested(result.next, app, true).items).toEqual([app]);
    storeRequests({ ...result.next, updates: false });
    expect(readRequests()?.updates).toBe(false);
    request.mockResolvedValueOnce(Response.json({ requested: false, count: 2 }));
    await submitRequest(app, false);
    expect(request).toHaveBeenLastCalledWith("/api/v1/requests", expect.objectContaining({
      method: "POST", body: JSON.stringify({ visitorId, packageName: app.packageName, requested: false })
    }));
    expect(readRequests()).toEqual({ visitorId, items: [], updates: false });
  });

  it("never records an unsuccessful request and indicates when the listing is already available", async () => {
    cache.set(requestKey, "invalid");
    expect(readRequests()).toBeNull();
    request.mockResolvedValueOnce(new Response(null, { status: 409 }));
    await expect(submitRequest(app, true)).rejects.toThrow("now available");
    expect(readRequests()?.items).toEqual([]);
  });

  it("announces only available packages and honors the local opt-out", () => {
    const saved = { visitorId: crypto.randomUUID(), items: [app], updates: true };
    const render = (updates: boolean, packageName: string) => renderToStaticMarkup(createElement(AvailableRequests, {
      requests: { saved: { ...saved, updates }, save: vi.fn() },
      apps: [{ packageName, slug: "puzzle", name: "Puzzle" }]
    }));
    expect(render(true, app.packageName)).toContain('href="/apps/puzzle"');
    expect(render(true, "org.example.different")).not.toContain("now available");
    expect(render(false, app.packageName)).toBe("");
  });

  it("does not submit a request that cannot later be managed", async () => {
    vi.stubGlobal("localStorage", undefined);
    expect(readRequests()).toBeNull();
    await expect(submitRequest(app, true)).rejects.toThrow("Allow storage");
    expect(request).not.toHaveBeenCalled();
  });
});

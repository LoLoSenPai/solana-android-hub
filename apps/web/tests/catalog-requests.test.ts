import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRequests, AvailableRequests, CandidateCard } from "../app/catalog/AppRequests";
import { storeIcon } from "../app/catalog/store-icon";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchCandidates, readRequests, requestKey, setRequested, shareInvitation, storeRequests, submitRequest } from "../app/catalog/requests";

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
    expect(await fetchCandidates({ query: "Pixel & Puzzle" }, signal)).toEqual({ items: [{ ...app, publisher: null, count: 2 }], nextOffset: null });
    expect(request).toHaveBeenCalledWith("/api/v1/requests?q=Pixel%20%26%20Puzzle", { signal, cache: "no-store" });
    request.mockResolvedValueOnce(Response.json({ items: [] }));
    expect(await fetchCandidates({}, signal)).toEqual({ items: [], nextOffset: null });
    expect(request).toHaveBeenCalledWith("/api/v1/requests", { signal, cache: "no-store" });
    expect(cache.size).toBe(0);
  });

  it("only offers suggestions matching the active category and follows the server cursor", async () => {
    const signal = new AbortController().signal;
    const game = { ...app, name: "Panda Game", category: "games", publisher: null, count: 0 };
    const wallet = { ...game, name: "Panda Wallet", packageName: "org.example.wallet", category: "wallets" };
    request.mockResolvedValueOnce(Response.json({ items: [game, wallet, { ...game, category: null }], nextOffset: 20 }));
    const page = await fetchCandidates({ query: "panda", category: "wallets", browse: true }, signal);
    expect(page).toEqual({ items: [wallet], nextOffset: 20 });
    expect(request).toHaveBeenLastCalledWith("/api/v1/requests?q=panda&category=wallets", { signal, cache: "no-store" });
    request.mockResolvedValueOnce(Response.json({ items: [], nextOffset: null }));
    await fetchCandidates({ category: "wallets", browse: true, offset: page.nextOffset! }, signal);
    expect(request).toHaveBeenLastCalledWith("/api/v1/requests?category=wallets&browse=1&offset=20", { signal, cache: "no-store" });
    expect(cache.size).toBe(0);
  });

  const requests = { saved: null, pending: null, notice: "", counts: new Map(), toggle: vi.fn(), save: vi.fn() };
  it("shows request discovery alongside available apps and in empty categories, but never for a game genre", () => {
    const render = (query: string, category: "wallets" | "all" | "games", hasResults: boolean, genre: "all" | "puzzle" = "all") =>
      renderToStaticMarkup(createElement(AppRequests, { query, category, hasResults, genre, onClearGenre: vi.fn(), requests, apps: [] }));
    expect(render("seeker", "all", true)).toContain("Looking for apps to request");
    expect(render("", "wallets", false)).toContain("Looking for apps to request");
    expect(render("", "all", true)).toContain("Most requested");
    expect(render("panda", "games", true, "puzzle")).not.toContain("Looking for apps to request");
  });

  it("offers an optional invitation only after requesting and keeps removal and publisher actions", () => {
    const render = (requested: boolean, xHandle?: string) => renderToStaticMarkup(createElement(CandidateCard, {
      app: { ...app, publisher: "Publisher", count: 1, xHandle },
      requests: { ...requests, saved: requested ? { visitorId: crypto.randomUUID(), updates: true, items: [app] } : null }
    }));
    expect(render(false)).not.toContain("Invite developer");
    expect(render(false, "dev")).not.toContain("x.com/intent");
    expect(render(true, "dev")).toContain("Mention @dev on X");
    expect(render(true, "dev")).toContain("https://x.com/intent/tweet?");
    const markup = render(true);
    expect(markup).toContain("Invite developer");
    expect(markup).not.toContain("x.com/intent");
    expect(markup).toContain("Remove request for Puzzle");
    expect(markup).toContain('href="/publisher?package=org.example.game"');
    expect(markup).toContain("I publish this app");
  });

  it("respects cancelled shares and falls back to copying or manual selection when sharing is unavailable", async () => {
    const share = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new DOMException("cancelled", "AbortError"));
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { share, clipboard: { writeText } });
    expect(await shareInvitation("Invite")).toBe("shared");
    expect(share).toHaveBeenCalledWith({ text: "Invite" });
    expect(await shareInvitation("Invite")).toBe("cancelled");
    expect(writeText).not.toHaveBeenCalled();
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    expect(await shareInvitation("Invite")).toBe("copied");
    expect(writeText).toHaveBeenCalledWith("Invite");
    vi.stubGlobal("navigator", {});
    expect(await shareInvitation("Invite")).toBe("manual");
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

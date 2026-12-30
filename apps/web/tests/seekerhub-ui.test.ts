import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadFeedbackAction, SeekerHubFeedback } from "../app/components/SeekerHubFeedback";

const app = { appMint: "testMint", packageName: "test.example" };
const query = "appMint=testMint&packageName=test.example";
const origin = "https://seeker-hub.lololabs.xyz";
const liveId = "e8c633db-110c-479a-a043-513e4d59e4fa";
const page = { ...app, enabled: true, origin, liveId };
const signal = new AbortController().signal;
const load = (placement: "studio" | "listing", hostname = "example.test") =>
  loadFeedbackAction({ ...app, placement }, hostname, signal);

function respond(body: unknown) {
  const fetch = vi.fn(() => Promise.resolve(Response.json(body)));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => vi.unstubAllGlobals());

describe("SeekerHub feedback", () => {
  it("renders nothing and performs no lookup on the server", () => {
    const fetch = respond(page);
    for (const placement of ["studio", "listing"] as const) {
      expect(renderToStaticMarkup(createElement(SeekerHubFeedback, { ...app, placement }))).toBe("");
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("isolates pending UI by mint, package and placement", () => {
    const props = { ...app, placement: "listing" as const };
    const key = SeekerHubFeedback(props)?.key;
    expect(key).toBeTruthy();
    expect(SeekerHubFeedback({ ...props, appMint: "otherMint" })?.key).not.toBe(key);
    expect(SeekerHubFeedback({ ...props, packageName: "other.app" })?.key).not.toBe(key);
    expect(SeekerHubFeedback({ ...props, placement: "studio" })?.key).not.toBe(key);
  });

  it("sends only the app identity and keeps it out of the public URL", async () => {
    const fetch = respond({ ...page, version: "unused", email: "unused@example.test" });
    const props = { ...app, placement: "listing" as const, email: "unused@example.test", version: "unused" };
    expect(await loadFeedbackAction(props, "example.test", signal)).toEqual({
      label: "Send feedback", href: `${origin}/live/${liveId}`
    });
    expect(fetch).toHaveBeenCalledWith(`/api/v1/integrations/seekerhub/page?${query}`, {
      cache: "no-store", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal
    });
    expect(await loadFeedbackAction({ ...props, placement: "studio" }, "example.test", signal)).toEqual({
      label: "Manage feedback", href: `${origin}/builder/import?${query}`
    });
  });

  it("offers import only to the studio when no public page exists", async () => {
    respond({ ...page, liveId: null });
    expect(await load("listing")).toBeNull();
    expect(await load("studio")).toEqual({ label: "Set up feedback", href: `${origin}/builder/import?${query}` });
  });

  it.each(["http://localhost:3001", "http://127.0.0.1:65535"])("restricts %s to local pilots", async local => {
    respond({ ...page, origin: local });
    expect(await load("listing", "localhost")).toEqual({ label: "Send feedback", href: `${local}/live/${liveId}` });
    expect(await load("studio", "127.0.0.1")).toEqual({
      label: "Manage feedback", href: `${local}/builder/import?${query}`
    });
    expect(await load("listing")).toBeNull();
    expect(await load("studio", "localhost.example.test")).toBeNull();
  });

  it.each([
    { appMint: "another" }, { packageName: "another.app" },
    { enabled: false }, { enabled: "true" }, { liveId: undefined }, { liveId: "invalid" },
    { liveId: liveId + "?version=1" }, { liveId: [liveId] }, { origin: null },
    { origin: origin + ".example.test" }, { origin: origin + "@example.test" }, { origin: origin + "/path" },
    { origin: "http://localhost:0" }, { origin: "http://127.0.0.1:65536" }, { origin: "http://localhost:3000#x" }
  ])("hides both actions on invalid or disabled data: %j", async override => {
    respond({ ...page, ...override });
    expect(await load("listing", "localhost")).toBeNull();
    expect(await load("studio", "localhost")).toBeNull();
  });

  it("fails closed on HTTP, JSON and network errors", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json(page, { status: 503 }))
      .mockResolvedValueOnce(new Response("not JSON"))
      .mockRejectedValueOnce(new Error("offline")));
    expect(await load("studio")).toBeNull();
    expect(await load("listing")).toBeNull();
    expect(await load("studio")).toBeNull();
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "../app/api/v1/integrations/seekerhub/discover/route";
import { handleSeekerHubDiscover, type DiscoveryDependencies } from "../server/seekerhub-discovery-handler";
import { handleSeekerHubVerify } from "../server/seekerhub-handler";

const load = vi.hoisted(() => vi.fn());
vi.mock("../server/seekerhub-discovery", () => {
  load();
  return { discoverSeekerHub: () => ({ apps: [], partial: false }) };
});

const secret = "ab".repeat(32);
const input = { protocol: 1, wallet: "2".repeat(44), requestId: "12345678-0000-4000-8000-012345678901" };
const app = { appMint: "1".repeat(32), packageName: "dev.example", name: "Example", description: null };
const manual = { ...input, appMint: app.appMint };
const discover = vi.fn<DiscoveryDependencies["discover"]>();
function request(body = JSON.stringify(input), authorization = "Bearer " + secret) {
  return new Request("https://local.invalid/api/v1/integrations/seekerhub/discover", {
    method: "POST", headers: { authorization, "content-type": "application/json" }, body
  });
}
const run = (body?: string) => handleSeekerHubDiscover(request(body), { secret, discover });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("SeekerHub discovery HTTP", () => {
  it("uses the verify opt-in and authenticates before reading or importing", async () => {
    vi.stubEnv("SEEKERHUB_VERIFICATION_SECRET", secret);
    vi.stubEnv("SEEKERHUB_VERIFICATION_ENABLED", "false");
    expect((await POST(request())).status).toBe(503);
    vi.stubEnv("SEEKERHUB_VERIFICATION_ENABLED", "true");
    const bad = request("{", "Bearer " + "1".repeat(64));
    expect((await POST(bad)).status).toBe(401);
    expect(bad.bodyUsed).toBe(false);
    expect(load).not.toHaveBeenCalled();
    expect(await (await POST(request())).json()).toStrictEqual({ ...input, apps: [], partial: false });
    expect(load).toHaveBeenCalledOnce();
  });

  it("requires protocol 1 only for discovery and rejects extra, duplicate or invalid fields", async () => {
    for (const body of [
      "{", " ".repeat(1025), JSON.stringify({ ...input, protocol: undefined }),
      JSON.stringify({ ...input, protocol: "1" }), JSON.stringify({ ...input, appMint: null }),
      JSON.stringify({ ...input, appMint: "z".repeat(44) }), JSON.stringify({ ...input, wallet: "0".repeat(32) }),
      JSON.stringify({ ...input, requestId: input.requestId.replace("4000", "1000") }),
      JSON.stringify({ ...input, url: "extra" }), '{"protocol":1,' + JSON.stringify(input).slice(1)
    ]) expect((await run(body)).status).toBe(400);
    expect(discover).not.toHaveBeenCalled();
    const verify = vi.fn();
    expect((await handleSeekerHubVerify(request(JSON.stringify(manual)), { secret, verify })).status).toBe(400);
    expect(verify).not.toHaveBeenCalled();
  });

  it("projects only candidate fields, without echoing the manual mint at top level", async () => {
    const extra = { ...app, icon: "https://local.invalid", download: "x", consent: true, secret };
    for (const body of [input, manual]) {
      discover.mockResolvedValueOnce({ partial: true, apps: [extra] });
      const response = await run(JSON.stringify(body));
      expect(discover).toHaveBeenLastCalledWith(body, expect.any(AbortSignal));
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toStrictEqual({ ...input, partial: true, apps: [app] });
    }
  });

  it("fails closed on wrong mints, invalid output, leaked links, secrets and timeouts", async () => {
    for (const change of [
      { appMint: input.wallet }, { packageName: "not-an-app" }, { name: "  " }, { name: "a".repeat(81) },
      { description: secret }, { description: "x".repeat(501) }, { name: "https://example.invalid" },
      { description: "visit example.invalid/path" }, { description: "<img>" }
    ]) {
      discover.mockResolvedValueOnce({ partial: false, apps: [{ ...app, ...change }] });
      expect((await run(JSON.stringify(manual))).status).toBe(503);
    }
    for (const apps of [[app, app], Array(21).fill(app)]) {
      discover.mockResolvedValueOnce({ partial: false, apps });
      expect((await run()).status).toBe(503);
    }
    discover.mockRejectedValueOnce(new Error(secret));
    expect(await (await run()).json()).toStrictEqual({ code: "UNAVAILABLE" });
    vi.useFakeTimers();
    discover.mockImplementationOnce(() => new Promise(() => {}));
    const pending = run();
    await vi.advanceTimersByTimeAsync(55_000);
    expect((await pending).status).toBe(503);
    expect(discover.mock.calls.at(-1)?.[1].aborted).toBe(true);
  });
});

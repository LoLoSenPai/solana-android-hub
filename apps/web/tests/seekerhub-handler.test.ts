import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "../app/api/v1/integrations/seekerhub/verify/route";
import { handleSeekerHubVerify, type VerificationDependencies } from "../server/seekerhub-handler";

const loadService = vi.hoisted(() => vi.fn());
vi.mock("../server/seekerhub-verification", () => {
  loadService();
  return { verifySeekerHub: () => ({ status: "unavailable" }) };
});

const endpoint = "https://local.invalid/api/v1/integrations/seekerhub/verify";
const secret = "ab".repeat(32);
const input = { appMint: "1".repeat(32), wallet: "2".repeat(44), requestId: "00000000-0000-4000-8000-000000000001" };
const ok = {
  status: "ok", authority: "collection_authority", packageName: "test.example", versionCode: 42, versionName: "4.2",
  listingMint: "3".repeat(44), apkSha256: "a".repeat(64), certificateSha256: "b".repeat(64)
} as const;
function request(body = JSON.stringify(input), headers = {}, url = endpoint) {
  return new Request(url, {
    method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json", ...headers }, body
  });
}
const verify = vi.fn<VerificationDependencies["verify"]>();
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("SeekerHub protocol 1", () => {
  it("does not load the service or read the body before authentication", async () => {
    vi.stubEnv("SEEKERHUB_VERIFICATION_SECRET", secret);
    vi.stubEnv("SEEKERHUB_VERIFICATION_ENABLED", undefined);
    const disabled = request();
    expect((await POST(disabled)).status).toBe(503);
    expect(disabled.bodyUsed).toBe(false);
    vi.stubEnv("SEEKERHUB_VERIFICATION_ENABLED", "true");
    for (const invalid of [undefined, "", secret.toUpperCase(), secret.slice(1)]) {
      vi.stubEnv("SEEKERHUB_VERIFICATION_SECRET", invalid);
      expect((await POST(request())).status).toBe(503);
    }
    vi.stubEnv("SEEKERHUB_VERIFICATION_SECRET", secret);
    for (const authorization of ["", secret, "Bearer bad", "Bearer " + "1".repeat(64)]) {
      const req = request("invalid", { authorization });
      const res = await POST(req);
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(req.bodyUsed).toBe(false);
    }
    expect(loadService).not.toHaveBeenCalled();
    expect((await POST(request())).status).toBe(503);
    expect(loadService).toHaveBeenCalledOnce();
  });

  it("rejects malformed, oversized, duplicate, non-JSON and non-HTTPS requests without verification", async () => {
    for (const req of [
      request("{"), request("null"), request(" ".repeat(1025)), request(JSON.stringify({ ...input, extra: true })),
      request(JSON.stringify({ ...input, verifiedListing: true, listingName: "Injected" })),
      request(JSON.stringify({ ...input, listingName: "Injected" })),
      request(JSON.stringify({ ...input, listing: { description: "Injected" } })),
      request(JSON.stringify({ ...input, appMint: "z".repeat(44) })), request(JSON.stringify({ ...input, wallet: "0".repeat(32) })),
      request(JSON.stringify({ ...input, requestId: input.requestId.replace("4000", "1000") })),
      request(`{"wallet":"duplicate",${JSON.stringify(input).slice(1)}`),
      request(undefined, { "content-length": "5000" }), request(undefined, { "content-type": "text/plain" }),
      request(undefined, {}, endpoint.replace("https:", "http:")), request(undefined, {}, endpoint + "?token=no")
    ]) {
      const res = await handleSeekerHubVerify(req, { secret, verify });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ code: "BAD_REQUEST" });
    }
    expect(verify).not.toHaveBeenCalled();
  });

  it("returns exactly the allowlist even when the reader supplies extra fields", async () => {
    const checkedAt = "2026-02-01T00:00:00.000Z";
    verify.mockImplementation(() => Promise.resolve({ ...ok, apkUri: "https://local.invalid", secret }));
    const res = await handleSeekerHubVerify(request(), { secret, verify, now: () => new Date(checkedAt) });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { status, ...fields } = ok;
    expect(status).toBe("ok");
    expect(await res.json()).toStrictEqual({ ...fields, ...input, protocol: 1, checkedAt });
    expect(verify).toHaveBeenCalledWith(input, expect.any(AbortSignal));
  });

  it("projects a clean catalogue name independently of the strict boolean proof", async () => {
    for (const verifiedListing of [undefined, false, 1, "true"]) {
      const malformed = { ...ok };
      Object.assign(malformed, { verifiedListing, listingName: "  Store Name " });
      verify.mockResolvedValueOnce(malformed);
      const body: unknown = await (await handleSeekerHubVerify(request(), { secret, verify })).json();
      expect(body).not.toHaveProperty("verifiedListing");
      expect(body).toHaveProperty("listingName", "Store Name");
    }
    for (const listingName of [" \n", secret, "\u202efake", "<b>X", "www.example.org", "\ud800", "a".repeat(101)]) {
      verify.mockResolvedValueOnce({ ...ok, verifiedListing: true, listingName });
      const body: unknown = await (await handleSeekerHubVerify(request(), { secret, verify })).json();
      expect(body).toHaveProperty("verifiedListing", true);
      expect(body).not.toHaveProperty("listingName");
    }
    for (const name of ["A", "A".repeat(100)]) {
      verify.mockResolvedValueOnce({ ...ok, verifiedListing: true, listingName: "  " + name + " " });
      const res = await handleSeekerHubVerify(request(), { secret, verify });
      expect(await res.json()).toMatchObject({ verifiedListing: true, listingName: name });
    }
  });

  it("only projects public HTTPS Store assets and omits an empty snapshot", async () => {
    const origin = "https://solanaappstore.com";
    const icon = origin + "/a/" + "a".repeat(64) + ".png";
    const listing = {
      icon, banner: "https://solanaappstore.com.evil.example/banner.png", description: "  Live\ntext  ",
      screenshots: ["http://solanaappstore.com/icon", "https://x@solanaappstore.com/icon", "https://localhost/a",
        origin + "/a.apk", origin + "/" + secret, origin + "/path?key=x", icon], internal: secret
    };
    verify.mockResolvedValueOnce({ ...ok, listing, verifiedListing: true });
    const body = await (await handleSeekerHubVerify(request(), { secret, verify })).json() as { listing: unknown };
    expect(body.listing).toStrictEqual({ icon, banner: null, description: "Live\ntext", screenshots: [icon] });
    verify.mockResolvedValueOnce({ ...ok, listing: { description: secret, icon: null, banner: null, screenshots: [] } });
    expect(await (await handleSeekerHubVerify(request(), { secret, verify })).json()).not.toHaveProperty("listing");
  });

  it("never leaks malformed projections, upstream exceptions or timeout details", async () => {
    for (const change of [
      { versionCode: 0 }, { versionCode: 1.1 }, { versionCode: 2147483648 }, { versionName: "" },
      { versionName: "x".repeat(129) }, { versionName: "https://local.invalid" }, { versionName: secret },
      { apkSha256: "A".repeat(64) }, { certificateSha256: "a:".repeat(32) }, { listingMint: "invalid" }
    ]) {
      verify.mockResolvedValueOnce({ ...ok, ...change });
      expect((await handleSeekerHubVerify(request(), { secret, verify })).status).toBe(503);
    }
    verify.mockRejectedValueOnce(new Error(secret));
    const res = await handleSeekerHubVerify(request(), { secret, verify });
    expect(await res.json()).toEqual({ code: "UNAVAILABLE" });
    vi.useFakeTimers();
    verify.mockImplementationOnce(() => new Promise(() => {}));
    const pending = handleSeekerHubVerify(request(), { secret, verify });
    await vi.advanceTimersByTimeAsync(55_000);
    expect((await pending).status).toBe(503);
    expect(verify.mock.calls.at(-1)?.[1].aborted).toBe(true);
  });
});

import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "../app/api/v1/requests/route";

const mocks = vi.hoisted(() => ({ allow: vi.fn(), list: vi.fn(), set: vi.fn() }));
vi.mock("../server/runtime", () => ({ hubConfig: { hubOrigin: "https://dapport.app" } }));
vi.mock("../server/app-requests", () => ({
  allowAppRequest: mocks.allow, listAppRequests: mocks.list, setAppRequest: mocks.set
}));

const endpoint = "https://dapport.app/api/v1/requests";
const body = { packageName: "app.hillside", visitorId: randomUUID(), requested: true };
function post(payload: unknown, headers: Record<string, string> = {}) {
  return POST(new Request(endpoint, {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload)
  }));
}

describe("app requests route", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.allow.mockResolvedValue(true);
    mocks.list.mockResolvedValue({ items: [], nextOffset: null });
    mocks.set.mockResolvedValue({ requested: true, count: 1 });
  });

  it("validates the public discovery filters before querying and keeps the legacy top list", async () => {
    for (const suffix of ["category=bad", "offset=-1", "offset=0.5", "offset=50", "browse=yes", "browse=1&offset=9999999"]) {
      expect((await GET(new Request(endpoint + "?" + suffix))).status).toBe(400);
    }
    expect(mocks.allow).not.toHaveBeenCalled();
    expect(await (await GET(new Request(endpoint))).json()).toEqual({ items: [], nextOffset: null });
    expect(mocks.list).toHaveBeenLastCalledWith("", { category: undefined, browse: false, offset: 0 });
    await GET(new Request(endpoint + "?category=wallets&browse=1&offset=20"));
    expect(mocks.list).toHaveBeenLastCalledWith("", { category: "wallets", browse: true, offset: 20 });
  });

  it("accepts native and same-origin JSON only, rejecting unrelated sites and simple form submissions", async () => {
    expect((await post(body, { origin: "https://unrelated.example" })).status).toBe(403);
    expect((await post(body, { "content-type": "text/plain" })).status).toBe(415);
    expect(mocks.allow).not.toHaveBeenCalled();
    expect(await (await post(body)).json()).toEqual({ requested: true, count: 1 });
    expect((await post(body, { origin: "https://dapport.app" })).status).toBe(200);
  });

  it("does not accept metadata, malformed identifiers, oversized input or short search terms", async () => {
    for (const payload of [
      { ...body, name: "Forged" }, { ...body, visitorId: "123" }, { ...body, packageName: "app.hillside&x=1" },
      { ...body, requested: "false" }, { ...body, visitorId: "x".repeat(1024) }
    ]) expect((await post(payload)).status).toBe(400);
    expect((await GET(new Request(endpoint + "?q=a"))).status).toBe(400);
    expect(mocks.allow).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it("limits both reads and writes before external calls and hides upstream failures", async () => {
    mocks.allow.mockResolvedValue(false);
    expect((await GET(new Request(endpoint))).status).toBe(429);
    expect((await post(body)).status).toBe(429);
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
    mocks.allow.mockResolvedValue(true);
    mocks.set.mockRejectedValue(new Error("provider details"));
    const response = await post(body);
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).not.toContain("provider details");
  });
});

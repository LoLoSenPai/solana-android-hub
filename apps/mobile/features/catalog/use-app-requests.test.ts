import { afterEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  listRequests: vi.fn().mockResolvedValue(["com.example.saved"]),
  requestVisitorId: vi.fn().mockResolvedValue("local-request-id"),
  saveRequests: vi.fn().mockResolvedValue(undefined)
}));
const alert = vi.hoisted(() => vi.fn());
vi.mock("@/storage/database", () => storage);
vi.mock("./api", () => ({ hubOrigin: "https://dapport.app" }));
vi.mock("react-native", () => ({ Alert: { alert } }));
// Read the shared store without mounting the native views.
vi.mock("react", () => ({ useEffect: vi.fn(), useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot() }));

import { useAppRequests } from "./use-app-requests";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("requests shared between catalogue and category", () => {
  it("keeps earlier requests, serializes writes and allows withdrawal after navigation", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ requested: true, count: 3 }))
      .mockResolvedValueOnce(Response.json({ requested: false, count: 2 }));
    vi.stubGlobal("fetch", fetch);
    await useAppRequests().retry();
    const name = "com.example.new";
    await Promise.all([useAppRequests().toggle(name), useAppRequests().toggle(name)]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("https://dapport.app/api/v1/requests", expect.objectContaining({
      method: "POST", body: JSON.stringify({ packageName: name, visitorId: "local-request-id", requested: true })
    }));
    expect(storage.saveRequests).toHaveBeenCalledWith(["com.example.saved", name]);
    expect(useAppRequests().following).toEqual(["com.example.saved", name]);
    await useAppRequests().toggle(name);
    expect(storage.saveRequests).toHaveBeenLastCalledWith(["com.example.saved"]);
    expect(useAppRequests().latestChange).toEqual({ packageName: name, count: 2 });
    expect(alert).not.toHaveBeenCalled();
  });

  it("does not mark a request as saved after an invalid confirmation", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ requested: true, count: -1 })));
    await useAppRequests().retry();
    await useAppRequests().toggle("com.example.invalid");
    expect(storage.saveRequests).not.toHaveBeenCalled();
    expect(useAppRequests().following).toEqual(["com.example.saved"]);
    expect(useAppRequests().busy).toBeNull();
    expect(alert).toHaveBeenCalledOnce();
  });
});

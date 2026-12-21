import { afterEach, describe, expect, it, vi } from "vitest";
import { pacedReads } from "../src/helius-reads";

describe("shared upstream read limits", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("spaces callers and moves queued starts past a shared RPC cooldown", async () => {
    vi.useFakeTimers({ now: 0 });
    const read = pacedReads(150);
    const times: number[] = [];
    function request() {
      times.push(Date.now());
      if (times.length === 1) throw Object.assign(new Error("RPC failed"), { context: { statusCode: 429 } });
      return Promise.resolve("ok");
    }
    const result = Promise.all([read(request), read(request), read(request)]);
    await vi.runAllTimersAsync();
    expect(await result).toEqual(["ok", "ok", "ok"]);
    expect(times).toEqual([0, 1000, 1150, 1300]);
  });

  it("stops after three reads and returns an actionable, sanitized error", async () => {
    vi.useFakeTimers({ now: 0 });
    const request = vi.fn().mockRejectedValue({ response: { status: 429 } });
    const result = expect(pacedReads(150)(request)).rejects.toThrow("HELIUS_RATE_LIMITED");
    await vi.runAllTimersAsync();
    await result;
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("does not retry a permanent rejection", async () => {
    const error = Object.assign(new Error("invalid"), { status: 400 });
    const request = vi.fn().mockRejectedValue(error);
    await expect(pacedReads(150)(request)).rejects.toBe(error);
    expect(request).toHaveBeenCalledOnce();
  });
});

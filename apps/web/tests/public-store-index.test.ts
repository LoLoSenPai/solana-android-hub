import { beforeEach, describe, expect, it, vi } from "vitest";
import { approvalProvider, lookupPublicRelease, warmPublicIndex } from "../server/public-store-index";

const mocks = vi.hoisted(() => ({ cached: vi.fn(), lookup: vi.fn() }));
vi.mock("next/cache", () => ({ unstable_cache: () => mocks.cached }));
vi.mock("../server/solana-mobile-approval-provider", () => ({
  OfficialSolanaMobileApprovalProvider: class {
    hasFreshCatalog = false;
    lookupLatestVisibleRelease = mocks.lookup;
  }
}));

describe("public availability index", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    Object.assign(approvalProvider, { hasFreshCatalog: false });
  });

  it("uses a single anonymous index and distinguishes missing metadata from an absent listing", async () => {
    mocks.cached.mockResolvedValue({
      fetchedAt: Date.now(), versions: { "app.race": "38", "app.missing": null }
    });
    expect(await lookupPublicRelease("app.race")).toMatchObject({ status: "visible", versionCode: 38n });
    expect(await lookupPublicRelease("app.missing")).toMatchObject({ status: "unavailable" });
    expect(await lookupPublicRelease("app.other")).toMatchObject({ status: "not_visible" });
    expect(mocks.cached.mock.calls).toEqual([[], [], []]);
    expect(mocks.lookup).not.toHaveBeenCalled();
  });

  it("falls back to the provider when the index is too old or the cache is down", async () => {
    mocks.cached.mockResolvedValueOnce({ fetchedAt: Date.now() - 21 * 60_000, versions: { "app.race": "38" } })
      .mockRejectedValueOnce(new Error("Cache offline"));
    mocks.lookup.mockResolvedValue({ status: "unavailable" });
    expect(await lookupPublicRelease("app.race")).toMatchObject({ status: "unavailable" });
    expect(await lookupPublicRelease("app.race")).toMatchObject({ status: "unavailable" });
    expect(mocks.lookup.mock.calls).toEqual([["app.race"], ["app.race"]]);
  });

  it("only warms after a successful scan and cannot fail the scheduled sync", async () => {
    await warmPublicIndex();
    expect(mocks.cached).not.toHaveBeenCalled();
    Object.assign(approvalProvider, { hasFreshCatalog: true });
    mocks.cached.mockRejectedValueOnce(new Error("Cache unavailable"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await expect(warmPublicIndex()).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledWith("PUBLIC_STORE_INDEX_WARM_FAILED");
    } finally {
      warn.mockRestore();
    }
  });
});

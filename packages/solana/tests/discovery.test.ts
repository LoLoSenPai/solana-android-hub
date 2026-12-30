import type { Asset } from "helius-sdk/types/das";
import { describe, expect, it, vi } from "vitest";
import { HeliusReleaseDiscovery, type DasDiscoveryClient, type DasSearchParameters } from "../src/index.js";

function asset(id: string): Asset {
  return {
    interface: "V1_NFT",
    id,
    ownership: { frozen: false, delegated: false, ownership_model: "single", owner: "owner" },
    mutable: false,
    burnt: false,
    grouping: [{ group_key: "collection", group_value: "app", verified: true }]
  };
}

describe("DAS discovery", () => {
  it("deduplicates authority and ownership candidates without treating either as proof", async () => {
    const searches: DasSearchParameters[] = [];
    const das: DasDiscoveryClient = {
      searchAssets: (query) => {
        searches.push(query);
        return Promise.resolve({ items: query.authorityAddress ? [asset("one")] : [asset("one"), asset("two")], total: query.authorityAddress ? 1 : 2 });
      },
      getAssetsByGroup: () => Promise.resolve({ items: [], total: 0 })
    };
    const result = await new HeliusReleaseDiscovery(das).discoverWalletCandidates("wallet");
    expect(result.map((candidate) => candidate.mint)).toEqual(["one", "two"]);
    expect(searches).toEqual(expect.arrayContaining([
      { authorityAddress: "wallet", page: 1, limit: 1000 },
      { ownerAddress: "wallet", tokenType: "nonFungible", page: 1, limit: 1000 }
    ]));
  });

  it("bounds interactive discovery to one page and rejects overflow, partial pages and duplicates", async () => {
    const pages = [
      { items: [asset("one")], total: 1 },
      { items: [asset("one"), asset("two"), asset("three")], total: 3 },
      { items: [asset("one")], total: 2 },
      { items: [asset("one"), asset("one")], total: 2 }
    ];
    let calls = 0;
    const discovery = new HeliusReleaseDiscovery({
      searchAssets: () => { throw new Error("unexpected search"); },
      getAssetsByGroup(query) {
        expect(query).toEqual({ page: 1, groupKey: "collection", groupValue: "app", limit: 3 });
        return Promise.resolve(pages[calls++]!);
      }
    });
    const controller = new AbortController();
    const read = () => discovery.discoverBoundedReleases("app", 2, controller.signal);
    expect((await read()).map(a => a.mint)).toEqual(["one"]);
    for (let i = 0; i < 3; i++) await expect(read()).rejects.toThrow("INCOMPLETE_RELEASE_DISCOVERY");
    controller.abort();
    await expect(read()).rejects.toThrow();
    expect(calls).toBe(4);
  });

  it("bounds wallet hints, excludes burnt assets, deduplicates and never crawls overflow", async () => {
    const searchAssets = vi.fn<DasDiscoveryClient["searchAssets"]>()
      .mockResolvedValueOnce({ items: [asset("one"), { ...asset("burnt"), burnt: true }], total: 2 })
      .mockResolvedValueOnce({ items: [asset("one"), asset("two"), asset("three")], total: 30 });
    const discovery = new HeliusReleaseDiscovery({ searchAssets, getAssetsByGroup: vi.fn() });
    const page = await discovery.discoverBoundedWalletMints("wallet", 2, new AbortController().signal);
    expect(page).toStrictEqual({ mints: ["one", "two"], partial: true });
    expect(searchAssets.mock.calls).toEqual([
      [{ authorityAddress: "wallet", page: 1, limit: 3 }],
      [{ ownerAddress: "wallet", tokenType: "nonFungible", page: 1, limit: 3 }]
    ]);
  });

  it("marks one unavailable source partial but fails when neither source can be read", async () => {
    const searchAssets = vi.fn<DasDiscoveryClient["searchAssets"]>()
      .mockResolvedValueOnce({ items: [asset("one")], total: 1 })
      .mockRejectedValue(new Error("offline"));
    const discovery = new HeliusReleaseDiscovery({ searchAssets, getAssetsByGroup: vi.fn() });
    const controller = new AbortController();
    const read = () => discovery.discoverBoundedWalletMints("wallet", 20, controller.signal);
    expect(await read()).toStrictEqual({ mints: ["one"], partial: true });
    await expect(read()).rejects.toThrow("WALLET_DISCOVERY_UNAVAILABLE");
    controller.abort();
    await expect(read()).rejects.toThrow();
    expect(searchAssets).toHaveBeenCalledTimes(4);
  });

  it("starts group pagination at page one", async () => {
    const pages: number[] = [];
    const das: DasDiscoveryClient = {
      searchAssets: () => Promise.resolve({ items: [], total: 0 }),
      getAssetsByGroup: (query) => {
        pages.push(query.page);
        return Promise.resolve({ items: [asset("release")], total: 1 });
      }
    };
    await new HeliusReleaseDiscovery(das).discoverReleases("app");
    expect(pages).toEqual([1]);
  });
});

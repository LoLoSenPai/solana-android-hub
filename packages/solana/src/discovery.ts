import type { Asset } from "helius-sdk/types/das";
import { createHelius, type HeliusClient } from "helius-sdk";
import { dasRead } from "./helius-reads";

const PAGE_SIZE = 1000;

export interface DiscoveryAsset {
  mint: string;
  metadataUri: string | null;
  indexedSlot: number | null;
  mutable: boolean;
  burnt: boolean;
  compression: "uncompressed" | "compressed";
  verifiedCollections: readonly string[];
}

export interface DasDiscoveryClient {
  searchAssets(parameters: DasSearchParameters): Promise<{ items: readonly Asset[]; total: number }>;
  getAssetsByGroup(parameters: {
    groupKey: "collection";
    groupValue: string;
    page: number;
    limit: number;
  }): Promise<{ items: readonly Asset[]; total: number }>;
}

export type DasSearchParameters = {
  authorityAddress: string;
  ownerAddress?: never;
  tokenType?: never;
  page: number;
  limit: number;
} | {
  ownerAddress: string;
  authorityAddress?: never;
  tokenType: "nonFungible";
  page: number;
  limit: number;
};

export class HeliusReleaseDiscovery {
  public constructor(private readonly das: DasDiscoveryClient) {}

  public async discoverWalletCandidates(wallet: string): Promise<readonly DiscoveryAsset[]> {
    const [authorityAssets, ownerAssets] = await Promise.all([
      this.paginate((page) => this.das.searchAssets({ authorityAddress: wallet, page, limit: PAGE_SIZE })),
      this.paginate((page) => this.das.searchAssets({ ownerAddress: wallet, tokenType: "nonFungible", page, limit: PAGE_SIZE }))
    ]);
    return dedupe([...authorityAssets, ...ownerAssets]).map(mapAsset);
  }

  // Only mint hints cross this boundary. Never use indexed metadata as proof or a fetch target.
  public async discoverBoundedWalletMints(wallet: string, limit: number, signal: AbortSignal) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit >= PAGE_SIZE) throw new RangeError("INVALID_WALLET_LIMIT");
    const queries: DasSearchParameters[] = [
      { authorityAddress: wallet, page: 1, limit: limit + 1 },
      { ownerAddress: wallet, tokenType: "nonFungible", page: 1, limit: limit + 1 }
    ];
    const mints = new Set<string>();
    let partial = false;
    let succeeded = false;
    for (const query of queries) {
      signal.throwIfAborted();
      if (mints.size >= limit) {
        partial = true;
        break;
      }
      try {
        const page = await dasRead(() => {
          signal.throwIfAborted();
          return this.das.searchAssets(query);
        });
        const { items, total } = page;
        if (!Array.isArray(page.items) || !Number.isSafeInteger(total) || total < 0) throw new Error("INVALID_DAS_PAGE");
        if (items.length !== total || items.length > limit) partial = true;
        for (const item of items.slice(0, limit + 1)) {
          if (item?.burnt === true || item?.compression?.compressed === true) continue;
          if (typeof item?.id !== "string" || item.burnt !== false) {
            partial = true;
            continue;
          }
          if (mints.size >= limit) {
            partial = true;
            break;
          }
          mints.add(item.id);
        }
        succeeded = true;
      } catch (error) {
        signal.throwIfAborted();
        partial = true;
        if (error instanceof Error && error.message === "HELIUS_RATE_LIMITED") break;
      }
    }
    signal.throwIfAborted();
    if (!succeeded) throw new Error("WALLET_DISCOVERY_UNAVAILABLE");
    return { mints: [...mints], partial };
  }

  public async discoverReleases(appMint: string): Promise<readonly DiscoveryAsset[]> {
    const assets = await this.paginate((page) => this.das.getAssetsByGroup({
      groupKey: "collection",
      groupValue: appMint,
      page,
      limit: PAGE_SIZE
    }));
    return dedupe(assets).map(mapAsset);
  }

  // Interactive checks must not crawl an unbounded collection or trust a partial page.
  public async discoverBoundedReleases(appMint: string, limit: number, signal: AbortSignal): Promise<readonly DiscoveryAsset[]> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit >= PAGE_SIZE) throw new RangeError("INVALID_RELEASE_LIMIT");
    const result = await dasRead(() => {
      signal.throwIfAborted();
      return this.das.getAssetsByGroup({ groupKey: "collection", groupValue: appMint, page: 1, limit: limit + 1 });
    });
    if (result.items.length > limit || result.total !== result.items.length ||
      dedupe(result.items).length !== result.items.length) throw new Error("INCOMPLETE_RELEASE_DISCOVERY");
    return result.items.map(mapAsset);
  }

  private async paginate(
    load: (page: number) => Promise<{ items: readonly Asset[]; total: number }>
  ): Promise<readonly Asset[]> {
    const output: Asset[] = [];
    for (let page = 1; ; page += 1) {
      const result = await dasRead(() => load(page));
      output.push(...result.items);
      if (result.items.length < PAGE_SIZE || output.length >= result.total) return output;
    }
  }
}

export function createHeliusReleaseDiscovery(apiKey: string): HeliusReleaseDiscovery {
  const client: HeliusClient = createHelius({ apiKey, network: "mainnet", userAgent: "dapport/0.1" });
  return new HeliusReleaseDiscovery(client);
}

function dedupe(assets: readonly Asset[]): readonly Asset[] {
  return [...new Map(assets.map((asset) => [asset.id, asset])).values()];
}

function mapAsset(asset: Asset): DiscoveryAsset {
  return {
    mint: asset.id,
    metadataUri: asset.content?.json_uri ?? null,
    indexedSlot: asset.last_indexed_slot ?? null,
    mutable: asset.mutable,
    burnt: asset.burnt,
    compression: asset.compression?.compressed === true ? "compressed" : "uncompressed",
    verifiedCollections: (asset.grouping ?? [])
      .filter((group) => group.group_key === "collection" && group.verified === true)
      .map((group) => group.group_value)
  };
}

import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthorityProofEvidence } from "@hub/solana";
import { collectSeekerHubApps } from "../server/seekerhub-discovery";
import { withSeekerHubReaders } from "../server/seekerhub-readers";

vi.mock("@hub/solana", () => ({
  createHeliusFinalizedAccountReader: () => ({}),
  createHeliusReleaseDiscovery: () => ({}),
  FinalizedMetadataVerifier: class {},
  fetchHardenedJson: vi.fn()
}));
afterEach(() => vi.unstubAllEnvs());

const wallet = "2".repeat(44);
const appMint = "3".repeat(44);
const other = "4".repeat(44);
const input = { protocol: 1, wallet, requestId: "12345678-0000-4000-8000-012345678901" } as const;
const candidate = { appMint, name: "Example", packageName: "dev.example", description: "Local example" };
const doc = {
  schema_version: "0.4.0", name: candidate.name, description: candidate.description,
  image: "https://local.invalid/never-fetch.png", properties: { category: "game", creators: [] },
  extensions: { solana_dapp_store: { android_package: candidate.packageName } }
};

function proof(mint: string): AuthorityProofEvidence {
  return {
    wallet, appMint: mint, path: "metadata_update_authority", publishingTopology: "standalone_app_collection",
    publisherCollectionMint: null, publisherMetadata: null, finalizedSlot: 1n,
    appMetadata: {
      mint, metadataUri: "https://local.invalid/" + mint, metadataAddress: "", accountHash: "",
      nonFungible: true, collectionNft: true, immutable: false, collection: null, updateAuthority: wallet
    }
  };
}
function fixture(mints = [appMint], partial = false) {
  const search = vi.fn(() => Promise.resolve({ mints, partial }));
  const verify = vi.fn(({ appMint }: { appMint: string; wallet: string }) => Promise.resolve(proof(appMint)));
  const json = vi.fn<() => Promise<unknown>>().mockResolvedValue(doc);
  const controller = new AbortController();
  const run = (manual?: string) => collectSeekerHubApps(manual ? { ...input, appMint: manual } : input, controller.signal, {
    verifier: { verifyAppAuthority: verify }, discovery: { discoverBoundedWalletMints: search }, json
  });
  return { run, search, verify, json, controller };
}

describe("SeekerHub candidate discovery", () => {
  it("looks up the requested mint directly, with authority before any bounded JSON read", async () => {
    const f = fixture([other]);
    expect(await f.run(appMint)).toStrictEqual({ apps: [candidate], partial: false });
    expect(f.search).not.toHaveBeenCalled();
    expect(f.verify).toHaveBeenCalledWith({ wallet, appMint });
    expect(f.json.mock.calls).toEqual([[proof(appMint).appMetadata.metadataUri, { maxBytes: 524288, timeoutMs: 5000 }]]);
    for (const reason of ["WALLET_NOT_APP_AUTHORITY", "TOKEN_METADATA_ACCOUNT_MISSING"]) {
      f.verify.mockRejectedValueOnce(new Error(reason));
      expect(await f.run(appMint)).toStrictEqual({ apps: [], partial: false });
    }
    f.verify.mockResolvedValueOnce(proof(other));
    await expect(f.run(appMint)).rejects.toThrow("DISCOVERY_UNAVAILABLE");
    expect(f.json).toHaveBeenCalledOnce();
  });

  it("verifies publisher JSON and excludes untrusted app data, never following media or download links", async () => {
    const f = fixture();
    const p = proof(appMint);
    p.path = "collection_authority";
    p.publishingTopology = "publisher_collection";
    p.publisherCollectionMint = other;
    p.appMetadata.collection = { key: other, verified: true };
    f.verify.mockResolvedValueOnce(p);
    await expect(f.run()).rejects.toThrow("DISCOVERY_UNAVAILABLE");
    expect(f.json).not.toHaveBeenCalled();
    p.publisherMetadata = proof(other).appMetadata;
    f.verify.mockResolvedValue(p);
    f.json.mockResolvedValueOnce(doc).mockResolvedValueOnce({ name: "Invalid publisher" });
    expect((await f.run()).apps).toEqual([]);
    f.json.mockResolvedValueOnce({ ...doc, description: "https://local.invalid/test.apk", consent: true })
      .mockResolvedValueOnce({
        schema_version: "0.4.0", name: "Example", extensions: { solana_dapp_store: {
          publisher_details: { name: "Example", website: doc.image, contact: "a@example.org" }
        } }
      });
    expect((await f.run()).apps).toStrictEqual([{ ...candidate, description: null }]);
    for (const change of [{ name: "http://local.invalid" }, { extensions: {} }]) {
      f.json.mockResolvedValueOnce({ ...doc, ...change });
      expect((await f.run()).apps).toEqual([]);
    }
    expect(f.json).toHaveBeenCalledTimes(6);
  });

  it("finds authorized apps without an icon and never follows an invalid image", async () => {
    const f = fixture();
    const { schema_version, name, properties, description, extensions } = doc;
    f.json.mockResolvedValueOnce({ schema_version, name, properties, description, extensions })
      .mockResolvedValueOnce({ ...doc, image: "file:///test" });
    expect(await f.run()).toStrictEqual({ apps: [candidate], partial: false });
    expect(await f.run(appMint)).toStrictEqual({ apps: [candidate], partial: false });
    expect(f.json).toHaveBeenCalledTimes(2);
    expect(f.verify).toHaveBeenCalledTimes(2);
  });

  it("uses null for missing or invalid descriptions without rejecting an otherwise valid app", async () => {
    const f = fixture();
    for (const description of [undefined, null, " ", "x".repeat(501), { url: doc.image }]) {
      f.json.mockResolvedValueOnce({ ...doc, description });
      expect((await f.run()).apps).toStrictEqual([{ ...candidate, description: null }]);
    }
  });

  it("keeps verified apps on truncated scans or individual failures and stops on RPC exhaustion", async () => {
    const f = fixture([appMint, appMint], true);
    expect(await f.run()).toStrictEqual({ partial: true, apps: [candidate] });
    expect(f.verify).toHaveBeenCalledOnce();
    const g = fixture([other, "invalid", appMint]);
    g.json.mockRejectedValueOnce(new Error("UNSAFE_METADATA_ADDRESS"));
    expect(await g.run()).toStrictEqual({ partial: true, apps: [candidate] });
    expect(g.verify).toHaveBeenCalledTimes(2);
    g.verify.mockRejectedValueOnce(new Error("ACCOUNT_READ_FAILED"));
    await expect(g.run()).rejects.toThrow("DISCOVERY_UNAVAILABLE");
    expect(g.verify).toHaveBeenCalledTimes(3);
    g.controller.abort();
    await expect(g.run()).rejects.toThrow();
    expect(g.search).toHaveBeenCalledTimes(2);
  });

  it("caps proofs at 20 even on oversized pages", async () => {
    const mints = Array.from("23456789ABCDEFGHJKLMN", char => "2".repeat(43) + char);
    const f = fixture(mints);
    const result = await f.run();
    expect(result.partial).toBe(true);
    expect(result.apps).toHaveLength(20);
    expect(f.verify).toHaveBeenCalledTimes(20);
  });

  it("holds the two shared reader slots until pending work actually settles", async () => {
    const controller = new AbortController();
    const { signal } = controller;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.stubEnv("HELIUS_API_KEY", "fixture");
    const pending = [1, 2].map(() => withSeekerHubReaders(signal, () => gate));
    controller.abort();
    const next = () => withSeekerHubReaders(new AbortController().signal, () => Promise.resolve(true));
    expect(await next()).toBeUndefined();
    release();
    await Promise.all(pending);
    expect(await next()).toBe(true);
  });
});

import { describe, expect, it, vi } from "vitest";
import { fetchHardenedJson, type AuthorityProofEvidence, type MetadataEvidence } from "@hub/solana";
import { portalMetadataReader } from "../server/seekerhub-readers";
import { handleSeekerHubVerify } from "../server/seekerhub-handler";
import { checkSeekerHubListing } from "../server/seekerhub-verification";
import { OfficialSolanaMobileApprovalProvider, type FetchLike } from "../server/solana-mobile-approval-provider";

vi.mock("../server/public-store-index", () => ({ approvalProvider: {} }));
const secret = "12".repeat(32);
const appMint = "2".repeat(44);
const wallet = "3".repeat(44);
const first = "4".repeat(44);
const second = "5".repeat(44);
const packageName = "app.codersenpai.seekerquiet";
const image = (id: string) => "https://solanaappstore.com/a/" + id.repeat(64) + ".png";
const input = { wallet, appMint, requestId: "12345678-0000-4000-8000-012345678901" };

function evidence(mint: string): MetadataEvidence {
  return {
    mint, collection: mint === appMint ? null : { verified: true, key: appMint },
    metadataUri: mint === appMint ? "https://r2.solanamobiledappstore.com/m/" + mint :
      "https://r2." + (mint === first ? "solanamobiledappstore" : "solanaappstore") + ".com/a/" + mint + ".json",
    nonFungible: true, immutable: true, collectionNft: mint === appMint, metadataAddress: "", accountHash: "", updateAuthority: wallet
  };
}

function release(icon: string) {
  return {
    schema_version: "0.4.0", name: "NFT Name", description: "Not published", image: icon,
    properties: { creators: [{ address: wallet, share: 100 }] },
    extensions: { solana_dapp_store: {
      files: [{ uri: "https://example.invalid/never-fetch.apk", sha256: "c".repeat(64) }],
      android_details: { android_package: packageName, version_code: 14, version: "NFT version" }
    } }
  };
}

function fixture() {
  const original = release(image("1"));
  const edited = release(image("2"));
  const app = {
    properties: { creators: [{ address: wallet, share: 100 }] },
    schema_version: "0.4.0", extensions: { solana_dapp_store: { android_package: packageName } }
  };
  const docs = new Map<string, unknown>([
    [evidence(appMint).metadataUri, app], [evidence(first).metadataUri, original], [evidence(second).metadataUri, edited]
  ]);
  const json = vi.fn((uri: string) => Promise.resolve(docs.get(uri)));
  const proof: AuthorityProofEvidence = {
    wallet, appMint, appMetadata: evidence(appMint), publisherMetadata: null,
    path: "metadata_update_authority", publishingTopology: "standalone_app_collection",
    finalizedSlot: 10n, publisherCollectionMint: null
  };
  const verifier = {
    verifyAppAuthority: vi.fn(() => Promise.resolve(proof)),
    verifyRelease: vi.fn((mint: string) => Promise.resolve({ evidence: evidence(mint), finalizedSlot: 10n }))
  };
  const assets = [first, second].map(mint => ({
    mint, burnt: false, compression: "uncompressed" as const, metadataUri: null,
    indexedSlot: null, verifiedCollections: [], mutable: false
  }));
  const discovery = { discoverBoundedReleases: vi.fn(() => Promise.resolve(assets)) };
  const item = { androidPackage: packageName, lastRelease: {
    androidDetails: { versionCode: 14, version: "1.3.1", certFingerprint: "BB:".repeat(31) + "BB" },
    installFile: { sha256: "a".repeat(64) }, displayName: "  Seeker\n  Quiet ", description: "Live copy",
    icon: { uri: image("3") }, banner: { uri: image("4") }, screenshots: [{ uri: image("6") }, { uri: image("5") }]
  } };
  const fetchStore = vi.fn<FetchLike>((_, init) => {
    const query = typeof init?.body === "string" ? init.body : "";
    const { androidDetails, installFile } = item.lastRelease;
    const lastRelease = query.includes("description") ? item.lastRelease :
      query.includes("installFile") ? { androidDetails, installFile } : { androidDetails: { versionCode: androidDetails.versionCode } };
    return Promise.resolve(Response.json({
      data: { explore: { units: { edges: [{ node: {
        __typename: "DAppsByCategoryUnit", dApps: { pageInfo: { hasNextPage: false },
          edges: [{ node: { androidPackage: item.androidPackage, lastRelease } }] }
      } }] } } }
    }));
  });
  const store = new OfficialSolanaMobileApprovalProvider(fetchStore);
  const run = () => handleSeekerHubVerify(new Request("https://local.invalid", {
    method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: JSON.stringify(input)
  }), { secret, verify: (args, signal) => checkSeekerHubListing(args, signal, { verifier, discovery, json, store }) });
  return { run, app, original, edited, proof, verifier, discovery, json, assets, item, store, fetchStore };
}

async function failure(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toStrictEqual({ code });
}

describe("SeekerHub read-only verification", () => {
  it("uses only the active consumer row for Seeker Quiet #14 despite two different NFT edits", async () => {
    const f = fixture();
    for (const description of ["Live copy", "Next live copy"]) {
      f.item.lastRelease.description = description;
      f.assets.reverse();
      const response = await f.run();
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const body = await response.json() as { checkedAt: string };
      expect(new Date(body.checkedAt).toISOString()).toBe(body.checkedAt);
      expect(body).toStrictEqual({
        ...input, protocol: 1, checkedAt: body.checkedAt, authority: "metadata_update_authority",
        listingMint: first, versionCode: 14, versionName: "1.3.1", packageName, verifiedListing: true,
        apkSha256: "a".repeat(64), certificateSha256: "b".repeat(64), listingName: "Seeker Quiet",
        listing: { description, icon: image("3"), banner: image("4"), screenshots: [image("6"), image("5")] }
      });
    }
    expect(f.verifier.verifyAppAuthority).toHaveBeenCalledTimes(2);
    expect(f.verifier.verifyAppAuthority).toHaveBeenCalledWith({ appMint, wallet });
    expect(f.verifier.verifyRelease.mock.calls).toEqual([[first, appMint], [first, appMint]]);
    expect(f.json.mock.calls.map(([uri]) => uri)).toEqual([appMint, first, appMint, first].map(m => evidence(m).metadataUri));
    expect(f.fetchStore).toHaveBeenCalledTimes(3);
    const requests = f.fetchStore.mock.calls.map(([, init]) => typeof init?.body === "string" ? init.body : "");
    expect(requests[0]).not.toContain("displayName");
    expect(requests[1]).toContain("screenshots { uri }");
    expect(requests[1]).toContain("installFile { sha256 }");
    expect(requests.join()).not.toMatch(/dAppByAndroidPackage|installFile \{ uri/);
  });

  it("does not need NFT presentation, files or a pending release and never publishes a pending version", async () => {
    const f = fixture();
    f.original.extensions.solana_dapp_store.android_details.version_code = 15;
    Object.assign(f.edited, { name: null, image: null, description: null });
    f.edited.extensions.solana_dapp_store.files.length = 0;
    expect(await (await f.run()).json()).toMatchObject({ versionCode: 14, listingMint: second, verifiedListing: true });
    f.assets.length = 1;
    await failure(await f.run(), 409, "AMBIGUOUS");
  });

  it("does not substitute NFT fields or block on absent or invalid Store presentation", async () => {
    const f = fixture();
    Object.assign(f.item.lastRelease, {
      displayName: "https://local.invalid", icon: null, banner: 1, description: null, screenshots: [null, { uri: 12 }]
    });
    const body: unknown = await (await f.run()).json();
    expect(body).toMatchObject({ versionCode: 14, verifiedListing: true });
    expect(body).not.toHaveProperty("listingName");
    expect(body).not.toHaveProperty("listing");
  });

  it("discards partial GraphQL data and retries only the consumer technical fields", async () => {
    for (const status of [200, 400]) {
      const f = fixture();
      await f.store.publicVersionIndex();
      f.fetchStore.mockResolvedValueOnce(Response.json({ errors: [{ message: "error" }] }, { status }));
      const body: unknown = await (await f.run()).json();
      expect(body).toMatchObject({ versionCode: 14, verifiedListing: true });
      expect(body).not.toHaveProperty("listingName");
      expect(body).not.toHaveProperty("listing");
      expect(f.fetchStore.mock.calls[2]?.[1]?.body).not.toContain("description");
      expect(f.fetchStore.mock.calls[2]?.[1]?.body).toContain("versionCode");
    }
  });

  it("reserves 403 for the exact authority failure at the authority step", async () => {
    const f = fixture();
    const error = new Error("WALLET_NOT_APP_AUTHORITY");
    f.verifier.verifyAppAuthority.mockRejectedValueOnce(error).mockRejectedValueOnce(new Error("TOKEN_METADATA_ACCOUNT_MISSING"));
    await failure(await f.run(), 403, "NOT_AUTHORITY");
    await failure(await f.run(), 503, "UNAVAILABLE");
    expect(f.json).not.toHaveBeenCalled();
    f.verifier.verifyRelease.mockRejectedValue(error);
    await failure(await f.run(), 503, "UNAVAILABLE");
  });

  it("requires a real app authority or a finalized collection delegation", async () => {
    const f = fixture();
    f.proof.appMetadata.updateAuthority = first;
    await failure(await f.run(), 409, "AMBIGUOUS");
    f.proof.path = "collection_authority";
    await failure(await f.run(), 409, "AMBIGUOUS");
    f.proof.collectionAuthorityRecordHash = "d".repeat(64);
    expect(await (await f.run()).json()).toMatchObject({ authority: "collection_authority" });
  });

  it("rejects missing, copied or conflicting portal creator declarations without returning a candidate", async () => {
    for (const creators of [
      undefined, [], [{ address: second, share: 100 }], [{ address: wallet }], [{ address: wallet, share: "100" }],
      [{ address: wallet, share: 99 }], [{ address: wallet, share: 100 }, { address: first, share: 0 }]
    ]) {
      const f = fixture();
      f.assets.length = 1;
      Object.assign(f.original.properties, { creators });
      Object.assign(f.original, { verifiedListing: true, publisherWallet: wallet });
      await failure(await f.run(), 409, "AMBIGUOUS");
    }
    const f = fixture();
    f.app.properties.creators[0]!.address = second;
    await failure(await f.run(), 409, "AMBIGUOUS");
    expect(f.fetchStore).not.toHaveBeenCalled();
  });

  it("does not read third-party, malformed or non-portal paths even if the NFT is otherwise valid", async () => {
    const app = fixture();
    app.proof.appMetadata.metadataUri = "https://example.org/m/app";
    await failure(await app.run(), 409, "AMBIGUOUS");
    expect(app.json).not.toHaveBeenCalled();
    for (const metadataUri of [
      "http://r2.solanaappstore.com/a/file.json", "https://r2.solanaappstore.com.evil.example/a/file.json",
      "https://r2.solanaappstore.com@evil.example/a/file.json", "https://r2.solanaappstore.com:8443/a/file.json",
      "https://r2.solanaappstore.com/m/file.json", "https://r2.solanaappstore.com/a/../file.json",
      "https://r2.solanaappstore.com/a/file.json?redirect=x", "https://r2.solanaappstore.com/a/file.png"
    ]) {
      const f = fixture();
      f.assets.length = 1;
      f.verifier.verifyRelease.mockResolvedValueOnce({ evidence: { ...evidence(first), metadataUri }, finalizedSlot: 1n });
      await failure(await f.run(), 409, "AMBIGUOUS");
      expect(f.json).toHaveBeenCalledTimes(1);
    }
  });

  it("blocks portal redirects before a second DNS lookup, preserving ordinary hardened fetch behavior", async () => {
    const resolveHostname = vi.fn(() => Promise.resolve(["8.8.8.8"]));
    const fetchImpl = vi.fn<typeof fetch>();
    const read = portalMetadataReader((uri, options) => fetchHardenedJson(uri, {
      ...options, resolveHostname, fetchImpl
    }), new AbortController().signal);
    const redirect = (status: number) => new Response(null, {
      status, headers: { location: "https://another.example/redirected.json" }
    });
    for (const status of [301, 302, 303, 307, 308]) {
      for (const kind of ["app", "release"] as const) {
        fetchImpl.mockResolvedValueOnce(redirect(status));
        await expect(read(kind, evidence(kind === "app" ? appMint : first).metadataUri))
          .rejects.toThrow("METADATA_REDIRECT_REJECTED");
      }
    }
    expect(resolveHostname).toHaveBeenCalledTimes(10);
    expect(fetchImpl).toHaveBeenCalledTimes(10);
    fetchImpl.mockResolvedValueOnce(redirect(302)).mockResolvedValueOnce(Response.json({ ok: true }));
    await expect(fetchHardenedJson(evidence(first).metadataUri, { resolveHostname, fetchImpl })).resolves.toEqual({ ok: true });
    expect(resolveHostname).toHaveBeenLastCalledWith("another.example");
  });

  it("rejects arbitrary NFTs and wrong publisher, collection, package or release authority", async () => {
    for (const change of [
      { mint: second }, { nonFungible: false }, { immutable: false }, { updateAuthority: second },
      { collection: null }, { collection: { verified: false, key: appMint } }, { collection: { verified: true, key: wallet } }
    ]) {
      const f = fixture();
      f.assets.length = 1;
      f.verifier.verifyRelease.mockResolvedValueOnce({ evidence: { ...evidence(first), ...change }, finalizedSlot: 1n });
      await failure(await f.run(), 409, "AMBIGUOUS");
      expect(f.json).toHaveBeenCalledTimes(1);
    }
    const cases: ((f: ReturnType<typeof fixture>) => void)[] = [
      f => { f.assets[0]!.burnt = true; f.assets.length = 1; },
      f => { f.assets.length = 0; },
      f => { f.assets.length = 33; },
      f => { f.proof.appMetadata.collectionNft = false; },
      f => { f.proof.publisherCollectionMint = first; },
      f => { f.original.extensions.solana_dapp_store.android_details.android_package = "org.other"; f.assets.length = 1; },
      f => { f.item.lastRelease.androidDetails.versionCode = 15; }
    ];
    for (const change of cases) {
      const f = fixture();
      change(f);
      await failure(await f.run(), 409, "AMBIGUOUS");
    }
  });

  it("only reports absence after a complete fresh feed", async () => {
    const f = fixture();
    f.item.androidPackage = "org.other";
    await failure(await f.run(), 404, "NOT_LISTED");
    const index = vi.spyOn(f.store, "publicVersionIndex");
    for (const snapshot of [
      { fetchedAt: Date.now() - 300_001, versions: { "org.other": "14" } },
      { fetchedAt: Date.now(), versions: { [packageName]: null } },
      { fetchedAt: Date.now(), versions: {} }
    ]) {
      index.mockResolvedValueOnce(snapshot);
      await failure(await f.run(), 503, "UNAVAILABLE");
    }
    const outage = fixture();
    outage.fetchStore.mockRejectedValueOnce(new Error("network"));
    await failure(await outage.run(), 503, "UNAVAILABLE");
  });

  it("does not use a stale version, different package or incomplete technical response", async () => {
    const f = fixture();
    await f.store.publicVersionIndex();
    f.item.androidPackage = "org.other";
    await failure(await f.run(), 503, "UNAVAILABLE");
    f.item.androidPackage = packageName;
    f.item.lastRelease.androidDetails.versionCode = 15;
    await failure(await f.run(), 503, "UNAVAILABLE");
    f.item.lastRelease.androidDetails.versionCode = 14;
    f.item.lastRelease.installFile.sha256 = "";
    await failure(await f.run(), 503, "UNAVAILABLE");
  });
});

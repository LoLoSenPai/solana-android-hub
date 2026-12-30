import type { fetchHardenedJson, FinalizedMetadataVerifier, HeliusReleaseDiscovery } from "@hub/solana";
import { appJsonMetadataSchema, releaseJsonMetadataSchema } from "@hub/validation";
import { z } from "zod";
import { approvalProvider } from "./public-store-index";
import { isMintOrWallet, type VerificationInput, type VerificationResult } from "./seekerhub-handler";
import { portalMetadataReader, withSeekerHubReaders } from "./seekerhub-readers";

const releaseLimit = 32;
const unavailable = { status: "unavailable" } as const;
const ambiguous = { status: "ambiguous" } as const;

interface Readers {
  verifier: Pick<FinalizedMetadataVerifier, "verifyAppAuthority" | "verifyRelease">;
  discovery: Pick<HeliusReleaseDiscovery, "discoverBoundedReleases">;
  store: Pick<typeof approvalProvider, "publicVersionIndex" | "lookupSeekerHubRelease">;
  json: typeof fetchHardenedJson;
}

// Neither NFT presentation nor the install manifest participates in verification.
const appIdentity = appJsonMetadataSchema.pick({ schema_version: true, extensions: true }).extend({
  properties: z.object({ creators: appJsonMetadataSchema.shape.properties.shape.creators.optional() }).optional()
});
const storeFields = releaseJsonMetadataSchema.shape.extensions.shape.solana_dapp_store.shape;
const releaseIdentity = z.object({
  schema_version: releaseJsonMetadataSchema.shape.schema_version,
  properties: z.object({ creators: z.tuple([z.object({ address: z.string(), share: z.literal(100) })]) }),
  extensions: z.object({ solana_dapp_store: z.object({
    android_details: storeFields.android_details.pick({ android_package: true, version_code: true })
  }) })
});

export async function checkSeekerHubListing(
  { appMint, wallet }: VerificationInput, signal: AbortSignal, { verifier, discovery, store, json }: Readers
): Promise<VerificationResult> {
  signal.throwIfAborted();
  let proof;
  try {
    proof = await verifier.verifyAppAuthority({ appMint, wallet });
  } catch (error) {
    return error instanceof Error && error.message === "WALLET_NOT_APP_AUTHORITY"
      ? { status: "not_authority" } : unavailable;
  }
  const { appMetadata, publisherCollectionMint, publisherMetadata } = proof;
  if (proof.wallet !== wallet || proof.appMint !== appMint || appMetadata.mint !== appMint ||
    !appMetadata.nonFungible || !appMetadata.collectionNft ||
    (appMetadata.collection?.key ?? null) !== publisherCollectionMint ||
    (publisherMetadata?.mint ?? null) !== publisherCollectionMint ||
    (publisherCollectionMint !== null && appMetadata.collection?.verified !== true) ||
    !(proof.path === "metadata_update_authority" && appMetadata.updateAuthority === wallet ||
      proof.path === "collection_authority" && proof.collectionAuthorityRecordHash)) return ambiguous;

  const metadata = portalMetadataReader(json, signal);
  const app = appIdentity.safeParse(await metadata("app", appMetadata.metadataUri));
  if (!app.success) return ambiguous;
  if (app.data.properties?.creators?.some(creator => creator.address !== wallet)) return ambiguous;
  const packageName = app.data.extensions.solana_dapp_store.android_package;
  if (packageName.length > 255) return ambiguous;

  // Use the shared complete catalogue, not Next's stale-while-revalidate display projection.
  signal.throwIfAborted();
  const { fetchedAt, versions } = await store.publicVersionIndex();
  const age = Date.now() - fetchedAt;
  if (!Number.isSafeInteger(fetchedAt) || age < 0 || age >= 300_000 || !Object.keys(versions).length) return unavailable;
  if (!Object.hasOwn(versions, packageName)) return { status: "not_listed" };
  const version = versions[packageName];
  if (!version || !/^[1-9]\d{0,9}$/.test(version) || Number(version) > 2147483647) return unavailable;
  const versionCode = Number(version);

  signal.throwIfAborted();
  const entry = await store.lookupSeekerHubRelease(packageName, BigInt(versionCode), signal);
  const android = entry?.androidDetails;
  if (!entry || android?.versionCode !== versionCode || !android.version || !android.certFingerprint ||
    !entry.installFile?.sha256) return unavailable;

  signal.throwIfAborted();
  const assets = await discovery.discoverBoundedReleases(appMint, releaseLimit, signal);
  if (!assets.length || assets.length > releaseLimit) return ambiguous;

  // Stable protocol-1 witness only. Never infer which NFT represents the published edit.
  let listingMint: string | undefined;
  let incomplete = false;
  const mints = assets.filter(asset => !asset.burnt && asset.compression === "uncompressed").map(asset => asset.mint);
  for (const mint of mints.sort()) {
    signal.throwIfAborted();
    if (!isMintOrWallet(mint) || mint === appMint) continue;
    try {
      const { evidence } = await verifier.verifyRelease(mint, appMint);
      if (evidence.mint !== mint || !evidence.nonFungible || !evidence.immutable ||
        evidence.collection?.verified !== true || evidence.collection.key !== appMint ||
        evidence.updateAuthority !== wallet) continue;
      // This is a portal-hosted declaration, not a cryptographic Store attestation.
      const release = releaseIdentity.safeParse(await metadata("release", evidence.metadataUri));
      if (!release.success || release.data.properties.creators[0].address !== wallet) continue;
      const android = release.data.extensions.solana_dapp_store.android_details;
      if (android.android_package === packageName && android.version_code === versionCode) {
        listingMint = mint;
        break;
      }
    } catch {
      signal.throwIfAborted();
      incomplete = true;
    }
  }
  if (!listingMint) return incomplete ? unavailable : ambiguous;

  const listing = {
    description: entry.description ?? null, icon: entry.icon?.uri ?? null, banner: entry.banner?.uri ?? null,
    screenshots: entry.screenshots?.flatMap(image => image ? [image.uri] : []) ?? []
  };
  return {
    status: "ok", authority: proof.path, packageName, versionCode, listingMint, verifiedListing: true,
    versionName: android.version,
    apkSha256: entry.installFile.sha256.replaceAll(":", "").toLowerCase(),
    certificateSha256: android.certFingerprint.replaceAll(":", "").toLowerCase(),
    ...(entry.displayName ? { listingName: entry.displayName } : {}),
    ...(listing.description || listing.icon || listing.banner || listing.screenshots.length ? { listing } : {})
  };
}

export async function verifySeekerHub(input: VerificationInput, signal: AbortSignal): Promise<VerificationResult> {
  return await withSeekerHubReaders(signal, readers =>
    checkSeekerHubListing(input, signal, { ...readers, store: approvalProvider })
  ) ?? unavailable;
}

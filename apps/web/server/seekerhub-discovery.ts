import type { fetchHardenedJson, FinalizedMetadataVerifier, HeliusReleaseDiscovery } from "@hub/solana";
import { appJsonMetadataSchema, publisherJsonMetadataSchema } from "@hub/validation";
import { z } from "zod";
import {
  candidateLimit, safeText, type Candidate, type DiscoveryInput, type DiscoveryResult
} from "./seekerhub-discovery-handler";
import { isMintOrWallet } from "./seekerhub-handler";
import { metadataReader, withSeekerHubReaders } from "./seekerhub-readers";

interface Readers {
  verifier: Pick<FinalizedMetadataVerifier, "verifyAppAuthority">;
  discovery: Pick<HeliusReleaseDiscovery, "discoverBoundedWalletMints">;
  json: typeof fetchHardenedJson;
}

const appSchema = appJsonMetadataSchema.omit({ image: true }).extend({
  description: z.string().trim().max(500).catch("")
});
const notCandidate = new Set([
  "WALLET_NOT_APP_AUTHORITY", "TOKEN_METADATA_ACCOUNT_MISSING", "APP_MUST_BE_COLLECTION_NFT",
  "APP_PUBLISHER_COLLECTION_NOT_VERIFIED", "INVALID_PUBLISHER_COLLECTION_TOKEN_STANDARD"
]);

async function readCandidate(
  wallet: string, appMint: string, signal: AbortSignal, { verifier, json }: Readers
): Promise<Candidate | null> {
  let proof;
  try {
    proof = await verifier.verifyAppAuthority({ wallet, appMint });
  } catch (error) {
    if (error instanceof Error && notCandidate.has(error.message)) return null;
    throw error;
  }
  const { appMetadata, publisherMetadata, publisherCollectionMint } = proof;
  if (proof.wallet !== wallet || proof.appMint !== appMint || appMetadata.mint !== appMint ||
    (proof.path === "metadata_update_authority" && appMetadata.updateAuthority !== wallet) ||
    (appMetadata.collection?.key ?? null) !== publisherCollectionMint ||
    (publisherMetadata?.mint ?? null) !== publisherCollectionMint ||
    (publisherCollectionMint !== null && appMetadata.collection?.verified !== true) ||
    (proof.path !== "metadata_update_authority" && proof.path !== "collection_authority")) {
    throw new Error("INCONSISTENT_AUTHORITY");
  }
  const metadata = metadataReader(json, signal);
  const app = appSchema.safeParse(await metadata(appMetadata.metadataUri));
  if (!app.success) return null;
  const packageName = app.data.extensions.solana_dapp_store.android_package;
  const name = app.data.name.trim();
  if (packageName.length > 255 || !name || !safeText(name, 80)) return null;
  if (publisherMetadata &&
    !publisherJsonMetadataSchema.safeParse(await metadata(publisherMetadata.metadataUri)).success) return null;
  const description = app.data.description;
  return { appMint, packageName, name, description: description && safeText(description, 500) ? description : null };
}

export async function collectSeekerHubApps(
  { wallet, appMint }: DiscoveryInput, signal: AbortSignal, readers: Readers
): Promise<DiscoveryResult> {
  signal.throwIfAborted();
  const stopStartingReads = Date.now() + 40_000;
  const page = appMint ? { mints: [appMint], partial: false } :
    await readers.discovery.discoverBoundedWalletMints(wallet, candidateLimit, signal);
  let partial = page.partial || page.mints.length > candidateLimit;
  const apps: Candidate[] = [];
  let failures = 0;
  for (const mint of new Set(page.mints.slice(0, candidateLimit))) {
    signal.throwIfAborted();
    if (!isMintOrWallet(mint)) {
      partial = true;
      continue;
    }
    if (Date.now() >= stopStartingReads) {
      partial = true;
      break;
    }
    try {
      const candidate = await readCandidate(wallet, mint, signal, readers);
      if (candidate) apps.push(candidate);
    } catch (error) {
      signal.throwIfAborted();
      partial = true;
      // Do not multiply an exhausted RPC retry budget across the wallet.
      failures++;
      if (failures >= 3 || (error instanceof Error && error.message === "ACCOUNT_READ_FAILED")) break;
    }
  }
  signal.throwIfAborted();
  if (failures && !apps.length) throw new Error("DISCOVERY_UNAVAILABLE");
  return { partial, apps };
}

export async function discoverSeekerHub(input: DiscoveryInput, signal: AbortSignal): Promise<DiscoveryResult> {
  const result = await withSeekerHubReaders(signal, readers => collectSeekerHubApps(input, signal, readers));
  if (!result) throw new Error("DISCOVERY_UNAVAILABLE");
  return result;
}

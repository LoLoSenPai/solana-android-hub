import {
  createHeliusFinalizedAccountReader, createHeliusReleaseDiscovery, fetchHardenedJson, FinalizedMetadataVerifier
} from "@hub/solana";

export function metadataReader(json: typeof fetchHardenedJson, signal: AbortSignal) {
  return (uri: string) => {
    signal.throwIfAborted();
    return json(uri, { maxBytes: 512 * 1024, timeoutMs: 5000 });
  };
}

const portalApp = /^https:\/\/r2\.(?:solanamobiledappstore|solanaappstore)\.com\/m\/[A-Za-z0-9_-][A-Za-z0-9._/-]*$/;
const portalRelease = /^https:\/\/r2\.(?:solanamobiledappstore|solanaappstore)\.com\/a\/[A-Za-z0-9_-]+\.json$/;

export function portalMetadataReader(json: typeof fetchHardenedJson, signal: AbortSignal) {
  return async (kind: "app" | "release", uri: string) => {
    signal.throwIfAborted();
    const pattern = kind === "app" ? portalApp : portalRelease;
    if (!pattern.test(uri) || uri.includes("..") || new URL(uri).href !== uri) return null;
    return json(uri, { maxBytes: 512 * 1024, timeoutMs: 5000, rejectRedirects: true });
  };
}

// Hold the slot until the underlying reads settle, even after the HTTP deadline.
let active = 0;
export async function withSeekerHubReaders<T>(
  signal: AbortSignal,
  run: (readers: {
    verifier: FinalizedMetadataVerifier;
    discovery: ReturnType<typeof createHeliusReleaseDiscovery>;
    json: typeof fetchHardenedJson;
  }) => Promise<T>
): Promise<T | undefined> {
  signal.throwIfAborted();
  const key = process.env.HELIUS_API_KEY;
  if (!key || active >= 2) return undefined;
  active++;
  try {
    const reader = createHeliusFinalizedAccountReader(key);
    // Transport errors must never impersonate a verifier decision, even with the same message.
    async function read<R>(run: () => Promise<R>) {
      signal.throwIfAborted();
      try {
        return await run();
      } catch {
        throw new Error("ACCOUNT_READ_FAILED");
      }
    }
    const verifier = new FinalizedMetadataVerifier({
      getAccount: address => read(() => reader.getAccount(address)),
      getFinalizedSlot: () => read(() => reader.getFinalizedSlot())
    });
    return await run({ verifier, discovery: createHeliusReleaseDiscovery(key), json: fetchHardenedJson });
  } finally {
    active--;
  }
}

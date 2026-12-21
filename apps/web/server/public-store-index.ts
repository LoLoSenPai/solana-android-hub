import { unstable_cache } from "next/cache";
import { OfficialSolanaMobileApprovalProvider } from "./solana-mobile-approval-provider";

export const approvalProvider = new OfficialSolanaMobileApprovalProvider();

// One complete consumer-feed scan for all public checks. No visitor input, votes,
// publisher state or authorization decisions go into the shared data cache.
const readIndex = unstable_cache(
  () => approvalProvider.publicVersionIndex(),
  ["publisher-public-versions-v1"],
  { revalidate: 300 }
);

export async function warmPublicIndex() {
  if (!approvalProvider.hasFreshCatalog) return;
  try {
    await readIndex();
  } catch {
    // Publishing must remain independent of the public display cache.
    console.warn("PUBLIC_STORE_INDEX_WARM_FAILED");
  }
}

export async function lookupPublicRelease(androidPackage: string) {
  const index = await readIndex().catch(() => null);
  // Next can serve stale data while revalidating. After one missed 15-minute
  // sync interval prefer a live lookup, including its "unavailable" outcome.
  if (!index || Date.now() - index.fetchedAt > 20 * 60_000) {
    return approvalProvider.lookupLatestVisibleRelease(androidPackage);
  }
  const version = index.versions[androidPackage];
  if (version === undefined) return { status: "not_visible" as const, androidPackage };
  if (version === null) return { status: "unavailable" as const, androidPackage };
  return { status: "visible" as const, androidPackage, versionCode: BigInt(version) };
}

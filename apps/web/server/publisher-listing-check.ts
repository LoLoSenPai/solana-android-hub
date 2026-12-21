import { getAppRequestCounts } from "./app-requests";
import { requestCandidates } from "./app-requests-catalog";
import { lookupPublicRelease } from "./public-store-index";
import { listCatalog } from "./catalog-service";
import { listingCheckSchema } from "../app/publisher/publisher-preview";

const trackerTimeoutMs = 2_000;

async function findTrackerMetadata(packageName: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), trackerTimeoutMs);
  });
  try {
    // Let the shared tracker refresh finish even if this lookup reaches its deadline.
    const candidates = await Promise.race([requestCandidates(), timeout]);
    return candidates?.find((candidate) => candidate.packageName === packageName) ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function checkPublisherListing(packageName: string) {
  const [lookup, catalog, counts] = await Promise.all([
    lookupPublicRelease(packageName).catch(() => null),
    listCatalog({ channel: "approved" }),
    getAppRequestCounts([packageName])
  ]);
  const listing = catalog.find(({ latestRelease }) =>
    latestRelease.packageName === packageName && !latestRelease.previewOnly &&
    latestRelease.trust.releaseAuthenticity === "server_binary_valid" &&
    latestRelease.trust.solanaMobileApproval === "verified_approved");
  const live = listing ? {
    slug: listing.slug,
    versionCode: listing.latestRelease.versionCode,
    versionName: listing.latestRelease.versionName
  } : null;
  const check = lookup?.androidPackage === packageName ? lookup : null;
  const candidate = check?.status === "visible" ? await findTrackerMetadata(packageName) : null;
  const storeVersionCode = check?.status === "visible" ? check.versionCode.toString() : null;
  const liveVersionName = live?.versionCode === storeVersionCode ? live.versionName : null;
  const trackerVersionName = candidate?.versionCode === storeVersionCode ? candidate.versionName : null;

  return listingCheckSchema.parse({
    kind: "checked",
    packageName,
    name: listing?.name ?? candidate?.name ?? null,
    publisher: listing?.publisher?.displayName ?? candidate?.publisher ?? null,
    iconUrl: listing?.iconUrl ?? candidate?.iconUrl ?? null,
    count: counts.get(packageName) ?? 0,
    store: storeVersionCode === null
      ? { status: check?.status === "not_visible" ? "not_visible" : "unavailable" }
      : { status: "visible", versionCode: storeVersionCode, versionName: liveVersionName ?? trackerVersionName ?? null },
    live
  });
}

import type { NormalizedReleaseMetadata } from "@hub/validation";

type Candidate = { mint: string; normalized: NormalizedReleaseMetadata };
type Media = { purpose: string; uri: string };

// A listing-only Release NFT can reuse the complete binary manifest. A different
// manifest, even with the same versionCode, must follow the conflict checks.
function manifestKey({ normalized: r }: Candidate): string {
  return JSON.stringify([r.packageName, String(r.versionCode), r.apkSha256, r.apkSize,
    r.certificateSha256, r.minSdk, r.targetSdk, r.permissions]);
}

export function groupReleases<T extends Candidate>(items: readonly T[], priorMints: readonly string[]) {
  const priorities = new Map(priorMints.map((mint, index) => [mint, index]));
  const priority = (item: T) => priorities.get(item.mint) ?? Number.MAX_SAFE_INTEGER;
  const groups = new Map<string, T[]>();
  for (const item of items.toSorted((a, b) => Number(a.normalized.versionCode - b.normalized.versionCode)
    || priority(a) - priority(b) || a.mint.localeCompare(b.mint))) {
    const key = manifestKey(item);
    const matches = groups.get(key);
    if (matches) matches.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()];
}

// The store serves content-addressed assets on both the R2 and apex hosts.
function mediaKey(uri: string) {
  return uri.replace(/^https:\/\/(?:r2\.)?(?:solanaappstore|solanamobiledappstore)\.com\/a\/([a-f0-9]{64}\.[a-z0-9]+)$/i, "asset:$1");
}

export function confirmedListing<T extends Candidate>(candidates: readonly T[], media: readonly Media[]) {
  const key = (entries: readonly Media[]) => entries.map(({ purpose, uri }) =>
    [purpose.toLowerCase(), mediaKey(uri)].join("=")).sort().join("\n");
  const expected = key(media.filter(({ purpose }) => ["icon", "screenshot", "banner", "featuregraphic"].includes(purpose.toLowerCase())));
  const matching = candidates.filter(({ normalized: r }) => key([
    { purpose: "icon", uri: r.iconUri },
    ...r.screenshots.map((uri) => ({ purpose: "screenshot", uri })),
    ...(r.bannerUri ? [{ purpose: "banner", uri: r.bannerUri }] : []),
    ...(r.featureGraphicUri ? [{ purpose: "featureGraphic", uri: r.featureGraphicUri }] : [])
  ]) === expected);
  const first = matching[0];
  if (!first || matching.length === 1) return first;
  // The feed cannot distinguish different copy or screenshot orders. Exact
  // repeats are interchangeable, so keep the highest-priority mint.
  const content = JSON.stringify(listingContent(first));
  return matching.every((item) => JSON.stringify(listingContent(item)) === content) ? first : undefined;
}

function listingContent({ normalized: r }: Candidate) {
  return {
    shortDescription: r.shortDescription, description: r.description, iconUri: r.iconUri,
    screenshots: r.screenshots, bannerUri: r.bannerUri ?? null, featureGraphicUri: r.featureGraphicUri ?? null
  };
}

export function storefront(item: Candidate) {
  return { mint: item.mint, ...listingContent(item) };
}

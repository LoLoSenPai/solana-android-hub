import { z } from "zod";
import { fetchCandidates } from "../catalog/requests";

const catalogResults = z.object({
  items: z.array(z.object({
    name: z.string(), slug: z.string(), publisher: z.object({ displayName: z.string().nullable() }).nullish(),
    latestRelease: z.object({
      packageName: z.string(), previewOnly: z.boolean(),
      trust: z.object({ releaseAuthenticity: z.string(), solanaMobileApproval: z.string() })
    })
  }))
});

export const publisherStatsSchema = z.object({
  requests: z.int().nonnegative(), views: z.int().nonnegative(), installIntents: z.int().nonnegative()
});

export type PublisherStats = z.infer<typeof publisherStatsSchema>;
export type ListingPreview =
  | { kind: "live"; name: string; publisher: string | null; slug: string }
  | { kind: "requested"; name: string; publisher: string | null; count: number }
  | { kind: "invalid" | "unavailable" | "missing" };

export function validPackage(packageName: string) {
  return packageName.length <= 255 && /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(packageName);
}

export async function loadListingPreview(packageName: string, signal: AbortSignal): Promise<ListingPreview> {
  if (!validPackage(packageName)) return { kind: "invalid" };
  // The catalogue search accepts 100 characters. Match the complete package locally in either case.
  const query = packageName.length <= 100 ? `&query=${encodeURIComponent(packageName)}` : "";
  let catalogAvailable = false;
  try {
    const response = await fetch(`/api/v1/catalog?channel=approved${query}`, { signal, cache: "no-store" });
    if (!response.ok) throw new Error("Catalogue unavailable");
    const catalog = catalogResults.parse(await response.json());
    catalogAvailable = true;
    const live = catalog.items.find(({ latestRelease }) =>
      latestRelease.packageName === packageName && !latestRelease.previewOnly &&
      latestRelease.trust.releaseAuthenticity === "server_binary_valid" &&
      latestRelease.trust.solanaMobileApproval === "verified_approved");
    if (live) return { kind: "live", name: live.name, publisher: live.publisher?.displayName ?? null, slug: live.slug };
  } catch {
    if (signal.aborted) return { kind: "unavailable" };
  }
  try {
    const requests = await fetchCandidates(packageName, signal);
    const requested = requests.find((item) => item.packageName === packageName);
    if (requested) return { kind: "requested", name: requested.name, publisher: requested.publisher, count: requested.count };
    return { kind: catalogAvailable ? "missing" : "unavailable" };
  } catch {
    return { kind: "unavailable" };
  }
}

import { z } from "zod";

const versionCode = z.string().regex(/^\d+$/);

export const listingCheckSchema = z.object({
  kind: z.literal("checked"),
  packageName: z.string(),
  name: z.string().nullable(),
  publisher: z.string().nullable(),
  iconUrl: z.url({ protocol: /^https?$/ }).nullable().catch(null),
  count: z.int().nonnegative(),
  store: z.union([
    z.object({ status: z.literal("visible"), versionCode, versionName: z.string().nullable() }),
    z.object({ status: z.enum(["not_visible", "unavailable"]) })
  ]),
  live: z.object({ slug: z.string(), versionCode, versionName: z.string() }).nullable()
});

export const publisherStatsSchema = z.object({
  requests: z.int().nonnegative(), views: z.int().nonnegative(), installIntents: z.int().nonnegative()
});

export type PublisherStats = z.infer<typeof publisherStatsSchema>;
export type ListingPreview =
  | z.infer<typeof listingCheckSchema>
  | { kind: "invalid" | "unavailable" };

export function validPackage(packageName: string) {
  return packageName.length <= 255 && /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(packageName);
}

export async function loadListingPreview(packageName: string, signal: AbortSignal): Promise<ListingPreview> {
  if (!validPackage(packageName)) return { kind: "invalid" };
  try {
    const response = await fetch(`/api/v1/publisher/listing-check?package=${encodeURIComponent(packageName)}`, {
      signal, cache: "no-store"
    });
    if (!response.ok) return { kind: "unavailable" };
    const result = listingCheckSchema.parse(await response.json());
    return result.packageName === packageName ? result : { kind: "unavailable" };
  } catch {
    return { kind: "unavailable" };
  }
}

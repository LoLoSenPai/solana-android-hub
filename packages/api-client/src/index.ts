import { z } from "zod";
export { developerInvite, projectHandle, publicAppUrl, requestCandidatesPath, storeIcon, xInviteUrl } from "./discovery";
import {
  CATALOG_CATEGORIES,
  CATALOG_SORTS,
  EMPTY_PUBLISHER_LINKS,
  GAME_GENRES,
  PUBLISHER_LINK_TYPES,
  type CatalogCategory,
  type CatalogChannel,
  type CatalogSort,
  type GameGenre,
  type PublisherLinks
} from "@hub/domain";

export { CATALOG_CATEGORIES, CATALOG_SORTS, EMPTY_PUBLISHER_LINKS, GAME_GENRES, PUBLISHER_LINK_TYPES };
export type { CatalogCategory, CatalogChannel, CatalogSort, GameGenre, PublisherLinks };

export const catalogCategorySchema = z.enum(CATALOG_CATEGORIES);
export const catalogSortSchema = z.enum(CATALOG_SORTS);
export const gameGenreSchema = z.enum(GAME_GENRES);
export const publisherLinksDtoSchema = z.object({
  website: z.url().nullable(),
  x: z.url().nullable(),
  discord: z.url().nullable(),
  telegram: z.url().nullable()
}).default(EMPTY_PUBLISHER_LINKS);

export const publisherProfileDtoSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  displayName: z.string().nullable(),
  bio: z.string().nullable(),
  avatarUrl: z.url().nullable(),
  portfolioUrl: z.url().nullable(),
  links: publisherLinksDtoSchema
});

export type PublisherProfileDto = z.infer<typeof publisherProfileDtoSchema>;

export const catalogPublisherDtoSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  displayName: z.string().nullable()
});

export const trustFactsDtoSchema = z.object({
  publisherControl: z.literal("verified"),
  distributionConsent: z.literal("active"),
  releaseAuthenticity: z.enum(["development_preview", "server_binary_valid"]),
  solanaMobileApproval: z.enum(["unknown", "verified_approved", "rejected"])
});

export const releaseDtoSchema = z.object({
  id: z.uuid(),
  releaseMint: z.string(),
  packageName: z.string(),
  versionName: z.string(),
  versionCode: z.string().regex(/^\d+$/),
  apkUrl: z.url(),
  apkSize: z.int().positive(),
  apkSha256: z.string().regex(/^[0-9a-f]{64}$/),
  certificateSha256: z.string().regex(/^[0-9a-f]{64}$/),
  minSdk: z.int().positive(),
  targetSdk: z.int().positive().nullable(),
  permissions: z.array(z.string()),
  previewOnly: z.boolean(),
  trust: trustFactsDtoSchema
});

export const solanaMobileRatingDtoSchema = z.object({
  averageRating: z.number().min(0).max(5),
  reviewCount: z.int().nonnegative(),
  reviewsByRating: z.tuple([
    z.int().nonnegative(),
    z.int().nonnegative(),
    z.int().nonnegative(),
    z.int().nonnegative(),
    z.int().nonnegative()
  ])
}).refine(
  (value) => value.reviewCount === value.reviewsByRating.reduce((total, count) => total + count, 0),
  { message: "Review count must match the rating buckets", path: ["reviewCount"] }
);

export const solanaMobileStoreDtoSchema = z.object({
  status: z.enum(["visible", "not_visible"]),
  versionCode: z.string().regex(/^[1-9]\d*$/).nullable(),
  checkedAt: z.iso.datetime(),
  sourceReference: z.literal("https://dappstore.solanamobile.com/graphql#explore")
});

export const catalogAppDtoSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  appMint: z.string(),
  name: z.string(),
  shortDescription: z.string().nullable(),
  description: z.string().nullable(),
  iconUrl: z.url().nullable(),
  screenshots: z.array(z.url()),
  bannerUrl: z.url().nullable().default(null),
  featureGraphicUrl: z.url().nullable().default(null),
  category: catalogCategorySchema.default("other"),
  genres: z.array(gameGenreSchema).default([]),
  publisherLinks: publisherLinksDtoSchema,
  publisher: catalogPublisherDtoSchema.nullable().optional(),
  solanaMobileRating: solanaMobileRatingDtoSchema.nullable().default(null),
  solanaMobileStore: solanaMobileStoreDtoSchema.nullable().default(null),
  firstPublishedAt: z.iso.datetime().nullish(),
  releaseUpdatedAt: z.iso.datetime().nullable().default(null),
  latestRelease: releaseDtoSchema
});

const feedbackPage = z.object({
  enabled: z.literal(true),
  origin: z.literal("https://seeker-hub.lololabs.xyz"),
  liveId: z.uuidv4(),
  appMint: z.string(),
  packageName: z.string()
});

export const catalogResponseSchema = z.object({
  items: z.array(catalogAppDtoSchema),
  nextCursor: z.string().nullable(),
  requestId: z.string()
});

export const publicPublisherProfileDtoSchema = z.object({
  profile: publisherProfileDtoSchema,
  apps: z.array(catalogAppDtoSchema)
});

export type PublicPublisherProfileDto = z.infer<typeof publicPublisherProfileDtoSchema>;

export const publicConfigDtoSchema = z.object({
  appEnvironment: z.enum(["local", "staging", "production"]),
  defaultCatalogChannel: z.literal("trusted"),
  previewEnabled: z.boolean(),
  solanaNetwork: z.literal("mainnet-beta")
});

export type TrustFactsDto = z.infer<typeof trustFactsDtoSchema>;
export type ReleaseDto = z.infer<typeof releaseDtoSchema>;
export type SolanaMobileRatingDto = z.infer<typeof solanaMobileRatingDtoSchema>;
export type CatalogAppDto = z.infer<typeof catalogAppDtoSchema>;
export type CatalogResponse = z.infer<typeof catalogResponseSchema>;
export type PublicConfigDto = z.infer<typeof publicConfigDtoSchema>;

export class HubApiClient {
  public constructor(private readonly origin: string, private readonly fetchImpl: typeof fetch = fetch) {}

  public async getConfig(): Promise<PublicConfigDto> {
    return publicConfigDtoSchema.parse(await this.getJson("/api/v1/config"));
  }

  public async getAppFeedback(appMint: string, packageName: string) {
    const url = new URL("/api/v1/integrations/seekerhub/page", this.origin);
    url.searchParams.set("appMint", appMint);
    url.searchParams.set("packageName", packageName);
    try {
      const page = feedbackPage.safeParse(await this.getJson(url));
      if (!page.success || page.data.appMint !== appMint || page.data.packageName !== packageName) return null;
      return { appMint, packageName, liveId: page.data.liveId };
    } catch {
      // An older/offline Dapport server must not prevent opening an app.
      return null;
    }
  }

  public async getPublicPublisherProfile(slug: string, input: { channel?: CatalogChannel } = {}): Promise<PublicPublisherProfileDto> {
    const url = new URL(`/api/v1/publishers/${encodeURIComponent(slug)}`, this.origin);
    if (input.channel) url.searchParams.set("channel", input.channel);
    return publicPublisherProfileDtoSchema.parse(await this.getJson(url));
  }

  public async getCatalog(input: {
    channel?: CatalogChannel;
    query?: string;
    category?: CatalogCategory;
    sort?: CatalogSort;
    androidSdk?: number;
    genre?: GameGenre;
  } = {}): Promise<CatalogResponse> {
    const url = new URL("/api/v1/catalog", this.origin);
    if (input.channel) url.searchParams.set("channel", input.channel);
    if (input.query) url.searchParams.set("query", input.query);
    if (input.category) url.searchParams.set("category", input.category);
    if (input.sort) url.searchParams.set("sort", input.sort);
    if (input.androidSdk !== undefined) url.searchParams.set("androidSdk", input.androidSdk.toString());
    if (input.genre) url.searchParams.set("genre", input.genre);
    return catalogResponseSchema.parse(await this.getJson(url));
  }

  private async getJson(url: string | URL): Promise<unknown> {
    const response = await this.fetchImpl(url, {
      cache: "no-store",
      headers: { accept: "application/json", "cache-control": "no-cache" }
    });
    if (!response.ok) throw new Error(`Hub API request failed with ${response.status}`);
    return response.json() as Promise<unknown>;
  }
}

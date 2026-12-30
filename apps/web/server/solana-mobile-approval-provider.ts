import type {
  OfficialStoreRatingLookup,
  OfficialStoreReleaseLookup,
  OfficialStoreSystemContext,
  SolanaMobileApprovalProvider,
  SolanaMobileRatingProvider
} from "@hub/domain";
import { z } from "zod";

export const SOLANA_MOBILE_GRAPHQL_ENDPOINT = "https://dappstore.solanamobile.com/graphql";
export const SOLANA_MOBILE_CATALOG_SOURCE = `${SOLANA_MOBILE_GRAPHQL_ENDPOINT}#explore`;
export const SOLANA_MOBILE_RATING_SOURCE = `${SOLANA_MOBILE_GRAPHQL_ENDPOINT}#dAppByAndroidPackage.rating`;

export const SEEKER_STORE_CONTEXT: OfficialStoreSystemContext = {
  locale: "en-US",
  platformSdk: 34,
  pixelDensity: 480,
  model: "SEEKER"
};

const PAGE_SIZE = 20;
const MAX_CATALOG_PAGES = 1_000;
const CATALOG_CACHE_MS = 5 * 60 * 1_000;
const CATALOG_ERROR_CACHE_MS = 30 * 1_000;
const CATALOG_TIMEOUT_MS = 45 * 1_000;
const MAX_RESPONSE_BYTES = 64 * 1024;
const REQUEST_TIMEOUT_MS = 5_000;
const androidPackageSchema = z.string().trim().min(3).max(255)
  .regex(/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/);
const storeImage = z.object({ uri: z.string() }).nullable().catch(null);
const releaseSchema = z.object({
  displayName: z.string().optional().catch(undefined),
  description: z.string().optional().catch(undefined),
  icon: storeImage.optional(),
  banner: storeImage.optional(),
  screenshots: z.array(storeImage).optional().catch(undefined),
  installFile: z.object({ sha256: z.string() }).optional().catch(undefined),
  media: z.array(z.object({ purpose: z.string(), uri: z.string() })).optional(),
  androidDetails: z.object({
    version: z.string().optional().catch(undefined),
    certFingerprint: z.string().optional().catch(undefined),
    versionCode: z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
  }).nullable()
}).nullable();
const exploreResponseSchema = z.object({
  data: z.object({
    explore: z.object({
      units: z.object({
        edges: z.array(z.object({
          node: z.object({
            __typename: z.string(),
            dApps: z.object({
              pageInfo: z.object({ hasNextPage: z.boolean() }),
              edges: z.array(z.object({
                node: z.object({
                  androidPackage: androidPackageSchema,
                  lastRelease: releaseSchema
                })
              }))
            }).optional()
          }).passthrough()
        }))
      })
    })
  }).nullable().optional(),
  errors: z.array(z.object({ message: z.string().optional() }).passthrough()).optional()
}).passthrough();
const ratingValueSchema = z.object({
  rating: z.number().finite().min(0).max(5),
  reviewsByRating: z.array(z.number().int().nonnegative()).max(5)
}).nullable();
const ratingResponseSchema = z.object({
  data: z.object({
    dAppByAndroidPackage: z.object({
      androidPackage: androidPackageSchema,
      rating: ratingValueSchema
    }).nullable()
  }).nullable().optional(),
  errors: z.array(z.object({ message: z.string().optional() }).passthrough()).optional()
}).passthrough();

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export class OfficialSolanaMobileApprovalProvider implements SolanaMobileApprovalProvider, SolanaMobileRatingProvider {
  private listingPages = new Map<string, number>();
  private catalogPromise: Promise<Map<string, bigint | null>> | null = null;
  private catalogExpiresAt = 0;
  private catalogLoading = false;

  public constructor(
    private readonly fetchImpl: FetchLike = fetch,
    private readonly now: () => Date = () => new Date()
  ) {}

  public async lookupLatestVisibleRelease(androidPackage: string): Promise<OfficialStoreReleaseLookup> {
    const checkedAt = this.now().toISOString();
    const parsedPackage = androidPackageSchema.safeParse(androidPackage);
    if (!parsedPackage.success) return unavailable(androidPackage, checkedAt, "INVALID_ANDROID_PACKAGE");

    try {
      const catalog = await this.loadVisibleCatalog();
      const versionCode = catalog.get(parsedPackage.data);
      if (versionCode === null) return unavailable(parsedPackage.data, checkedAt, "OFFICIAL_PROVIDER_RELEASE_UNAVAILABLE");
      if (versionCode === undefined) {
        return {
          status: "not_visible",
          androidPackage: parsedPackage.data,
          checkedAt,
          systemContext: SEEKER_STORE_CONTEXT,
          sourceReference: SOLANA_MOBILE_CATALOG_SOURCE
        };
      }
      return {
        status: "visible",
        androidPackage: parsedPackage.data,
        versionCode,
        checkedAt,
        systemContext: SEEKER_STORE_CONTEXT,
        sourceReference: SOLANA_MOBILE_CATALOG_SOURCE
      };
    } catch (error) {
      const code = error instanceof OfficialProviderError ? error.code : "OFFICIAL_PROVIDER_UNAVAILABLE";
      return unavailable(parsedPackage.data, checkedAt, code);
    }
  }

  public async lookupRating(androidPackage: string): Promise<OfficialStoreRatingLookup> {
    const checkedAt = this.now().toISOString();
    const parsedPackage = androidPackageSchema.safeParse(androidPackage);
    if (!parsedPackage.success) return ratingUnavailable(androidPackage, checkedAt, "INVALID_ANDROID_PACKAGE");

    try {
      const parsed = await this.fetchRating(parsedPackage.data);
      const app = parsed.data?.dAppByAndroidPackage;
      if (app && app.androidPackage !== parsedPackage.data) {
        throw new OfficialProviderError("OFFICIAL_PROVIDER_PACKAGE_MISMATCH");
      }
      const reviewsByRating = normalizeRatingBuckets(app?.rating?.reviewsByRating ?? []);
      return {
        status: "available",
        androidPackage: parsedPackage.data,
        averageRating: app?.rating?.rating ?? null,
        reviewsByRating,
        checkedAt,
        systemContext: SEEKER_STORE_CONTEXT,
        sourceReference: SOLANA_MOBILE_RATING_SOURCE
      };
    } catch (error) {
      const code = error instanceof OfficialProviderError ? error.code : "OFFICIAL_PROVIDER_UNAVAILABLE";
      return ratingUnavailable(parsedPackage.data, checkedAt, code);
    }
  }

  public get hasFreshCatalog() {
    return this.listingPages.size > 0 && !this.catalogLoading && this.now().getTime() < this.catalogExpiresAt;
  }

  // Only for the public availability comparison. Never feed this projection back into approvals.
  public async publicVersionIndex() {
    const catalog = await this.loadVisibleCatalog();
    return {
      fetchedAt: this.catalogExpiresAt - CATALOG_CACHE_MS,
      versions: Object.fromEntries(Array.from(catalog, ([pkg, version]) => [pkg, version?.toString() ?? null] as const))
    };
  }

  private loadVisibleCatalog(): Promise<Map<string, bigint | null>> {
    const now = this.now().getTime();
    if (this.catalogPromise && (this.catalogLoading || now < this.catalogExpiresAt)) return this.catalogPromise;

    this.catalogLoading = true;
    this.catalogPromise = this.fetchVisibleCatalog().then((catalog) => {
      this.catalogLoading = false;
      this.catalogExpiresAt = this.now().getTime() + CATALOG_CACHE_MS;
      return catalog;
    }, (error: unknown) => {
      this.catalogLoading = false;
      this.listingPages.clear();
      // Reuse the rejected snapshot briefly so a batch does not restart the crawl per app.
      this.catalogExpiresAt = this.now().getTime() + CATALOG_ERROR_CACHE_MS;
      throw error;
    });
    return this.catalogPromise;
  }

  public async lookupListingMedia(androidPackage: string, versionCode: bigint) {
    const listing = await this.lookupListing(androidPackage, versionCode, "media");
    return listing?.media ?? null;
  }

  // Read the name and media from the very same visible package/version.
  public async lookupListingWithName(androidPackage: string, versionCode: bigint, signal?: AbortSignal) {
    try {
      return await this.lookupListing(androidPackage, versionCode, "namedMedia");
    } catch (error) {
      if (!(error instanceof OfficialProviderError) || error.code !== "DISPLAY_NAME_UNAVAILABLE") throw error;
      // Discard the partial response. Recheck the exact row without the optional field.
      signal?.throwIfAborted();
      const media = await this.lookupListingMedia(androidPackage, versionCode);
      return media ? { media, displayName: undefined } : null;
    }
  }

  // SeekerHub only: never use the detail resolver, which can include portal drafts.
  public async lookupSeekerHubRelease(
    androidPackage: string, versionCode: bigint, signal: AbortSignal
  ): Promise<z.infer<typeof releaseSchema>> {
    signal.throwIfAborted();
    try {
      return await this.lookupListing(androidPackage, versionCode, "seekerHub", signal);
    } catch {
      // Discard partial GraphQL results; optional copy and images must not gate publication.
      signal.throwIfAborted();
      const core = await this.lookupListing(androidPackage, versionCode, "seekerHubCore", signal);
      return core && { androidDetails: core.androidDetails, installFile: core.installFile };
    }
  }

  private async lookupListing(androidPackage: string, versionCode: bigint, fields: Exclude<ListingFields, "version">, signal?: AbortSignal) {
    const catalog = await this.loadVisibleCatalog();
    const page = this.listingPages.get(androidPackage);
    if (page === undefined || catalog.get(androidPackage) !== versionCode) return null;
    signal?.throwIfAborted();
    const result = await this.fetchPage(page, fields, signal);
    for (const { node } of result.data?.explore.units.edges ?? []) {
      if (node.__typename !== "DAppsByCategoryUnit") continue;
      for (const { node: item } of node.dApps?.edges ?? []) {
        const details = item.lastRelease?.androidDetails;
        if (item.androidPackage === androidPackage && details && BigInt(details.versionCode) === versionCode) {
          return item.lastRelease;
        }
      }
    }
    return null;
  }

  private async fetchVisibleCatalog(): Promise<Map<string, bigint | null>> {
    const catalog = new Map<string, bigint | null>();
    const pages = new Map<string, number>();
    const deadline = this.now().getTime() + CATALOG_TIMEOUT_MS;
    for (let page = 0; page < MAX_CATALOG_PAGES; page += 1) {
      if (this.now().getTime() >= deadline) throw new OfficialProviderError("OFFICIAL_PROVIDER_CATALOG_TIMEOUT");
      const parsed = await this.fetchPage(page);
      if (this.now().getTime() >= deadline) throw new OfficialProviderError("OFFICIAL_PROVIDER_CATALOG_TIMEOUT");
      let pageEntries = 0;
      let hasNextPage = false;
      let categoryCount = 0;
      const previousSize = catalog.size;
      for (const edge of parsed.data?.explore.units.edges ?? []) {
        if (edge.node.__typename !== "DAppsByCategoryUnit") continue;
        if (!edge.node.dApps) throw new OfficialProviderError("OFFICIAL_PROVIDER_INVALID_RESPONSE");
        categoryCount += 1;
        hasNextPage ||= edge.node.dApps.pageInfo.hasNextPage;
        for (const appEdge of edge.node.dApps.edges) {
          pageEntries += 1;
          const details = appEdge.node.lastRelease?.androidDetails;
          const version = details ? BigInt(details.versionCode) : null;
          const previousVersion = catalog.get(appEdge.node.androidPackage);
          // A missing release in another category must not erase an observed version.
          if (previousVersion === undefined || previousVersion === null || (version !== null && version > previousVersion)) {
            catalog.set(appEdge.node.androidPackage, version);
            pages.set(appEdge.node.androidPackage, page);
          }
        }
      }
      if (categoryCount === 0) throw new OfficialProviderError("OFFICIAL_PROVIDER_INVALID_RESPONSE");
      if (hasNextPage && (pageEntries === 0 || catalog.size === previousSize)) {
        throw new OfficialProviderError("OFFICIAL_PROVIDER_CATALOG_NOT_PROGRESSING");
      }
      if (!hasNextPage) {
        if (!catalog.size) throw new OfficialProviderError("OFFICIAL_PROVIDER_INVALID_RESPONSE");
        this.listingPages = pages;
        return catalog;
      }
    }
    throw new OfficialProviderError("OFFICIAL_PROVIDER_CATALOG_LIMIT_REACHED");
  }

  private async fetchPage(page: number, fields: ListingFields = "version", signal?: AbortSignal): Promise<z.infer<typeof exploreResponseSchema>> {
    const limit = fields === "version" ? MAX_RESPONSE_BYTES : 2 * 1024 * 1024;
    const response = await this.fetchImpl(SOLANA_MOBILE_GRAPHQL_ENDPOINT, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        origin: "https://dapport.app",
        referer: "https://dapport.app/",
        "user-agent": "Dapport/1.0 (+https://dapport.app)"
      },
      body: JSON.stringify({ query: buildExploreQuery(page, fields) }),
      redirect: "error",
      ...(signal ? { cache: "no-store" as const } : {}),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) : AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    if (!response.ok && !(fields === "namedMedia" && response.status === 400)) {
      throw new OfficialProviderError("OFFICIAL_PROVIDER_HTTP_ERROR");
    }

    const contentLength = Number(response.headers.get("content-length") ?? 0);
    if (contentLength > limit) throw new OfficialProviderError("OFFICIAL_PROVIDER_RESPONSE_TOO_LARGE");
    const body = await response.text();
    if (new TextEncoder().encode(body).byteLength > limit) {
      throw new OfficialProviderError("OFFICIAL_PROVIDER_RESPONSE_TOO_LARGE");
    }

    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      throw new OfficialProviderError("OFFICIAL_PROVIDER_INVALID_JSON");
    }
    if (fields === "namedMedia" && displayNameErrors.safeParse(json).success) {
      throw new OfficialProviderError("DISPLAY_NAME_UNAVAILABLE");
    }
    if (!response.ok) throw new OfficialProviderError("OFFICIAL_PROVIDER_HTTP_ERROR");
    const parsed = exploreResponseSchema.safeParse(json);
    if (!parsed.success) throw new OfficialProviderError("OFFICIAL_PROVIDER_INVALID_RESPONSE");
    if (parsed.data.errors?.length) throw new OfficialProviderError("OFFICIAL_PROVIDER_GRAPHQL_ERROR");
    if (!parsed.data.data) throw new OfficialProviderError("OFFICIAL_PROVIDER_MISSING_DATA");
    return parsed.data;
  }

  private async fetchRating(androidPackage: string): Promise<z.infer<typeof ratingResponseSchema>> {
    const response = await this.fetchImpl(SOLANA_MOBILE_GRAPHQL_ENDPOINT, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        origin: "https://dapport.app",
        referer: "https://dapport.app/",
        "user-agent": "Dapport/1.0 (+https://dapport.app)"
      },
      body: JSON.stringify({ query: buildRatingQuery(androidPackage) }),
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    if (!response.ok) throw new OfficialProviderError("OFFICIAL_PROVIDER_HTTP_ERROR");

    const contentLength = Number(response.headers.get("content-length") ?? 0);
    if (contentLength > MAX_RESPONSE_BYTES) throw new OfficialProviderError("OFFICIAL_PROVIDER_RESPONSE_TOO_LARGE");
    const body = await response.text();
    if (new TextEncoder().encode(body).byteLength > MAX_RESPONSE_BYTES) {
      throw new OfficialProviderError("OFFICIAL_PROVIDER_RESPONSE_TOO_LARGE");
    }

    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      throw new OfficialProviderError("OFFICIAL_PROVIDER_INVALID_JSON");
    }
    const parsed = ratingResponseSchema.safeParse(json);
    if (!parsed.success) throw new OfficialProviderError("OFFICIAL_PROVIDER_INVALID_RESPONSE");
    if (parsed.data.errors?.length) throw new OfficialProviderError("OFFICIAL_PROVIDER_GRAPHQL_ERROR");
    if (!parsed.data.data) throw new OfficialProviderError("OFFICIAL_PROVIDER_MISSING_DATA");
    return parsed.data;
  }
}

type ListingFields = "version" | "media" | "namedMedia" | "seekerHub" | "seekerHubCore";

const displayNameErrors = z.object({
  errors: z.array(z.object({
    message: z.string().optional(),
    path: z.array(z.union([z.string(), z.number()])).optional()
  }).refine(error => error.path ? error.path.at(-1) === "displayName" : /\bdisplayName\b/.test(error.message ?? ""))).min(1)
});

function buildExploreQuery(page: number, fields: ListingFields): string {
  const context = `{locale: "${SEEKER_STORE_CONTEXT.locale}", platformSdk: ${SEEKER_STORE_CONTEXT.platformSdk}, pixelDensity: ${SEEKER_STORE_CONTEXT.pixelDensity}, model: "${SEEKER_STORE_CONTEXT.model}"}`;
  const after = page === 0 ? "" : `, after: "${page * PAGE_SIZE}"`;
  const media = fields === "media" || fields === "namedMedia" ? " media { purpose uri }" : "";
  const name = fields === "namedMedia" ? " displayName" : "";
  const technical = fields === "seekerHub" || fields === "seekerHubCore"
    ? "androidDetails { versionCode version certFingerprint } installFile { sha256 }"
    : "androidDetails { versionCode }";
  const presentation = fields === "seekerHub"
    ? " displayName description icon { uri } banner { uri } screenshots { uri }" : "";
  return `query DapportOfficialCatalogLookup {
    explore {
      units(systemContext: ${context}) {
        edges {
          node {
            __typename
            ... on DAppsByCategoryUnit {
              dApps(systemContext: ${context}, first: ${PAGE_SIZE}${after}) {
                pageInfo { hasNextPage }
                edges {
                  node {
                    androidPackage
                    lastRelease(systemContext: ${context}) {
                      ${technical}${media}${name}${presentation}
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }`;
}

function buildRatingQuery(androidPackage: string): string {
  const context = `{locale: "${SEEKER_STORE_CONTEXT.locale}", platformSdk: ${SEEKER_STORE_CONTEXT.platformSdk}, pixelDensity: ${SEEKER_STORE_CONTEXT.pixelDensity}, model: "${SEEKER_STORE_CONTEXT.model}"}`;
  return `query DapportOfficialRatingLookup {
    dAppByAndroidPackage(systemContext: ${context}, androidPackage: ${JSON.stringify(androidPackage)}) {
      androidPackage
      rating { rating reviewsByRating }
    }
  }`;
}

class OfficialProviderError extends Error {
  public constructor(public readonly code: string) {
    super(code);
  }
}

function unavailable(androidPackage: string, checkedAt: string, errorCode: string): OfficialStoreReleaseLookup {
  return { status: "unavailable", androidPackage, checkedAt, errorCode };
}

function ratingUnavailable(androidPackage: string, checkedAt: string, errorCode: string): OfficialStoreRatingLookup {
  return { status: "unavailable", androidPackage, checkedAt, errorCode };
}

function normalizeRatingBuckets(values: readonly number[]): readonly number[] {
  return Array.from({ length: 5 }, (_, index) => values[index] ?? 0);
}

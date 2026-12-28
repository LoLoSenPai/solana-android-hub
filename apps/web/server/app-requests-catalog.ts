import { unstable_cache } from "next/cache";
import { normalizeCatalogCategory, type CatalogCategory } from "@hub/domain";
import { z } from "zod";
import { projectHandle, storeIcon } from "@hub/api-client";
import { OfficialSolanaMobileApprovalProvider } from "./solana-mobile-approval-provider";

const tracker = "https://seekertracker.com/api/dappstore";
const official = new OfficialSolanaMobileApprovalProvider();
export const packageNameSchema = z.string().max(255).regex(/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/);
const label = z.string().trim().min(1).max(255).regex(/^[^\p{Cc}]+$/u);
const listing = z.object({
  androidPackage: packageNameSchema,
  status: z.literal("active"),
  removedAt: z.null(),
  rating: z.object({ reviewsByRating: z.array(z.int().nonnegative()).max(5) }).nullish().catch(null),
  lastRelease: z.object({
    displayName: label,
    icon: z.object({ uri: z.string() }).nullish().catch(null),
    androidDetails: z.object({ version: label, versionCode: z.int().positive() }).nullish().catch(null),
    publisherDetails: z.object({ name: label.catch(""), twitter: z.unknown().optional() }).nullish()
  })
}).transform(({ androidPackage, lastRelease, rating }) => ({
  packageName: androidPackage,
  reviews: rating?.reviewsByRating.reduce((sum, n) => sum + n, 0) ?? 0,
  name: lastRelease.displayName,
  publisher: lastRelease.publisherDetails?.name || null,
  xHandle: projectHandle(lastRelease.publisherDetails?.twitter),
  iconUrl: storeIcon(lastRelease.icon?.uri),
  versionName: lastRelease.androidDetails?.version,
  versionCode: lastRelease.androidDetails?.versionCode.toString()
}));
export type RequestCandidate = {
  packageName: string;
  name: string;
  publisher: string | null;
  xHandle?: string | undefined;
  category?: CatalogCategory;
  reviews?: number;
  iconUrl?: string | undefined;
  versionName?: string | undefined;
  versionCode?: string | undefined;
};

const feed = z.object({
  data: z.object({ explore: z.object({ units: z.object({
    edges: z.array(z.object({ node: z.object({
      category: z.object({ name: label }).nullish().catch(null),
      dApps: z.object({ edges: z.array(z.object({ node: z.unknown() })) }).nullish()
    }) }))
  }) }) })
});

export async function readLimitedJson(message: Request | Response, limit: number): Promise<unknown> {
  const reader = message.body?.getReader();
  if (!reader) throw new Error("Missing body");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let remaining = limit;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode()) as unknown;
      remaining -= value.byteLength;
      if (remaining < 0) throw new Error("Body too large");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }
}

async function fetchTracker(params: URLSearchParams, maxBytes: number, timeoutMs = 10_000) {
  const response = await fetch(`${tracker}?${params}`, {
    headers: { accept: "application/json" }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error("Tracker unavailable");
  return readLimitedJson(response, maxBytes);
}

// Discovery only. A tracker section never grants approval or distribution rights.
const sections = new Map<string, CatalogCategory>([
  ["AI Assistants", "ai-agents"], ["Creator & Media", "content-streaming"],
  ["Earn & DeFi", "defi"], ["Payments & Transfers", "defi"], ["Trading & Markets", "defi"],
  ["Portfolio & Tracking", "defi"], ["Privacy & Security", "privacy-security"],
  ["Productivity & Utility", "productivity"], ["Social & Messaging", "social-identity"],
  ["News & Learning", "content-streaming"], ["Health & Wellbeing", "lifestyle"],
  ["Travel & Local", "lifestyle"], ["Shopping & Commerce", "lifestyle"], ["Spiritual", "lifestyle"]
]);

export function parseCandidateFeed(input: unknown) {
  const result = feed.parse(input);
  const apps = new Map<string, RequestCandidate>();
  for (const { node } of result.data.explore.units.edges) {
    const section = node.category?.name ?? "";
    const category = sections.get(section) ?? normalizeCatalogCategory(section);
    for (const edge of node.dApps?.edges ?? []) {
      const app = listing.safeParse(edge.node);
      if (!app.success) continue;
      const previous = apps.get(app.data.packageName);
      // Editorial lists (e.g. Top Picks) often duplicate a real category.
      if (!previous || (previous.category === "other" && category !== "other")) {
        apps.set(app.data.packageName, { ...app.data, category });
      }
    }
  }
  if (!apps.size) throw new Error("Empty tracker catalogue");
  return [...apps.values()];
}

async function fetchSnapshot() {
  // Never send a visitor's search terms or category to an external provider.
  const feed = await fetchTracker(new URLSearchParams({ status: "active" }), 8 * 1024 * 1024, 20_000);
  return { apps: parseCandidateFeed(feed), fetchedAt: Date.now() };
}
const cachedCandidates = unstable_cache(
  fetchSnapshot,
  ["public-request-candidates-v4"],
  { revalidate: 600 }
);
const maxAge = 24 * 60 * 60_000;
let snapshot: { apps: RequestCandidate[]; fetchedAt: number } | undefined;
let refresh: Promise<RequestCandidate[]> | undefined;
let retryAt = 0;

export async function requestCandidates() {
  const now = Date.now();
  if (snapshot && now - snapshot.fetchedAt < 10 * 60_000) return snapshot.apps;
  if (now >= retryAt) {
    refresh ??= cachedCandidates().then(async (result) => {
      snapshot = Date.now() - result.fetchedAt < maxAge ? result : await fetchSnapshot();
      return snapshot.apps;
    }).finally(() => { refresh = undefined; });
    try {
      return await refresh;
    } catch {
      retryAt = Date.now() + 30_000;
    }
  }
  if (snapshot && now - snapshot.fetchedAt < maxAge) return snapshot.apps;
  throw new Error("Search unavailable");
}

export async function verifyRequestCandidate(packageName: string): Promise<RequestCandidate | null> {
  const check = await official.lookupLatestVisibleRelease(packageName);
  if (check.status === "unavailable") throw new Error("Store unavailable");
  if (check.status !== "visible" || check.androidPackage !== packageName) return null;
  const detail = await fetchTracker(new URLSearchParams({ package: packageName }), 128 * 1024);
  const app = z.object({ app: listing }).safeParse(detail);
  return app.success && app.data.app.packageName === packageName ? app.data.app : null;
}

import { unstable_cache } from "next/cache";
import { z } from "zod";
import { storeIcon } from "../app/catalog/store-icon";
import { OfficialSolanaMobileApprovalProvider } from "./solana-mobile-approval-provider";

const tracker = "https://seekertracker.com/api/dappstore";
const official = new OfficialSolanaMobileApprovalProvider();
export const packageNameSchema = z.string().max(255).regex(/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/);
const label = z.string().trim().min(1).max(255).regex(/^[^\p{Cc}]+$/u);
const listing = z.object({
  androidPackage: packageNameSchema,
  status: z.literal("active"),
  removedAt: z.null(),
  lastRelease: z.object({
    displayName: label,
    icon: z.object({ uri: z.string() }).nullish().catch(null),
    androidDetails: z.object({ version: label, versionCode: z.int().positive() }).nullish().catch(null),
    publisherDetails: z.object({ name: label.catch("") }).nullish()
  })
}).transform(({ androidPackage, lastRelease }) => ({
  packageName: androidPackage,
  name: lastRelease.displayName,
  publisher: lastRelease.publisherDetails?.name || null,
  iconUrl: storeIcon(lastRelease.icon?.uri),
  versionName: lastRelease.androidDetails?.version,
  versionCode: lastRelease.androidDetails?.versionCode.toString()
}));
export type RequestCandidate = {
  packageName: string;
  name: string;
  publisher: string | null;
  iconUrl?: string | undefined;
  versionName?: string | undefined;
  versionCode?: string | undefined;
};

const feed = z.object({
  data: z.object({ explore: z.object({ units: z.object({
    edges: z.array(z.object({ node: z.object({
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

async function fetchTracker(params: URLSearchParams, maxBytes: number) {
  const response = await fetch(`${tracker}?${params}`, {
    headers: { accept: "application/json" }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw new Error("Tracker unavailable");
  return readLimitedJson(response, maxBytes);
}

async function loadCandidates() {
  // The documented q parameter can return unrelated categories. Never forward a visitor's search text.
  const result = feed.parse(await fetchTracker(new URLSearchParams({ status: "active" }), 8 * 1024 * 1024));
  const apps = new Map<string, RequestCandidate>();
  for (const { node } of result.data.explore.units.edges) {
    for (const edge of node.dApps?.edges ?? []) {
      const app = listing.safeParse(edge.node);
      if (app.success) apps.set(app.data.packageName, app.data);
    }
  }
  if (!apps.size) throw new Error("Empty tracker catalogue");
  return [...apps.values()];
}

async function fetchSnapshot() {
  return { apps: await loadCandidates(), fetchedAt: Date.now() };
}
const cachedCandidates = unstable_cache(
  fetchSnapshot,
  ["public-request-candidates-v1"],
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

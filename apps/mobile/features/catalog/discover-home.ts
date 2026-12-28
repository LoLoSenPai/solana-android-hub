import type { CatalogAppDto } from "@hub/api-client";
import type { LocalInstallRecord } from "@/storage/database";
import { getLibraryRelease } from "./library-release";
import { requestSuggestions, type RequestItem } from "./requests";

const shelfSize = 6;

export function discoverHome(
  apps: readonly CatalogAppDto[],
  installed: ReadonlyMap<string, LocalInstallRecord>,
  following: readonly string[] | null
) {
  const saved = new Set(following);
  const seen = new Set<string>();
  const updates: CatalogAppDto[] = [];
  const requested: CatalogAppDto[] = [];
  const added: CatalogAppDto[] = [];
  const updated: CatalogAppDto[] = [];
  const legacy: CatalogAppDto[] = [];

  const releases = apps.map((app) => ({
    app,
    first: Date.parse(app.firstPublishedAt ?? ""),
    latest: Date.parse(app.releaseUpdatedAt ?? "")
  })).sort((a, b) => (b.latest || b.first || 0) - (a.latest || a.first || 0)
    || a.app.name.localeCompare(b.app.name));

  for (const { app, first, latest } of releases) {
    const pkg = app.latestRelease.packageName;
    if (seen.has(pkg)) continue;
    seen.add(pkg);
    const local = installed.get(pkg);
    if (local && getLibraryRelease(local, "ready", app).status === "update") {
      updates.push(app);
    } else if (!local && saved.has(pkg)) {
      requested.push(app);
    } else if (!Number.isFinite(first) || first > latest) {
      // Older API responses only date the current release.
      if (Number.isFinite(latest)) legacy.push(app);
    } else if (latest > first) {
      updated.push(app);
    } else {
      added.push(app);
    }
  }
  return {
    updates,
    requested,
    added: added.slice(0, shelfSize),
    updated: updated.slice(0, shelfSize),
    latest: !added.length && !updated.length ? legacy.slice(0, shelfSize) : []
  };
}

export function mostRequested(items: readonly RequestItem[], apps: readonly CatalogAppDto[]) {
  const ranked = requestSuggestions(items, apps.map((app) => app.latestRelease.packageName))
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count);
  return ranked.length >= 3 ? ranked.slice(0, 5) : [];
}

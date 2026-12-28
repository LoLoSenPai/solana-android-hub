import type { CatalogAppDto, CatalogCategory, GameGenre } from "@hub/api-client";
import { categoryLabel, genreLabel } from "../components/catalog-config";

export type CatalogSortMode = "recent" | "name";

type SearchableApp = Pick<CatalogAppDto, "name" | "shortDescription" | "description" | "publisher" | "category" | "genres" | "releaseUpdatedAt" | "slug">
  & { packageName?: string };

function normalize(value: string) {
  return value.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

type CatalogFilters = {
  category: "all" | CatalogCategory;
  genre: "all" | GameGenre;
  sort: CatalogSortMode;
  query: string;
};

export function catalogResults<T extends SearchableApp>(apps: readonly T[], input: CatalogFilters) {
  const filtered = filterCatalogApps(apps, input);
  const outside = !filtered.length && input.query.trim() && (input.category !== "all" || input.genre !== "all")
    ? filterCatalogApps(apps, { ...input, category: "all", genre: "all" })
    : [];
  return { filtered, outside };
}

export function filterCatalogApps<T extends SearchableApp>(apps: readonly T[], input: CatalogFilters): readonly T[] {
  const normalizedQuery = normalize(input.query.trim());
  return apps
    .filter((app) => input.category === "all" || app.category === input.category)
    .filter((app) => input.genre === "all" || app.genres.includes(input.genre))
    .filter((app) => !normalizedQuery || [app.name, app.packageName, app.shortDescription, app.description,
      app.publisher?.displayName, app.publisher?.slug, categoryLabel(app.category), ...app.genres.map(genreLabel)]
      .filter((value): value is string => Boolean(value))
      .some((value) => normalize(value).includes(normalizedQuery)))
    .toSorted((left, right) =>
      (input.sort === "recent" ? compareRecent(left, right) : 0)
      || left.name.localeCompare(right.name, "en") || left.slug.localeCompare(right.slug, "en"));
}

function compareRecent(left: SearchableApp, right: SearchableApp): number {
  const leftTime = Date.parse(left.releaseUpdatedAt ?? "") || 0;
  const rightTime = Date.parse(right.releaseUpdatedAt ?? "") || 0;
  return rightTime - leftTime;
}

// Only offer shortcuts that narrow the current catalogue to a non-empty selection.
export function discoveryThemes(apps: readonly Pick<SearchableApp, "category" | "genres">[]) {
  const themes = [
    { label: "Puzzle games", category: "games", genre: "puzzle" },
    { label: "Manage your wallet", category: "wallets", genre: "" },
    { label: "Privacy tools", category: "privacy-security", genre: "" },
    { label: "Arcade games", category: "games", genre: "arcade" },
    { label: "Watch and listen", category: "content-streaming", genre: "" },
    { label: "Strategy games", category: "games", genre: "strategy" },
    { label: "Explore DeFi", category: "defi", genre: "" }
  ] as const;
  return themes.map(theme => ({
    ...theme,
    count: apps.filter(app => app.category === theme.category && (!theme.genre || app.genres.includes(theme.genre))).length
  })).filter(theme => theme.count > 0 && theme.count < apps.length).slice(0, 3);
}

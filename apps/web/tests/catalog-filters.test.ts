import type { CatalogAppDto } from "@hub/api-client";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CatalogCard } from "../app/catalog/CatalogCard";
import { CatalogClient } from "../app/catalog/CatalogClient";
import { CATALOG_CATEGORIES } from "@hub/api-client";
import { describe, expect, it, vi } from "vitest";
import { catalogResults, discoveryThemes, filterCatalogApps } from "../app/catalog/catalog-filters";
import { catalogUrl } from "../app/catalog/catalog-links";
import { toCatalogListing } from "../app/catalog/catalog-listings";
import { CATEGORIES } from "../app/components/catalog-config";

const puzzle = app("puzzle", "games", ["puzzle"], "2026-08-09T00:00:00.000Z");
const strategy = app("strategy", "games", ["strategy"], "2026-08-08T00:00:00.000Z");
const wallet = app("wallet", "wallets", [], "2026-08-07T00:00:00.000Z");
const params = new URLSearchParams();
vi.mock("next/navigation", () => ({ useSearchParams: () => params }));

describe("web catalogue filters", () => {
  it("links to an out-of-scope app without rendering it as a wallet and still offers requests after widening", () => {
    const apps = [toCatalogListing(app("PrivacySafe", "privacy-security", [], ""))];
    const render = () => renderToStaticMarkup(createElement(CatalogClient, { apps, intro: null }));
    params.set("category", "wallets");
    params.set("query", "PrivacySafe");
    const limited = render();
    expect(limited).toContain("Available outside your filters");
    expect(limited).toContain('href="/apps/PrivacySafe"');
    expect(limited).toContain("Search all categories");
    expect(limited).not.toContain('id="app-grid"');
    params.delete("category");
    const widened = render();
    expect(widened).toContain('id="app-grid"');
    expect(widened).toContain("Looking for apps to request");
    expect(widened).not.toContain("Available outside your filters");
    params.delete("query");
  });

  it("distinguishes an available app outside the filter and widens without losing the query or layout", () => {
    const privacy = app("PrivacySafe", "privacy-security", [], "");
    const options = { category: "wallets", genre: "all", query: "privacysafe", sort: "recent" } as const;
    expect(catalogResults([privacy, wallet], options)).toEqual({ filtered: [], outside: [privacy] });
    expect(catalogResults([privacy, wallet], { ...options, query: "panda" })).toEqual({ filtered: [], outside: [] });
    const widened = catalogUrl("https://dapport.test/?query=privacysafe&category=wallets&view=list#apps", { category: "", genre: "" });
    expect(widened.search).toBe("?query=privacysafe&view=list");
    expect(catalogResults([privacy, wallet], { ...options, category: "all" })).toEqual({ filtered: [privacy], outside: [] });
  });

  it("finds an installable app by its package before offering requests", () => {
    const app = toCatalogListing(puzzle);
    expect(filterCatalogApps([app], { query: "com.example.Puzzle", genre: "all", category: "all", sort: "recent" })).toEqual([app]);
  });

  it("combines a shareable category and game genre", () => {
    expect(filterCatalogApps([wallet, strategy, puzzle], {
      category: "games",
      genre: "puzzle",
      sort: "recent",
      query: ""
    }).map((item) => item.slug)).toEqual(["puzzle"]);
  });

  it("keeps simple categories free of game genres", () => {
    expect(filterCatalogApps([wallet, strategy, puzzle], {
      category: "wallets",
      genre: "all",
      sort: "recent",
      query: ""
    }).map((item) => item.slug)).toEqual(["wallet"]);
  });

  it("exposes each supported category including Other apps", () => {
    expect(CATEGORIES.map(({ id }) => id).sort()).toEqual(["all", ...CATALOG_CATEGORIES].sort());
    const other = app("other", "other", [], "");
    expect(filterCatalogApps([puzzle, other], { category: "other", genre: "all", sort: "name", query: "" })).toEqual([other]);
  });

  it("can find apps by publisher name, category label, or genre", () => {
    const entry = { ...puzzle, publisher: { id: puzzle.id, slug: "studio", displayName: "Pixel Café" } };
    for (const query of ["pixel cafe", "games", "puzzle"]) {
      expect(filterCatalogApps([entry, wallet], { category: "all", genre: "all", sort: "name", query })).toEqual([entry]);
    }
  });

  it("offers only populated themes that narrow the catalogue and match the actual filters", () => {
    expect(discoveryThemes([puzzle])).toEqual([]);
    const apps = [puzzle, wallet, strategy];
    const themes = discoveryThemes(apps);
    expect(themes.map(theme => theme.label)).toEqual(["Puzzle games", "Manage your wallet", "Strategy games"]);
    for (const theme of themes) {
      expect(filterCatalogApps(apps, { ...theme, genre: theme.genre || "all", query: "", sort: "recent" })).toHaveLength(theme.count);
    }
  });

  it("links requests to the release package and only previews a distinct still from the listing", () => {
    const screenshots = ["https://example.com/trailer.mp4", "https://example.com/hero.jpg", "https://example.com/play.jpg"];
    expect(toCatalogListing({ ...puzzle, screenshots })).toMatchObject({
      packageName: "com.example.puzzle", coverUrl: screenshots[1], previewUrl: screenshots[2]
    });
    expect(toCatalogListing(puzzle).previewUrl).toBeNull();
  });

  it("keeps the artwork and status of the selected confirmed release", () => {
    const approved = {
      ...puzzle,
      bannerUrl: "https://example.com/approved.jpg",
      latestRelease: {
        ...puzzle.latestRelease,
        id: "20000000-0000-4000-8000-000000000002",
        trust: { ...puzzle.latestRelease.trust, solanaMobileApproval: "verified_approved" as const }
      }
    };
    expect(toCatalogListing(puzzle)).toMatchObject({ coverUrl: null, checked: false });
    expect(toCatalogListing(approved)).toMatchObject({ coverUrl: approved.bannerUrl, checked: true });
    const render = (source: CatalogAppDto) => renderToStaticMarkup(createElement(CatalogCard, { app: toCatalogListing(source), index: 0 }));
    expect(render(approved)).not.toContain("APK checked by Dapport");
    expect(render(puzzle)).toContain("Checks incomplete");
  });
});

function app(id: string, category: CatalogAppDto["category"], genres: CatalogAppDto["genres"], releaseUpdatedAt: string): CatalogAppDto {
  return {
    id: "10000000-0000-4000-8000-00000000000" + ({ puzzle: "1", strategy: "2", wallet: "3" }[id] ?? "4"),
    slug: id,
    appMint: `${id}-mint`,
    name: id,
    shortDescription: `${id} app`,
    description: null,
    iconUrl: null,
    screenshots: [],
    bannerUrl: null,
    featureGraphicUrl: null,
    category,
    genres,
    publisherLinks: { website: null, x: null, discord: null, telegram: null },
    solanaMobileRating: null,
    solanaMobileStore: null,
    releaseUpdatedAt,
    latestRelease: {
      id: "20000000-0000-4000-8000-000000000001",
      releaseMint: `${id}-release`,
      packageName: `com.example.${id}`,
      versionName: "1.0.0",
      versionCode: "1",
      apkUrl: "https://example.com/app.apk",
      apkSize: 1024,
      apkSha256: "a".repeat(64),
      certificateSha256: "b".repeat(64),
      minSdk: 26,
      targetSdk: 36,
      permissions: [],
      previewOnly: false,
      trust: { publisherControl: "verified", distributionConsent: "active", releaseAuthenticity: "server_binary_valid", solanaMobileApproval: "unknown" }
    }
  };
}

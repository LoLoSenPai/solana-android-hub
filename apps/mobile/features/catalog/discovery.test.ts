import type { CatalogAppDto } from "@hub/api-client";
import { describe, expect, it } from "vitest";
import { CATEGORY_DEFINITIONS, discoverApps, filterAndSortApps, localStatusForApp } from "./discovery";
import type { LocalInstallRecord } from "@/storage/database";
import { getLibraryRelease } from "./library-release";
import { isPublicRelease } from "./public-release";

const installed: LocalInstallRecord = {
  packageName: "com.example.game",
  appId: "game",
  slug: "game",
  appName: "Orbit Game",
  releaseId: "release-v1",
  versionCode: "1",
  versionName: "1.0.0",
  certificateSha256: "b".repeat(64),
  permissions: [],
  installedAt: 1
};

const game = app({
  id: "game",
  name: "Orbit Game",
  category: "games",
  packageName: "com.example.game",
  versionCode: "2",
  updatedAt: "2026-08-08T00:00:00.000Z",
  authenticity: "server_binary_valid",
  approval: "verified_approved"
});

const wallet = app({
  id: "wallet",
  name: "Key Keeper",
  category: "wallets",
  packageName: "com.example.wallet",
  versionCode: "9",
  updatedAt: "2026-08-01T00:00:00.000Z",
  authenticity: "development_preview",
  approval: "unknown"
});

describe("mobile catalogue discovery", () => {
  const search = {
    apps: [game, wallet],
    category: "wallets", query: " Orbit ", availability: "all", trust: "all", sort: "recent",
    installedByPackage: new Map<string, LocalInstallRecord>()
  } as const;

  it("keeps off-category hits separate and broadens without losing the query", () => {
    expect(discoverApps(search)).toEqual({ results: [], otherCategories: [game], canBroaden: true, canRequest: true });
    expect(discoverApps({ ...search, category: "all" })).toEqual({
      results: [game], otherCategories: [], canBroaden: false, canRequest: true
    });
    expect(discoverApps({ ...search, query: "   ", apps: [game] })).toEqual({
      results: [], otherCategories: [], canBroaden: false, canRequest: true
    });
  });

  it("finds Android packages and publishers while still offering suggestions alongside matches", () => {
    expect(discoverApps({ ...search, query: "COM.EXAMPLE.WALLET" }).results).toEqual([wallet]);
    const published = { ...wallet, publisher: { id: "studio", slug: "studio", displayName: "Seeker Studio" } };
    expect(discoverApps({ ...search, apps: [published, game], query: "seeker" })).toEqual({
      results: [published], otherCategories: [], canBroaden: false, canRequest: true
    });
  });

  it("keeps request candidates out of genre, trust and installation filters", () => {
    expect(discoverApps({ ...search, category: "games", genre: "rpg", query: "Keeper" })).toEqual({
      results: [], otherCategories: [], canBroaden: false, canRequest: false
    });
    expect(discoverApps({ ...search, availability: "installed" })).toMatchObject({ otherCategories: [], canRequest: false });
    expect(discoverApps({ ...search, trust: "server-checked", category: "games", query: "keeper" }))
      .toMatchObject({ otherCategories: [], canRequest: false });
  });

  it("derives update status only within the installed package", () => {
    expect(localStatusForApp(game, new Map([[installed.packageName, installed]]))).toBe("update");
    expect(localStatusForApp(wallet, new Map([[installed.packageName, installed]]))).toBe("available");
  });

  it("combines category, search, install status, and trust filters", () => {
    const results = filterAndSortApps({
      apps: [wallet, game],
      category: "games",
      query: "orbit",
      availability: "updates",
      trust: "server-checked",
      sort: "recent",
      installedByPackage: new Map([[installed.packageName, installed]])
    });

    expect(results.map((candidate) => candidate.id)).toEqual(["game"]);
  });

  it("sorts by actual release date and never compares version codes across apps", () => {
    const results = filterAndSortApps({
      apps: [wallet, game],
      category: "all",
      query: "",
      availability: "all",
      trust: "all",
      sort: "recent",
      installedByPackage: new Map()
    });

    expect(results.map((candidate) => candidate.id)).toEqual(["game", "wallet"]);
  });

  it("supports consumer-facing newest, oldest, A–Z, and Z–A sorting", () => {
    const base = {
      apps: [wallet, game],
      category: "all" as const,
      query: "",
      availability: "all" as const,
      trust: "all" as const,
      installedByPackage: new Map<string, LocalInstallRecord>()
    };

    expect(filterAndSortApps({ ...base, sort: "recent" }).map((candidate) => candidate.id)).toEqual(["game", "wallet"]);
    expect(filterAndSortApps({ ...base, sort: "oldest" }).map((candidate) => candidate.id)).toEqual(["wallet", "game"]);
    expect(filterAndSortApps({ ...base, sort: "name-asc" }).map((candidate) => candidate.id)).toEqual(["wallet", "game"]);
    expect(filterAndSortApps({ ...base, sort: "name-desc" }).map((candidate) => candidate.id)).toEqual(["game", "wallet"]);
  });

  it("filters Games by genre without affecting simple categories", () => {
    const games = filterAndSortApps({
      apps: [wallet, game],
      category: "games",
      genre: "puzzle",
      query: "",
      availability: "all",
      trust: "all",
      sort: "recent",
      installedByPackage: new Map()
    });
    const wallets = filterAndSortApps({
      apps: [wallet, game],
      category: "wallets",
      genre: "all",
      query: "",
      availability: "all",
      trust: "all",
      sort: "recent",
      installedByPackage: new Map()
    });

    expect(games.map((candidate) => candidate.id)).toEqual(["game"]);
    expect(wallets.map((candidate) => candidate.id)).toEqual(["wallet"]);
  });

  it("does not expose a vague More category in discovery", () => {
    expect(CATEGORY_DEFINITIONS.some((category) => category.id === "other")).toBe(false);
  });

  it("uses the same label for Content & streaming as the website", () => {
    expect(CATEGORY_DEFINITIONS.find((category) => category.id === "content-streaming")?.label).toBe("Content & streaming");
  });
});

describe("public releases and the library", () => {
  it("requires both checks and excludes previews even when the status is approved", () => {
    const release = game.latestRelease;
    expect(isPublicRelease(release)).toBe(true);
    expect(isPublicRelease({ ...release, previewOnly: true })).toBe(false);
    expect(isPublicRelease({ ...release, trust: { ...release.trust, releaseAuthenticity: "development_preview" } })).toBe(false);
    expect(isPublicRelease({ ...release, trust: { ...release.trust, solanaMobileApproval: "unknown" } })).toBe(false);
  });

  it("distinguishes a missing release from an unsuccessful update check", () => {
    expect(getLibraryRelease(installed, "unavailable", game)).toEqual({ status: "unavailable" });
    expect(getLibraryRelease(installed, "ready")).toEqual({ status: "no-release" });
    expect(getLibraryRelease(installed, "ready", game)).toEqual({ status: "update", release: game.latestRelease });
  });

  it("handles a newer release on Seeker while the library still offers an older checked release", () => {
    const listing = {
      ...game,
      solanaMobileStore: {
        status: "visible", versionCode: "3", checkedAt: "2026-08-08T00:00:00.000Z",
        sourceReference: "https://dappstore.solanamobile.com/graphql#explore"
      }
    } satisfies CatalogAppDto;
    expect(getLibraryRelease(installed, "ready", listing)).toEqual({ status: "update", release: game.latestRelease });
    expect(getLibraryRelease({ ...installed, versionCode: "2" }, "ready", listing)).toEqual({ status: "newer-on-seeker" });
    expect(getLibraryRelease({ ...installed, versionCode: "3" }, "ready", listing)).toEqual({ status: "newer-installed" });
  });

  it("distinguishes a different app or signer from an available update", () => {
    expect(getLibraryRelease({ ...installed, packageName: "com.example.other" }, "ready", game)).toEqual({ status: "different-edition" });
    expect(getLibraryRelease({ ...installed, certificateSha256: "a".repeat(64) }, "ready", game)).toEqual({ status: "different-edition" });
  });
});

function app(input: {
  id: string;
  name: string;
  category: CatalogAppDto["category"];
  packageName: string;
  versionCode: string;
  updatedAt: string;
  authenticity: CatalogAppDto["latestRelease"]["trust"]["releaseAuthenticity"];
  approval: CatalogAppDto["latestRelease"]["trust"]["solanaMobileApproval"];
}): CatalogAppDto {
  const preview = input.authenticity === "development_preview";
  return {
    id: input.id,
    slug: input.id,
    appMint: `${input.id}-mint`,
    name: input.name,
    shortDescription: `${input.name} description`,
    description: null,
    iconUrl: null,
    screenshots: [],
    bannerUrl: null,
    featureGraphicUrl: null,
    category: input.category,
    genres: input.category === "games" ? ["puzzle"] : [],
    publisherLinks: { website: null, x: null, discord: null, telegram: null },
    solanaMobileRating: null,
    solanaMobileStore: null,
    releaseUpdatedAt: input.updatedAt,
    latestRelease: {
      id: `${input.id}-release`,
      releaseMint: `${input.id}-release-mint`,
      packageName: input.packageName,
      versionName: input.versionCode,
      versionCode: input.versionCode,
      apkUrl: "https://example.com/app.apk",
      apkSize: 1024,
      apkSha256: "a".repeat(64),
      certificateSha256: "b".repeat(64),
      minSdk: 26,
      targetSdk: 36,
      permissions: [],
      previewOnly: preview,
      trust: {
        publisherControl: "verified",
        distributionConsent: "active",
        releaseAuthenticity: input.authenticity,
        solanaMobileApproval: input.approval
      }
    }
  };
}

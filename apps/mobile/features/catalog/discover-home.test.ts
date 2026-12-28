import type { CatalogAppDto } from "@hub/api-client";
import { describe, expect, it } from "vitest";
import type { LocalInstallRecord } from "@/storage/database";
import { discoverHome, mostRequested } from "./discover-home";

const first = "2026-03-01T10:00:00Z";
const second = "2026-03-02T10:00:00Z";
const third = "2026-03-03T10:00:00Z";

function listing(name: string, firstPublishedAt: string | null = first, releaseUpdatedAt = first): CatalogAppDto {
  return {
    id: name, name, slug: name, appMint: name, shortDescription: null, description: null, iconUrl: null,
    screenshots: [], bannerUrl: null, featureGraphicUrl: null, category: "games", genres: [],
    publisherLinks: { website: null, x: null, discord: null, telegram: null },
    solanaMobileRating: null, solanaMobileStore: null, firstPublishedAt, releaseUpdatedAt,
    latestRelease: {
      id: name, releaseMint: name, packageName: "com.example." + name, versionName: "2.0", versionCode: "2",
      apkUrl: "https://example.com/app.apk", apkSize: 1024, apkSha256: "a".repeat(64), certificateSha256: "b".repeat(64),
      minSdk: 26, targetSdk: 36, permissions: [], previewOnly: false,
      trust: {
        publisherControl: "verified", distributionConsent: "active",
        releaseAuthenticity: "server_binary_valid", solanaMobileApproval: "verified_approved"
      }
    }
  };
}

function local(app: CatalogAppDto, change: Partial<LocalInstallRecord> = {}) {
  const record: LocalInstallRecord = {
    appId: app.id, appName: app.name, slug: app.slug, releaseId: "old", packageName: app.latestRelease.packageName,
    versionName: "1.0", versionCode: "1", certificateSha256: app.latestRelease.certificateSha256,
    permissions: [], installedAt: 1, ...change
  };
  return new Map([[record.packageName, record]]);
}

describe("Discover home", () => {
  it("prioritises valid updates and fulfilled local requests, once per package", () => {
    const update = listing("installed", first, second);
    const requested = listing("requested", second, third);
    const duplicate = { ...requested, id: "another-id", releaseUpdatedAt: second };
    const apps = [duplicate, requested, update];
    expect(discoverHome(apps, local(update), apps.map((app) => app.latestRelease.packageName))).toEqual({
      updates: [update], requested: [requested], added: [], updated: [], latest: []
    });
  });

  it("does not advertise a new install or an incompatible update to an existing user", () => {
    const app = listing("installed", first, second);
    for (const change of [{ appId: "other" }, { versionCode: "2" }, { versionCode: "3" }, { certificateSha256: "c".repeat(64) }]) {
      const home = discoverHome([app], local(app, change), [app.latestRelease.packageName]);
      expect(home).toMatchObject({ updates: [], requested: [], updated: [app] });
    }
  });

  it("separates first releases from updates, newest first in each shelf", () => {
    const a = listing("a");
    const b = listing("b", second, second);
    const c = listing("c", first, second);
    const d = listing("d", first, third);
    expect(discoverHome([a, b, c, d], new Map(), null)).toEqual({
      updates: [], requested: [], added: [b, a], updated: [d, c], latest: []
    });
  });

  it("only falls back to neutral latest releases for incomplete publication history", () => {
    const missing = listing("missing", null, second);
    const legacy = { ...listing("legacy", null, third), firstPublishedAt: undefined };
    const undated = { ...listing("no-date", null), releaseUpdatedAt: null };
    expect(discoverHome([missing, legacy, undated], new Map(), [])).toMatchObject({
      added: [], updated: [], latest: [legacy, missing]
    });
    expect(discoverHome([missing, listing("new")], new Map(), []).latest).toEqual([]);
    expect(discoverHome([], new Map(), [])).toEqual({ updates: [], requested: [], added: [], updated: [], latest: [] });
  });

  it("hides sparse rankings and excludes zero votes, duplicates and available packages", () => {
    const request = (name: string, count: number) => ({ name, count, publisher: null, packageName: "com.example." + name });
    const a = request("a", 1);
    const b = request("b", 9);
    const c = request("c", 2);
    const rows = [a, b, a, request("available", 12), request("zero", 0)];
    expect(mostRequested(rows, [listing("available")])).toEqual([]);
    expect(mostRequested([...rows, c], [listing("available")])).toEqual([b, c, a]);
  });
});

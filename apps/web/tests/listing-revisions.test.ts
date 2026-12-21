import { describe, expect, it } from "vitest";
import type { NormalizedReleaseMetadata } from "@hub/validation";
import { confirmedListing, groupReleases } from "../server/listing-revisions";

const uri = (key: string) => `https://r2.solanaappstore.com/a/${key.repeat(64)}.png`;
const initial: NormalizedReleaseMetadata = {
  schemaVersion: "0.4.0", name: "Example", packageName: "app.example", description: "", shortDescription: "",
  apkUri: "https://example.com/app.apk", apkSha256: "a".repeat(64), certificateSha256: "b".repeat(64),
  versionName: "1.0", versionCode: 1n, apkSize: 119, iconUri: uri("a"), screenshots: [uri("b")],
  permissions: [], minSdk: 26, locales: []
};
const original = { mint: "z", normalized: initial };
const edited = { mint: "a", normalized: { ...initial, screenshots: [uri("c")] } };
const media = [{ purpose: "icon", uri: uri("a") }, { purpose: "screenshot", uri: uri("c").replace("r2.", "") }];

describe("Solana listing-only updates", () => {
  it("anchors the binary to the published NFT regardless of discovery order and matches the live artwork", () => {
    expect(groupReleases([edited, original], ["z", "a"])).toEqual([[original, edited]]);
    expect(confirmedListing([edited, original], media)).toBe(edited);
    expect(confirmedListing([edited, original], [])).toBeUndefined();
  });
  it("keeps the previous mint for identical storefronts but rejects ambiguous copy or screenshot order", () => {
    const duplicate = { ...edited, mint: "third" };
    const [group] = groupReleases([edited, duplicate], [duplicate.mint]);
    expect(confirmedListing(group!, media)).toBe(duplicate);
    for (const change of [{ description: "New text" }, { shortDescription: "New summary" }]) {
      expect(confirmedListing([edited, { ...duplicate, normalized: { ...edited.normalized, ...change } }], media)).toBeUndefined();
    }
    const shots = [uri("c"), uri("d")];
    expect(confirmedListing([
      { ...edited, normalized: { ...edited.normalized, screenshots: shots } },
      { ...duplicate, normalized: { ...edited.normalized, screenshots: shots.toReversed() } }
    ], [...media, { purpose: "screenshot", uri: uri("d") }])).toBeUndefined();
  });
  it("never groups a mismatched installation manifest or a URL on a different host", () => {
    for (const change of [{ apkSha256: "d".repeat(64) }, { certificateSha256: "e".repeat(64) },
      { minSdk: 29 }, { apkSize: 15 }, { packageName: "app.other" }, { permissions: ["android.permission.CAMERA"] }]) {
      expect(groupReleases([original, { ...edited, normalized: { ...initial, ...change } }], [])).toHaveLength(2);
    }
    expect(confirmedListing([edited], media.map((entry) => ({ ...entry, uri: entry.uri.replace("solanaappstore.com", "example.com") })))).toBeUndefined();
  });
});

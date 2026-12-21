import { describe, expect, it } from "vitest";
import { solanaMobileStatus } from "../app/components/solana-mobile-status";

const release = {
  versionCode: "9", previewOnly: false,
  trust: { solanaMobileApproval: "verified_approved", releaseAuthenticity: "server_binary_valid" }
} as const;
const visible = { status: "visible", versionCode: "10" } as const;

describe("Solana Mobile status", () => {
  it("keeps the previous confirmation when the store lists a different version", () => {
    const status = solanaMobileStatus({ solanaMobileStore: visible, latestRelease: release });
    expect(status.label).toBe("APK checked by Dapport");
    expect(status.releaseDescription).toContain("confirmed this version");
    expect(status.releaseDescription).toContain("now lists a different version");
  });

  it("distinguishes an absent listing from rejection and an unavailable store check", () => {
    const status = solanaMobileStatus({ solanaMobileStore: { status: "not_visible", versionCode: null }, latestRelease: release });
    expect(status.visibilityDescription).toContain("does not mean it was rejected");
    expect(solanaMobileStatus({ latestRelease: release }).visibilityDescription).toContain("could not be verified");
  });

  it("reserves the checked badge for confirmed releases that passed binary validation", () => {
    for (const candidate of [
      { ...release, previewOnly: true },
      { ...release, trust: { ...release.trust, solanaMobileApproval: "unknown" } },
      { ...release, trust: { ...release.trust, releaseAuthenticity: "development_preview" } }
    ] as const) {
      expect(solanaMobileStatus({ solanaMobileStore: visible, latestRelease: candidate }).checked).toBe(false);
    }
  });
});

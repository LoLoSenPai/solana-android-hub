import { describe, expect, it } from "vitest";
import { releaseStatus, releaseSummary, versionLabel, type PublisherDistribution, type PublisherRelease } from "../app/publisher/publisher-releases";

const automatic: PublisherDistribution = {
  claimStatus: "verified", consented: true, consentStatus: "active", distributionEnabled: true, releasePolicy: "automatic"
};
const manual: PublisherDistribution = { ...automatic, releasePolicy: "manual" };
const latest: PublisherRelease = {
  id: "latest", version_code: "12", version_name: "1.2", created_at: "2026-10-10",
  validation_status: "metadata_valid", publication_status: "unpublished",
  quarantine_code: null, is_store_confirmed: true, is_live: false
};
const live: PublisherRelease = {
  ...latest, id: "live", version_code: "11", validation_status: "server_binary_valid", publication_status: "published", is_live: true
};

describe("publisher release status", () => {
  it("shows a newer blocked build separately even when it shares the live version name", () => {
    const blocked: PublisherRelease = { ...latest, validation_status: "quarantined", quarantine_code: "APK_HASH_MISMATCH" };
    const summary = releaseSummary(automatic, [blocked, live]);
    expect(summary.latest).toBe(blocked);
    expect(summary.live).toBe(live);
    expect(summary.status).toEqual({ label: "Blocked", tone: "warning", detail: "file hash does not match" });
    expect(versionLabel(blocked)).not.toEqual(versionLabel(live));
  });

  it("distinguishes official store confirmation from Dapport validation and manual publication", () => {
    const unconfirmed: PublisherRelease = { ...latest, is_store_confirmed: false, validation_status: "server_binary_valid" };
    for (const app of [automatic, manual]) {
      const { status } = releaseSummary(app, [unconfirmed, live]);
      expect(status.label).toBe("Awaiting Solana Mobile");
      expect(status.action).toBeUndefined();
    }
    expect(releaseStatus(automatic, latest).label).toBe("Awaiting Dapport checks");
    expect(releaseStatus(automatic, { ...latest, validation_status: "validating_binary", validation_run_status: "queued" }).label).toBe("Queued for APK checks");
    expect(releaseStatus(automatic, { ...latest, validation_failure_codes: ["APK_DOWNLOAD_HTTP"] }).tone).toBe("warning");
    expect(releaseStatus(manual, latest).action).toBe("Run Dapport checks");
    const checked: PublisherRelease = { ...latest, validation_status: "server_binary_valid" };
    expect(releaseStatus(manual, checked).action).toBe("Publish release");
    expect(releaseStatus(automatic, checked).action).toBeUndefined();
  });

  it("does not mistake a stored publication flag for current distribution", () => {
    expect(releaseSummary(automatic, [live]).status.label).toBe("Published");
    const stale = releaseSummary(automatic, [{ ...live, is_live: false }]);
    expect(stale.live).toBeUndefined();
    expect(stale.status.label).not.toBe("Published");
    const revoked = releaseSummary({ ...automatic, consentStatus: "revoked" }, [live]);
    expect(revoked.live).toBeUndefined();
    expect(revoked.status.label).toBe("Removed");
    expect(releaseStatus({ ...manual, distributionEnabled: false }, latest).action).toBeUndefined();
  });
});

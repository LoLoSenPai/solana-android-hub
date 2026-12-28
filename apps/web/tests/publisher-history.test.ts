import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PublicationHistory } from "../app/publisher/PublicationHistory";
import type { PublisherRelease, PublisherReleaseReport } from "../app/publisher/publisher-releases";

type Props = ComponentProps<typeof PublicationHistory>;
const app: Props["app"] = {
  id: "app", claimStatus: "verified", consented: true, distributionEnabled: true, releasePolicy: "automatic"
};
const release: PublisherRelease = {
  id: "new", version_code: "13", version_name: "1.3", created_at: "2026-10-10T12:05:00Z",
  metadata_checked_at: "2026-10-10T12:06:00Z", publication_status: "unpublished",
  validation_status: "server_binary_valid", validation_run_status: "succeeded", validation_completed_at: "2026-10-10T12:08:00Z",
  quarantine_code: null, is_store_confirmed: false, is_live: false
};
const live: PublisherRelease = {
  ...release, version_code: "12", id: "live", publication_status: "published", is_live: true, is_store_confirmed: true,
  store_confirmed_at: "2026-10-10T12:09:00Z", published_at: "2026-10-10T12:10:00Z"
};
const sync: NonNullable<PublisherReleaseReport["sync"]> = {
  status: "succeeded", last_success_at: "2026-10-10T12:11:00Z", completed_at: "2026-10-10T12:11:00Z",
  store_status: "verified", store_version: "12"
};
const render = (report: PublisherReleaseReport, overrides: Partial<Props> = {}) =>
  renderToStaticMarkup(createElement(PublicationHistory, {
    app, report, discovering: false, busy: false, onPublish() {}, onRefresh() {}, ...overrides
  }));

describe("private publication history", () => {
  it("explains the latest build separately from the retained live build", () => {
    const markup = render({ releases: [release, { ...live, is_store_confirmed: false }], sync });
    expect(markup).toContain("Live · Version 1.3 (build 12)");
    expect(markup).toContain("The dApp Store listed build 12");
    expect(markup).toContain("Refresh releases once this build is visible");
    expect(markup.match(/First published on Dapport/g)).toHaveLength(1);
    expect(markup.match(/<details[^>]* open=""/g)).toHaveLength(1);
    expect(markup).not.toContain("Publish release");
  });

  it.each([["12:07", true], ["12:09", false]] as const)("orders actual store and APK checks (%s)", (time, storeFirst) => {
    const markup = render({ releases: [{ ...live, store_confirmed_at: `2026-10-10T${time}:00Z` }], sync });
    expect(markup.indexOf("First confirmed") < markup.indexOf("APK checks passed")).toBe(storeFirst);
    expect(markup).toContain("12:10 UTC");
    expect(markup).toContain("12:11 UTC");
  });

  it("distinguishes an outage from absence, keeping the previous successful sync", () => {
    const markup = render({ releases: [release], sync: {
      ...sync, status: "partial", completed_at: "2026-10-10T12:20:00Z", store_version: null, store_status: "unavailable"
    } });
    expect(markup).toContain("Last sync incomplete");
    expect(markup).toContain("12:20 UTC");
    expect(markup).toContain("12:11 UTC");
    expect(markup).toContain("Store check unavailable");
    expect(markup).not.toContain("Awaiting Solana Mobile");
    expect(render({ releases: [release], sync: { ...sync, store_status: "not_visible", store_version: null } }))
      .toContain("not visible in the dApp Store");
  });

  it("avoids invented dates, internal errors and actions on inactive distribution", () => {
    const markup = render({ releases: [{
      ...release, validation_status: "quarantined", quarantine_code: "private_code_XYZ",
      metadata_checked_at: "invalid", validation_completed_at: null
    }], sync: null });
    expect(markup).toContain("No successful sync recorded");
    expect(markup).not.toMatch(/private_code|Invalid Date|APK checks passed|Release details verified/);
    const empty = render({ releases: [], sync: { ...sync, status: "failed" } });
    expect(empty).toContain("Last sync failed");
    expect(empty).not.toContain("No release found");
    const paused = render({ releases: [release], sync }, { app: { ...app, distributionEnabled: false } });
    expect(paused).not.toContain("Refresh releases");
  });

  it("retains the manual retry and publish controls only when eligible", () => {
    const manual = { app: { ...app, releasePolicy: "manual" as const } };
    const failed: PublisherRelease = {
      ...release, is_store_confirmed: true, validation_status: "metadata_valid",
      validation_run_status: "failed", validation_failure_codes: ["APK_DOWNLOAD_HTTP"]
    };
    expect(render({ releases: [failed], sync }, manual)).toContain("Retry APK checks");
    expect(render({ releases: [failed], sync })).not.toContain("Retry APK checks");
    expect(render({ releases: [{ ...release, is_store_confirmed: true }], sync }, manual)).toContain("Publish release");
    expect(render({ releases: [release], sync }, manual)).not.toContain("Publish release");
  });
});

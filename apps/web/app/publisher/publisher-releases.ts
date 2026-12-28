export interface PublisherDistribution {
  claimStatus: string;
  consented?: boolean;
  consentStatus?: string | null;
  distributionEnabled?: boolean;
  releasePolicy?: "automatic" | "manual";
}

export interface PublisherRelease {
  id: string;
  version_name: string;
  version_code: string;
  validation_status: "discovered" | "metadata_valid" | "validating_binary" | "server_binary_valid" | "quarantined";
  publication_status: "preview" | "unpublished" | "published" | "ignored" | "withdrawn";
  quarantine_code: string | null;
  validation_run_status?: string | null;
  validation_failure_codes?: readonly string[];
  is_store_confirmed: boolean;
  is_live: boolean;
  created_at: string;
  published_at?: string | null;
  metadata_checked_at?: string | null;
  store_confirmed_at?: string | null;
  validation_completed_at?: string | null;
}

export interface PublisherReleaseReport {
  releases: readonly PublisherRelease[];
  sync: {
    last_success_at: string | null;
    completed_at: string | null;
    status: "running" | "failed" | "partial" | "succeeded" | null;
    store_status: "verified" | "release_not_found" | "not_visible" | "unavailable" | null;
    store_version: string | null;
  } | null;
}

interface ReleaseStatus {
  label: string;
  tone: "published" | "pending" | "warning" | "removed";
  detail?: string;
  action?: string;
}

function distributionRestriction(app: PublisherDistribution): ReleaseStatus | undefined {
  if (app.consentStatus === "revoked" || app.claimStatus === "revoked") return { label: "Removed", tone: "removed" };
  if (app.claimStatus === "suspended") return { label: "Suspended", tone: "warning" };
  if (app.claimStatus !== "verified") return { label: "Claim pending", tone: "pending" };
  if (!app.consented) return { label: "Authorization needed", tone: "pending" };
  if (!app.distributionEnabled) return { label: "Distribution paused", tone: "warning" };
}

// The API returns distinct Android builds, highest version code first.
export function releaseSummary(app: PublisherDistribution, releases: readonly PublisherRelease[], sync?: PublisherReleaseReport["sync"]) {
  const latest = releases[0];
  const live = distributionRestriction(app) ? undefined : releases.find((release) => release.is_live);
  return { latest, live, status: releaseStatus(app, latest, sync) };
}

export function releaseStatus(app: PublisherDistribution, release: PublisherRelease | undefined, sync?: PublisherReleaseReport["sync"]): ReleaseStatus {
  const restriction = distributionRestriction(app);
  if (restriction) return restriction;
  if (!release) return { label: "Awaiting release", tone: "pending" };
  if (release.publication_status === "withdrawn") return { label: "Removed", tone: "removed" };
  if (release.publication_status === "ignored") return { label: "Ignored", tone: "pending" };
  if (release.validation_status === "quarantined" || release.quarantine_code) {
    return { label: "Blocked", tone: "warning", detail: validationFailureLabel(release.quarantine_code ?? "quarantined") };
  }
  if (release.is_live) return { label: "Published", tone: "published" };
  if (release.publication_status === "published") return { label: "No longer live", tone: "removed" };
  if (!release.is_store_confirmed) {
    if (sync?.store_status === "unavailable") {
      return { label: "Store check unavailable", tone: "warning", detail: "Dapport could not reach the dApp Store. Refresh releases to try again." };
    }
    if (sync?.store_version && /^\d+$/.test(release.version_code) && BigInt(sync.store_version) > BigInt(release.version_code)) {
      return { label: "Older build", tone: "removed", detail: `The dApp Store already lists build ${sync.store_version}.` };
    }
    if (sync?.store_status === "release_not_found" && sync.store_version === release.version_code) {
      return { label: "Build match required", tone: "warning", detail: "Dapport could not match the store listing to a single release. Check for duplicate build numbers, then refresh releases." };
    }
    const reason = sync?.store_status === "not_visible" ? "The app was not visible in the dApp Store at the last check."
      : sync?.store_version ? `The dApp Store listed build ${sync.store_version} at the last check.`
        : "Dapport has not confirmed this build in the dApp Store yet.";
    return { label: "Awaiting Solana Mobile", tone: "pending", detail: `${reason} Refresh releases once this build is visible.` };
  }
  const manual = app.releasePolicy === "manual";
  if (release.validation_status === "validating_binary") {
    return { label: release.validation_run_status === "queued" ? "Queued for APK checks" : "APK checks in progress", tone: "pending" };
  }
  if (release.validation_status === "server_binary_valid") {
    return manual
      ? { label: "Ready to publish", tone: "pending", action: "Publish release" }
      : { label: "Awaiting automatic publication", tone: "pending", detail: "The store and APK checks passed. Refresh releases to check whether the build is live." };
  }
  const failure = release.validation_failure_codes?.[0];
  if (release.validation_status === "metadata_valid" && failure) {
    return { label: "Checks need attention", tone: "warning", detail: validationFailureLabel(failure), ...(manual && { action: "Retry APK checks" }) };
  }
  if (release.validation_status === "metadata_valid" && manual) {
    return { label: "Ready for APK checks", tone: "pending", action: "Run Dapport checks" };
  }
  return { label: "Awaiting Dapport checks", tone: "pending", detail: release.validation_status === "discovered"
    ? "Release details still need verification. Refresh releases to check again."
    : "Dapport has not started the APK checks yet. Refresh releases to retry." };
}

export function versionLabel(release: PublisherRelease): string {
  return release.version_name ? `Version ${release.version_name} (build ${release.version_code})` : `Build ${release.version_code}`;
}

function validationFailureLabel(code: string): string {
  const labels: Record<string, string> = {
    package_changed: "package name differs from the original app",
    immutable_metadata_changed: "release details changed after discovery",
    certificate_changed: "signing certificate changed",
    version_regression: "build number is lower than a previous release",
    duplicate_binary_identity: "another release uses this build number",
    conflicting_binary_identity: "different APKs use the same build number",
    APK_ADDRESS_UNSAFE: "download address is not public",
    APK_CERTIFICATE_MISMATCH: "signing certificate does not match",
    APK_DOWNLOAD_HTTP: "APK could not be downloaded",
    APK_HASH_MISMATCH: "file hash does not match",
    APK_MANIFEST_INVALID: "Android manifest could not be read",
    APK_PACKAGE_MISMATCH: "package name does not match",
    APK_PERMISSIONS_MISMATCH: "permissions do not match",
    APK_SIGNATURE_INVALID: "APK signature is invalid",
    APK_SIZE_MISMATCH: "file size does not match",
    APK_VERSION_MISMATCH: "version does not match",
    MANIFEST_INVALID: "release check could not start",
    VALIDATOR_DISPATCH_FAILED: "checks could not start",
    VALIDATOR_RUNNER_FAILED: "validation service could not complete the checks",
    VALIDATOR_TIMEOUT: "checks timed out",
    VALIDATOR_INTERNAL_ERROR: "temporary validation error"
  };
  return Object.hasOwn(labels, code) ? labels[code]! : "release verification failed";
}

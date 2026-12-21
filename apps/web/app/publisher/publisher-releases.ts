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
export function releaseSummary(app: PublisherDistribution, releases: readonly PublisherRelease[]) {
  const latest = releases[0];
  const live = distributionRestriction(app) ? undefined : releases.find((release) => release.is_live);
  return { latest, live, status: releaseStatus(app, latest) };
}

export function releaseStatus(app: PublisherDistribution, release: PublisherRelease | undefined): ReleaseStatus {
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
    return { label: "Awaiting Solana Mobile", tone: "pending", detail: "Dapport has not confirmed this version in the dApp Store yet." };
  }
  const manual = app.releasePolicy === "manual";
  if (release.validation_status === "validating_binary") {
    return { label: release.validation_run_status === "queued" ? "Queued for APK checks" : "APK checks in progress", tone: "pending" };
  }
  if (release.validation_status === "server_binary_valid") {
    return manual
      ? { label: "Ready to publish", tone: "pending", action: "Publish release" }
      : { label: "Awaiting automatic publication", tone: "pending" };
  }
  const failure = release.validation_failure_codes?.[0];
  if (release.validation_status === "metadata_valid" && failure) {
    return { label: "Checks need attention", tone: "warning", detail: validationFailureLabel(failure), ...(manual && { action: "Retry APK checks" }) };
  }
  if (release.validation_status === "metadata_valid" && manual) {
    return { label: "Ready for APK checks", tone: "pending", action: "Run Dapport checks" };
  }
  return { label: "Awaiting Dapport checks", tone: "pending" };
}

export function versionLabel(release: PublisherRelease): string {
  return release.version_name ? `Version ${release.version_name} (build ${release.version_code})` : `Build ${release.version_code}`;
}

function validationFailureLabel(code: string): string {
  const labels: Record<string, string> = {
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
    VALIDATOR_DISPATCH_FAILED: "checks could not start; please retry",
    VALIDATOR_RUNNER_FAILED: "validation service could not complete the checks; please retry",
    VALIDATOR_TIMEOUT: "checks timed out; please retry",
    VALIDATOR_INTERNAL_ERROR: "temporary validation error"
  };
  return labels[code] ?? code.toLowerCase().replaceAll("_", " ");
}

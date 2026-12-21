import type { CatalogAppDto } from "@hub/api-client";

type StoreStatusInput = {
  solanaMobileStore?: Pick<NonNullable<CatalogAppDto["solanaMobileStore"]>, "status" | "versionCode"> | null;
  latestRelease: Pick<CatalogAppDto["latestRelease"], "versionCode" | "previewOnly"> & {
    trust: Pick<CatalogAppDto["latestRelease"]["trust"], "solanaMobileApproval" | "releaseAuthenticity">;
  };
};

export function solanaMobileStatus(app: StoreStatusInput) {
  const { solanaMobileStore: store, latestRelease: release } = app;
  const confirmed = release.trust.solanaMobileApproval === "verified_approved";
  const checked = confirmed && release.trust.releaseAuthenticity === "server_binary_valid" && !release.previewOnly;
  const label = checked ? "APK checked by Dapport" : "Checks incomplete";
  const visibilityDescription = store?.status === "visible"
    ? "This app is listed in the Solana Mobile dApp Store."
    : store?.status === "not_visible"
      ? "This app was not found on Solana Mobile. This does not mean it was rejected."
      : "Current Solana Mobile availability could not be verified.";

  // A newer store listing does not invalidate a previously confirmed release.
  const differentVersion = store?.status === "visible" && store.versionCode != null && store.versionCode !== release.versionCode;
  const releaseDescription = confirmed
    ? "Dapport confirmed this version in the Solana Mobile dApp Store."
      + (differentVersion ? " The store now lists a different version." : "")
    : "This version has not been confirmed in the Solana Mobile dApp Store.";
  return { checked, label, visibilityDescription, releaseDescription };
}

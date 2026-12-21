import type { CatalogAppDto, ReleaseDto } from "@hub/api-client";
import type { LocalInstallRecord } from "@/storage/database";
import { getInstallAction } from "./install-action";

type CatalogueStatus = "checking" | "ready" | "unavailable";
type LibraryRelease = { status: "update"; release: ReleaseDto } | {
  status: Exclude<CatalogueStatus, "ready"> | "current" | "no-release" | "newer-installed" | "different-edition" | "newer-on-seeker";
};

export function getLibraryRelease(
  installed: LocalInstallRecord,
  catalogueStatus: CatalogueStatus,
  listing?: CatalogAppDto
): LibraryRelease {
  if (catalogueStatus !== "ready") return { status: catalogueStatus };
  const release = listing?.latestRelease;
  if (!release || listing?.id !== installed.appId) return { status: "no-release" };
  if (release.packageName !== installed.packageName) return { status: "different-edition" };
  const action = getInstallAction(release, installed);
  if (action === "update") return { status: "update", release };
  if (action === "newer-installed" || action === "different-edition") return { status: action };
  const store = listing.solanaMobileStore;
  if (store?.status === "visible" && store.versionCode && BigInt(store.versionCode) > BigInt(installed.versionCode)) {
    return { status: "newer-on-seeker" };
  }
  return { status: "current" };
}

export function libraryReleaseLabel(result: LibraryRelease): string {
  switch (result.status) {
    case "update": return `Update to ${result.release.versionName}`;
    case "checking": return "Checking for updates…";
    case "unavailable": return "Update check unavailable";
    case "no-release": return "No confirmed release available";
    case "newer-installed": return "Installed version is newer";
    case "different-edition": return "No update for this edition";
    case "newer-on-seeker": return "Newer Seeker release unavailable here";
    case "current": return "Installed";
  }
}

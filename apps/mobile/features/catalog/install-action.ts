import type { ReleaseDto } from "@hub/api-client";

export type InstallAction = "install" | "update" | "current" | "newer-installed" | "different-edition";
type Edition = Pick<ReleaseDto, "versionCode" | "certificateSha256">;

export function getInstallAction(target: Edition, installed?: Edition): InstallAction {
  if (!installed) return "install";
  if (normalizeCertificate(target.certificateSha256) !== normalizeCertificate(installed.certificateSha256)) return "different-edition";
  const targetVersion = BigInt(target.versionCode);
  const installedVersion = BigInt(installed.versionCode);
  if (targetVersion > installedVersion) return "update";
  if (targetVersion === installedVersion) return "current";
  return "newer-installed";
}

function normalizeCertificate(value: string): string {
  return value.replace(/:/g, "").trim().toLowerCase();
}

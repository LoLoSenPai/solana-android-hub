import type { ReleaseDto } from "@hub/api-client";

// Keep older API deployments and responses from exposing development releases.
export const PUBLIC_CATALOG_REQUEST = { channel: "approved" } as const;

export function isPublicRelease(release: ReleaseDto): boolean {
  return !release.previewOnly
    && release.trust.releaseAuthenticity === "server_binary_valid"
    && release.trust.solanaMobileApproval === "verified_approved";
}

import { HubApiClient, type PublicPublisherProfileDto } from "@hub/api-client";
import { hubOrigin } from "@/features/catalog/api";
import { isPublicRelease, PUBLIC_CATALOG_REQUEST } from "@/features/catalog/public-release";

const client = new HubApiClient(hubOrigin);

export async function loadPublicPublisherProfile(slug: string): Promise<PublicPublisherProfileDto> {
  const { profile, apps } = await client.getPublicPublisherProfile(slug, PUBLIC_CATALOG_REQUEST);
  return { profile, apps: apps.filter((app) => isPublicRelease(app.latestRelease)) };
}

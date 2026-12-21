import type { CatalogAppDto } from "@hub/api-client";
import { solanaMobileStatus } from "../components/solana-mobile-status";

export function toCatalogListing(app: CatalogAppDto) {
  const { id, slug, name, shortDescription, description, publisher, category, genres, releaseUpdatedAt, iconUrl, solanaMobileRating } = app;
  const { checked, label } = solanaMobileStatus(app);
  const screenshots = app.screenshots.filter(url => !/\.(mp4|m4v|webm|mov|ogv)(?:[?#]|$)/i.test(url));
  const coverUrl = app.bannerUrl ?? app.featureGraphicUrl ?? screenshots[0] ?? null;
  return {
    id, slug, name, shortDescription, description, publisher, category, genres, releaseUpdatedAt, iconUrl, solanaMobileRating,
    packageName: app.latestRelease.packageName,
    coverUrl,
    previewUrl: screenshots.find((url) => url !== coverUrl) ?? null,
    checked, statusLabel: label
  };
}

export type CatalogListing = ReturnType<typeof toCatalogListing>;

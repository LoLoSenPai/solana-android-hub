"use client";

import type { CatalogAppDto } from "@hub/api-client";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { appHref } from "../catalog/catalog-links";
import { categoryLabel, genreLabel } from "./catalog-config";
import { SolanaMobileRating } from "./SolanaMobileRating";
import { solanaMobileStatus } from "./solana-mobile-status";

export function StoreAppCard({
  app,
  layout = "grid"
}: {
  app: CatalogAppDto;
  layout?: "grid" | "list";
}) {
  const status = solanaMobileStatus(app);
  const artwork = app.bannerUrl ?? app.featureGraphicUrl ?? app.screenshots[0];
  const href = appHref(app.slug);

  if (layout === "list") {
    return (
      <article className="catalogue-list-row">
        <div className="catalogue-list-app">
          <AppIcon app={app} />
          <div>
            <h3><Link href={href}>{app.name}</Link></h3>
            <p>{app.shortDescription ?? "Discover this Solana app"}</p>
            <SolanaMobileRating rating={app.solanaMobileRating} />
          </div>
        </div>
        <div className="catalogue-list-category">
          <span>Category</span>
          <strong>{categoryLabel(app.category)}</strong>
        </div>
        <div className="catalogue-list-status">
          <span>{status.checked ? "Version" : "Release checks"}</span>
          <strong>{status.checked ? app.latestRelease.versionName : status.label}</strong>
        </div>
        <Link className="card-action" href={href}>View app</Link>
      </article>
    );
  }

  return (
    <article className="catalogue-card">
      <Link className="catalogue-card-art" href={href} aria-label={`View ${app.name}`}>
        {artwork
          ? <img className="catalogue-card-artwork" src={artwork} alt={`${app.name} banner`} />
          : <Image className="catalogue-card-artwork" src="/dapport-hero-chromatic.webp" alt="" fill sizes="(max-width: 760px) 100vw, 33vw" />}
        <span className="catalogue-card-category">{categoryLabel(app.category)}</span>
      </Link>
      <div className="catalogue-card-body">
        <div className="catalogue-card-title">
          <AppIcon app={app} />
          <div><h3><Link href={href}>{app.name}</Link></h3><p>{app.shortDescription ?? "Discover this Solana app"}</p><SolanaMobileRating rating={app.solanaMobileRating} /></div>
          <Link className="card-action" href={href}>View app</Link>
        </div>
        {(app.genres.length > 0 || !status.checked) && <div className="catalogue-card-meta">
          {app.genres.map((genre) => <span key={genre}>{genreLabel(genre)}</span>)}
          {!status.checked && <span className="catalogue-status-dapport">{status.label}</span>}
        </div>}
      </div>
    </article>
  );
}

function AppIcon({ app }: { app: CatalogAppDto }) {
  const [failed, setFailed] = useState(false);
  if (!app.iconUrl || failed) {
    return <Image className="catalogue-card-icon" src="/dapport-app-fallback.png" width={160} height={160} alt={`${app.name} icon`} />;
  }
  return <img className="catalogue-card-icon" src={app.iconUrl} alt={`${app.name} icon`} onError={() => setFailed(true)} />;
}

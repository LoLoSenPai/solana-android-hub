"use client";

import { useEffect } from "react";

// Count mounted pages, never prefetches. An install intent is not an installation.
export function ListingVisit({ slug, type }: { slug: string; type: "view" | "install" }) {
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetch("/api/v1/activity", {
        method: "POST", headers: { "content-type": "application/json" },
        credentials: "omit", keepalive: true, body: JSON.stringify({ slug, type })
      }).catch(() => undefined);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [slug, type]);
  return null;
}

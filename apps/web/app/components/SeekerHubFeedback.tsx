"use client";

import { ArrowSquareOut } from "@phosphor-icons/react/dist/csr/ArrowSquareOut";
import { useEffect, useState } from "react";
import styles from "./SeekerHubFeedback.module.css";

type Props = { placement: "listing" | "studio"; appMint: string; packageName: string };
type Action = { label: string; href: string };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function allowedOrigin(origin: unknown, hostname: string): origin is string {
  if (origin === "https://seeker-hub.lololabs.xyz") return true;
  if (typeof origin !== "string" || !["localhost", "127.0.0.1", "[::1]"].includes(hostname)) return false;
  const local = /^http:\/\/(?:127\.0\.0\.1|localhost):([1-9]\d{0,4})$/.exec(origin);
  return local !== null && Number(local[1]) <= 65535;
}

export async function loadFeedbackAction(
  { appMint, packageName, placement }: Props, hostname: string, signal: AbortSignal
): Promise<Action | null> {
  const query = new URLSearchParams({ appMint, packageName });
  try {
    const response = await fetch(`/api/v1/integrations/seekerhub/page?${query}`, {
      cache: "no-store", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal
    });
    if (!response.ok) return null;
    const page: unknown = await response.json();
    if (!page || typeof page !== "object" || !("enabled" in page) || page.enabled !== true ||
        !("origin" in page) || !("liveId" in page) ||
        !("appMint" in page) || page.appMint !== appMint ||
        !("packageName" in page) || page.packageName !== packageName) return null;
    const { origin, liveId } = page;
    if (!allowedOrigin(origin, hostname)) return null;
    if (liveId !== null && (typeof liveId !== "string" || !uuid.test(liveId))) return null;
    if (placement === "studio") {
      return {
        label: liveId ? "Manage feedback" : "Set up feedback",
        href: `${origin}/builder/import?${query}`
      };
    }
    return liveId ? { label: "Send feedback", href: `${origin}/live/${liveId}` } : null;
  } catch {
    return null;
  }
}

export function SeekerHubFeedback({ appMint, packageName, placement }: Props) {
  if (!appMint || !packageName) return null;
  // Remount before painting a different app, even if its lookup is still pending.
  return <FeedbackLookup key={JSON.stringify([appMint, packageName, placement])}
    appMint={appMint} packageName={packageName} placement={placement} />;
}

function FeedbackLookup({ appMint, packageName, placement }: Props) {
  const [action, setAction] = useState<Action | null>(null);
  useEffect(() => {
    let active: AbortController | undefined;
    function refresh() {
      active?.abort();
      if (document.visibilityState === "hidden") return;
      active = new AbortController();
      const { signal } = active;
      void loadFeedbackAction({ appMint, packageName, placement }, window.location.hostname, signal)
        .then(result => { if (!signal.aborted) setAction(result); });
    }
    // Setup opens a new tab; the publisher may have changed visibility there.
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      active?.abort();
    };
  }, [appMint, packageName, placement]);

  if (!action) return null;
  const link = <a href={action.href} target="_blank" rel="noopener noreferrer" title="Open SeekerHub in a new tab">
    {action.label} <ArrowSquareOut aria-hidden="true" size={16} />
  </a>;
  if (placement === "studio") return link;
  return <section className={styles.feedback} aria-labelledby="feedback-title">
    <div>
      <h2 id="feedback-title">Help improve this app</h2>
      <p>Report a bug or share an idea with the developer on SeekerHub.</p>
    </div>
    {link}
  </section>;
}

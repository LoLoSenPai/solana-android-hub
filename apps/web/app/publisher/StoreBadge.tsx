import { publicAppUrl } from "@hub/api-client";
import Image from "next/image";
import { useState } from "react";
import { copyText } from "../components/share-link";
import styles from "./PublisherStudio.module.css";

const badgePath = "/get-it-on-dapport.svg";
const badgeLabel = "Get it on Dapport";

export function storeBadgeHtml(origin: string, slug: string) {
  const page = publicAppUrl(origin, slug);
  const image = new URL(badgePath, origin).href;
  return `<a href="${page}" rel="noreferrer"><img src="${image}" alt="${badgeLabel}" width="168" height="52" referrerpolicy="no-referrer"></a>`;
}

export function StoreBadge({ origin, slug }: { origin: string; slug: string }) {
  const [result, setResult] = useState<"copied" | "manual" | null>(null);
  const html = storeBadgeHtml(origin, slug);

  async function copyBadge() {
    setResult(null);
    setResult(await copyText(navigator, html));
  }

  return <div className={styles.storeBadge}>
    <Image unoptimized src={badgePath} width={168} height={52} alt={badgeLabel} />
    <button type="button" onClick={() => void copyBadge()}>Copy badge HTML</button>
    <p role="status">{result === "copied" ? "Badge copied. Paste the HTML into your website." : ""}</p>
    {result === "manual" && <label>Copy this HTML into your website
      <textarea readOnly autoFocus rows={4} value={html} onFocus={event => event.currentTarget.select()} onClick={event => event.currentTarget.select()} />
    </label>}
  </div>;
}

"use client";

import { CheckCircle } from "@phosphor-icons/react/dist/ssr/CheckCircle";
import { ShareNetwork } from "@phosphor-icons/react/dist/ssr/ShareNetwork";
import { useEffect, useRef, useState } from "react";
import { shareLink } from "./share-link";
import styles from "./ShareAppButton.module.css";

export function ShareAppButton({ name, url }: { name: string; url: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!message) return;
    const timeout = window.setTimeout(() => setMessage(""), 2600);
    return () => window.clearTimeout(timeout);
  }, [message]);

  async function share() {
    setBusy(true);
    setMessage("");
    try {
      const result = await shareLink(navigator, { title: `${name} on Dapport`, url });
      if (result === "copied") setMessage("App link copied");
      if (result === "shared") setMessage("App shared");
      if (result === "manual") dialog.current?.showModal();
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button className={styles.button} aria-label={`Share ${name}`} title="Share app" type="button" disabled={busy} onClick={() => void share()}>
      {message ? <CheckCircle size={22} aria-hidden="true" /> : <ShareNetwork size={20} aria-hidden="true" />}
    </button>
    <span role="status" className={styles.feedback}>{message}</span>
    <dialog ref={dialog} className={styles.dialog} aria-label="Share app">
      <label>Copy the app link
        <input type="url" readOnly value={url} onFocus={event => event.currentTarget.select()} onClick={event => event.currentTarget.select()} />
      </label>
      <button type="button" onClick={() => dialog.current?.close()}>Close</button>
    </dialog>
  </>;
}

"use client";

import { CaretDown } from "@phosphor-icons/react/dist/csr/CaretDown";
import { ArrowUpRight } from "@phosphor-icons/react/dist/csr/ArrowUpRight";
import { Plus } from "@phosphor-icons/react/dist/csr/Plus";
import { Check } from "@phosphor-icons/react/dist/csr/Check";
import Link from "next/link";
import { useEffect, useState } from "react";
import { StoreIcon } from "../components/StoreIcon";
import { appHref } from "./catalog-links";
import type { CatalogListing } from "./catalog-listings";
import {
  fetchCandidates, readRequests, RequestError, requestKey, setRequested, storeRequests, submitRequest,
  type Candidate, type SavedApp, type SavedRequests
} from "./requests";
import styles from "./AppRequests.module.css";

export function useAppRequests() {
  const [saved, setSaved] = useState<SavedRequests | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [counts, setCounts] = useState(new Map<string, number>());

  useEffect(() => {
    const refresh = () => setSaved(readRequests());
    const changed = (event: StorageEvent) => {
      if (!event.key || event.key === requestKey) refresh();
    };
    refresh();
    window.addEventListener("storage", changed);
    window.addEventListener("pageshow", refresh);
    return () => {
      window.removeEventListener("storage", changed);
      window.removeEventListener("pageshow", refresh);
    };
  }, []);

  function save(next: SavedRequests) {
    try {
      storeRequests(next);
      setSaved(next);
      setNotice("");
    } catch {
      setNotice("Allow storage in this browser to manage your requests.");
    }
  }

  async function toggle(app: SavedApp, requested: boolean) {
    if (pending) return;
    setPending(app.packageName);
    setNotice("");
    try {
      const result = await submitRequest(app, requested);
      setSaved(result.next);
      setCounts(previous => new Map(previous).set(app.packageName, result.count));
      setNotice(result.requested ? `You requested ${app.name}.` : `Request for ${app.name} removed.`);
    } catch (error) {
      setNotice(error instanceof RequestError ? error.message : "Couldn’t update your request. Please try again.");
    } finally {
      setPending(null);
    }
  }

  return { saved, pending, counts, notice, save, toggle };
}

type RequestsProps = { requests: ReturnType<typeof useAppRequests>; apps: readonly CatalogListing[] };

export function AvailableRequests({ requests, apps }: {
  requests: Pick<RequestsProps["requests"], "saved" | "save">;
  apps: readonly Pick<CatalogListing, "packageName" | "name" | "slug">[];
}) {
  const { saved, save } = requests;
  if (!saved?.updates) return null;
  const available = apps.filter(app => saved.items.some(item => item.packageName === app.packageName));
  return (
    <div role="status">
      {available.map(app => (
        <div className={styles.available} key={app.packageName}>
          <span>You requested it. <Link href={appHref(app.slug)}>{app.name} is now available</Link></span>
          <button type="button" onClick={() => save(setRequested(saved, app, false))}>Dismiss</button>
        </div>
      ))}
    </div>
  );
}

function Candidates({ query, requests, apps }: RequestsProps & { query: string }) {
  const [items, setItems] = useState<Candidate[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const invalidQuery = query.length === 1 || query.length > 255 || /\p{Cc}/u.test(query);
  useEffect(() => {
    if (invalidQuery) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void fetchCandidates(query, controller.signal).then(result => {
        if (!controller.signal.aborted) setItems(result);
      }).catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(failure instanceof RequestError
          ? failure.message : "Couldn’t load app requests.");
      });
    }, query ? 400 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, invalidQuery, attempt]);

  if (invalidQuery) return <p>Search by name or package using 2 to 255 characters.</p>;
  if (error) return <p role="status">{error} <button type="button" onClick={() => {
    setError("");
    setAttempt(value => value + 1);
  }}>Try again</button></p>;
  if (!items) return <p role="status">Looking up apps…</p>;
  const candidates = items.filter(item => !apps.some(app => app.packageName === item.packageName));
  if (!candidates.length) return <p role="status">{query ? "No matches found. Try another app name or Android package." : "No requests yet. Search for a missing app to request it."}</p>;

  return (
    <>
      <div className={styles.sectionTitle}>
        <h3>{query ? "Not on Dapport yet" : "Most requested apps"}</h3>
        <p>Request an app to show the publisher you’re interested. We’ll show you here when it’s available.</p>
      </div>
      <ul className={styles.cards}>
        {candidates.map(app => {
          const requested = requests.saved?.items.some(item => item.packageName === app.packageName) ?? false;
          const count = requests.counts.get(app.packageName) ?? app.count;
          return (
            <li key={app.packageName} className={styles.card}>
              <div className={styles.identity} title={app.packageName}>
                <StoreIcon url={app.iconUrl} name={app.name} />
                <div>
                  <strong>{app.name}</strong>
                  <span>{app.publisher || app.packageName}</span>
                </div>
              </div>
              <div className={styles.actions}>
                <button type="button" className={styles.request} aria-pressed={requested} disabled={!!requests.pending}
                  aria-label={`${requested ? "Remove request for" : "Request"} ${app.name}`}
                  onClick={() => void requests.toggle(app, !requested)}>
                  {requested ? <Check weight="bold" aria-hidden="true" /> : <Plus weight="bold" aria-hidden="true" />}
                  {requests.pending === app.packageName ? "Saving…" : requested ? "Requested" : "Request"}
                  {count > 0 && <span>{count.toLocaleString("en-US")}</span>}
                </button>
                <Link href={`/publisher?package=${encodeURIComponent(app.packageName)}`} aria-label={`I publish ${app.name}`}>
                  I publish this app <ArrowUpRight aria-hidden="true" />
                </Link>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function AppRequests({ query, requests, apps }: RequestsProps & { query: string }) {
  const [open, setOpen] = useState(false);
  const { saved, pending, notice } = requests;
  const visible = Boolean(query) || open;
  return (
    <section className={styles.requests} data-search={!!query} aria-label="App requests">
      {!query && (
        <button type="button" className={styles.toggle} aria-expanded={open} aria-controls="requests-list" onClick={() => setOpen(!open)}>
          Most requested <CaretDown size={16} aria-hidden="true" />
        </button>
      )}
      <div id="requests-list" hidden={!visible}>
        {visible && <Candidates key={query} query={query} requests={requests} apps={apps} />}
      </div>
      {saved && saved.items.length > 0 && (
        <details className={styles.saved}>
          <summary>My requests ({saved.items.length})</summary>
          <label><input type="checkbox" checked={saved.updates} disabled={!!pending}
            onChange={(event) => requests.save({ ...saved, updates: event.target.checked })} />
            Show availability updates in this browser</label>
          <p>A random browser ID lets you remove requests. Clearing site data removes your local list and ID.</p>
          <ul className={styles.list}>
            {saved.items.map(item => {
              const app = apps.find(entry => entry.packageName === item.packageName);
              return <li key={item.packageName}>
                <strong>{app ? <Link href={appHref(app.slug)}>{app.name} · Available</Link> : item.name}</strong>
                <button type="button" disabled={!!pending} aria-label={`Remove ${item.name} from my requests`}
                  onClick={() => app ? requests.save(setRequested(saved, item, false)) : void requests.toggle(item, false)}>Remove</button>
              </li>;
            })}
          </ul>
        </details>
      )}
      <div role="status">{notice}</div>
    </section>
  );
}

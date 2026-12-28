"use client";

import { developerInvite, xInviteUrl, type CatalogCategory, type GameGenre } from "@hub/api-client";
import { TrendUp } from "@phosphor-icons/react/dist/csr/TrendUp";
import { ArrowUpRight } from "@phosphor-icons/react/dist/csr/ArrowUpRight";
import { Plus } from "@phosphor-icons/react/dist/csr/Plus";
import { Check } from "@phosphor-icons/react/dist/csr/Check";
import { ShareNetwork } from "@phosphor-icons/react/dist/csr/ShareNetwork";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { StoreIcon } from "../components/StoreIcon";
import { categoryLabel } from "../components/catalog-config";
import { appHref } from "./catalog-links";
import type { CatalogListing } from "./catalog-listings";
import {
  fetchCandidates, readRequests, RequestError, requestKey, setRequested, shareInvitation, storeRequests, submitRequest,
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

function InviteDeveloper({ app }: { app: Candidate }) {
  const draft = xInviteUrl("https://dapport.app", app);
  const [status, setStatus] = useState("");
  const [manual, setManual] = useState("");
  async function invite() {
    const text = developerInvite(location.origin, app);
    const result = await shareInvitation(text);
    setStatus(result === "copied" ? "Invitation copied. Send it to the developer." : "");
    setManual(result === "manual" ? text : "");
  }
  return (
    <div className={styles.invitation}>
      <div className={styles.inviteActions}>
        {draft && <a href={draft} target="_blank" rel="noopener noreferrer"
          title="Open a draft on X with the suggested account from Seeker Tracker">
          Mention @{app.xHandle} on X <ArrowUpRight size={15} aria-hidden="true" />
        </a>}
        <button type="button" aria-label={`Invite developer of ${app.name}`} onClick={() => void invite()}>
          <ShareNetwork size={17} aria-hidden="true" /> {draft ? "Share invite" : "Invite developer"}
        </button>
      </div>
      <div role="status">{status}</div>
      {manual && <label>Copy this invitation
        <textarea readOnly value={manual} rows={5} onFocus={event => event.currentTarget.select()} />
      </label>}
    </div>
  );
}

export function CandidateCard({ app, requests }: { app: Candidate; requests: RequestsProps["requests"] }) {
  const requested = requests.saved?.items.some(item => item.packageName === app.packageName) ?? false;
  const count = requests.counts.get(app.packageName) ?? app.count;
  return (
    <li className={styles.card}>
      <div className={styles.identity} title={app.packageName}>
        <StoreIcon url={app.iconUrl} name={app.name} />
        <div>
          <strong>{app.name}</strong>
          <span>{app.publisher || app.packageName}</span>
        </div>
      </div>
      <div>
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
        {requested && <InviteDeveloper app={app} />}
      </div>
    </li>
  );
}

type SuggestionsProps = RequestsProps & {
  query: string;
  category: CatalogCategory | "all";
  hasResults: boolean;
};

function Candidates({ query, category, hasResults, requests, apps, popular }: SuggestionsProps & { popular: boolean }) {
  const [page, setPage] = useState<{ items: Candidate[]; nextOffset: number | null }>();
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(hasResults ? 3 : 6);
  const cards = useRef<HTMLUListElement>(null);
  const focusIndex = useRef<number | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const invalidQuery = query.length === 1 || query.length > 255 || /\p{Cc}/u.test(query);
  useEffect(() => {
    if (invalidQuery) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void fetchCandidates({ query, category, offset, browse: !popular }, controller.signal).then(result => {
        if (controller.signal.aborted) return;
        setPage(previous => {
          const byPackage = new Map(previous?.items.map(item => [item.packageName, item]));
          for (const item of result.items) byPackage.set(item.packageName, item);
          return { items: [...byPackage.values()], nextOffset: result.nextOffset };
        });
      }).catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(failure instanceof RequestError
          ? failure.message : "Couldn’t load app requests.");
      });
    }, query && !offset ? 350 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, category, popular, offset, invalidQuery, attempt]);

  useEffect(() => {
    if (focusIndex.current === null) return;
    const next = cards.current?.children[focusIndex.current]?.querySelector("button");
    if (next) {
      next.focus();
      focusIndex.current = null;
    }
  }, [limit, page]);

  if (invalidQuery) return <p>Use 2 to 255 characters to search for apps to request.</p>;
  const retry = <p role="status">{error} <button type="button" onClick={() => {
    setError("");
    setAttempt(value => value + 1);
  }}>Try again</button></p>;
  if (!page) return error ? retry : <p role="status">Looking for apps to request…</p>;
  const candidates = page.items.filter(item => !apps.some(app => app.packageName === item.packageName));
  const loadingMore = offset === page.nextOffset;
  if (!candidates.length && !page.nextOffset) {
    if (popular) return <p role="status">No requests yet. Search for a missing app to request it.</p>;
    if (hasResults) return null;
    return <p role="status">{query ? "No apps to request here. Try another name or Android package." : "No suggestions yet. Search by app name or Android package."}</p>;
  }

  return (
    <>
      <div className={styles.sectionTitle}>
        <h3>{popular ? "Most requested apps" : category === "all" ? "Apps to request" : `Apps to request · ${categoryLabel(category)}`}</h3>
        <p>These apps aren’t on Dapport yet. Request one to track its availability in this browser.</p>
      </div>
      <ul className={styles.cards} ref={cards} id="request-suggestions">
        {candidates.slice(0, limit).map(app => <CandidateCard key={app.packageName} app={app} requests={requests} />)}
      </ul>
      {error ? retry : (candidates.length > limit || page.nextOffset !== null) && (
        <div className={styles.pagination}>
          <button type="button" aria-controls="request-suggestions" disabled={loadingMore} onClick={event => {
            if (event.detail === 0) focusIndex.current = Math.min(candidates.length, limit);
            if (limit + 6 > candidates.length && page.nextOffset !== null) setOffset(page.nextOffset);
            setLimit(limit + 6);
          }}>{loadingMore ? "Loading…" : "Show more suggestions"}</button>
        </div>
      )}
    </>
  );
}

export function AppRequests({ query, category, genre, hasResults, onClearGenre, requests, apps }: SuggestionsProps & {
  genre: GameGenre | "all";
  onClearGenre: () => void;
}) {
  const [popular, setPopular] = useState(false);
  const { saved, pending, notice } = requests;
  const home = !query && category === "all";
  return (
    <section className={styles.requests} aria-label="App requests">
      {home && (
        <button type="button" className={styles.toggle} aria-pressed={popular} aria-controls="requests-list" onClick={() => setPopular(!popular)}>
          <TrendUp size={17} aria-hidden="true" /> Most requested
        </button>
      )}
      <div id="requests-list">
        {genre === "all"
          ? <Candidates key={`${category}:${home && popular}:${query}`} query={query} category={category}
              hasResults={hasResults} popular={home && popular} requests={requests} apps={apps} />
          : <p>Suggestions aren’t sorted by game genre. <button type="button" onClick={onClearGenre}>Search all games</button></p>}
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

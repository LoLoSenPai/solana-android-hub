"use client";

import { CATALOG_CATEGORIES, GAME_GENRES, type CatalogCategory } from "@hub/api-client";
import { ArrowRight } from "@phosphor-icons/react/dist/csr/ArrowRight";
import { CaretDown } from "@phosphor-icons/react/dist/csr/CaretDown";
import { SlidersHorizontal } from "@phosphor-icons/react/dist/csr/SlidersHorizontal";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { CATEGORIES, categoryLabel, genreLabel } from "../components/catalog-config";
import { AppRequests, AvailableRequests, useAppRequests } from "./AppRequests";
import { CatalogCard } from "./CatalogCard";
import styles from "./Catalog.module.css";
import { appHref, catalogUrl } from "./catalog-links";
import { catalogResults, discoveryThemes } from "./catalog-filters";
import type { CatalogListing } from "./catalog-listings";

const PAGE_SIZE = 12;

type CataloguePosition = { url: string; shown: number; scrollY: number; focusKey: string };
type CatalogState = { dapportCatalogue?: CataloguePosition };

export function CatalogClient({ apps, intro }: {
  apps: readonly CatalogListing[];
  intro: ReactNode;
}) {
  const params = useSearchParams();
  const requests = useAppRequests();
  const themes = useMemo(() => discoveryThemes(apps), [apps]);
  const category = CATALOG_CATEGORIES.find((id) => id === params.get("category")) ?? "all";
  const genre = category === "games" ? GAME_GENRES.find((id) => id === params.get("genre")) ?? "all" : "all";
  const sort = params.get("sort") === "name" ? "name" : "recent";
  const view = params.get("view") === "list" ? "list" : "grid";
  const query = params.get("query") ?? "";

  const [pagination, setPagination] = useState({ query, limit: PAGE_SIZE });
  const limit = pagination.query === query ? pagination.limit : PAGE_SIZE;
  const [mobileCategoriesOpen, setMobileCategoriesOpen] = useState(false);
  const panel = useRef<HTMLDetailsElement>(null);
  const categoryToggle = useRef<HTMLButtonElement>(null);
  const { filtered, outside } = useMemo(() => catalogResults(apps, { category, genre, sort, query }),
    [apps, category, genre, sort, query]);
  const shown = filtered.slice(0, limit);
  const hasFilters = category !== "all" || sort === "name" || view === "list";
  const total = `${filtered.length} ${filtered.length === 1 ? "app" : "apps"}`;
  const categoryName = category === "all" ? "All apps" : categoryLabel(category);
  const scope = genre !== "all" ? `${genreLabel(genre)} games` : categoryName;

  useLayoutEffect(() => {
    let active = true;
    const restore = () => {
      const saved = (history.state as CatalogState | null)?.dapportCatalogue;
      if (!saved || saved.url !== location.href) return;
      setPagination({ query: new URL(saved.url).searchParams.get("query") ?? "", limit: Math.max(PAGE_SIZE, saved.shown) });
      void document.fonts.ready.then(() => requestAnimationFrame(() => {
        if (!active) return;
        document.getElementById(`catalog-card-${saved.focusKey}`)?.focus({ preventScroll: true });
        window.scrollTo({ top: saved.scrollY, behavior: "instant" });
      }));
    };
    restore();
    window.addEventListener("pageshow", restore);
    return () => {
      active = false;
      window.removeEventListener("pageshow", restore);
    };
  }, []);

  useEffect(() => {
    const handleLegacyHash = () => {
      if (location.hash === "#trust-model") location.replace("/security");
    };
    const closeOutside = (event: PointerEvent) => {
      if (panel.current?.open && event.target instanceof Node && !panel.current.contains(event.target)) panel.current.open = false;
    };
    handleLegacyHash();
    window.addEventListener("hashchange", handleLegacyHash);
    document.addEventListener("pointerdown", closeOutside);
    return () => {
      window.removeEventListener("hashchange", handleLegacyHash);
      document.removeEventListener("pointerdown", closeOutside);
    };
  }, []);

  useEffect(() => {
    if (params.has("channel")) history.replaceState(null, "", catalogUrl(location.href, {}));
  }, [params]);

  const apply = (changes: Parameters<typeof catalogUrl>[1]) => {
    setPagination({ query, limit: PAGE_SIZE });
    history.replaceState(null, "", catalogUrl(location.href, changes));
  };
  const clear = () => {
    if (hasFilters) {
      apply({ category: "", genre: "", sort: "", view: "" });
    } else {
      apply({ query: "" });
      document.getElementById("catalog-search")?.focus();
    }
  };
  const chooseCategory = (id: CatalogCategory | "all") => {
    apply({ category: id === "all" ? "" : id, ...(id === "games" ? {} : { genre: "" }) });
    setMobileCategoriesOpen(false);
    if (mobileCategoriesOpen && id !== "all" && id !== "games") categoryToggle.current?.focus();
  };
  const remember = (event: MouseEvent<HTMLAnchorElement>, slug: string) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const saved: CataloguePosition = { url: location.href, shown: shown.length, scrollY: window.scrollY, focusKey: slug };
    history.replaceState({ ...history.state as CatalogState | null, dapportCatalogue: saved }, "");
    const source = new URL(location.href);
    source.hash = "";
    try {
      sessionStorage.setItem("dapportCatalogueNavigation", JSON.stringify({ source: source.href, destination: event.currentTarget.href }));
    } catch { /* Browser history still restores the catalogue when storage is disabled. */ }
  };

  return <>
    {!query.trim() && intro}
    <section className={styles.section} id="apps" tabIndex={-1} aria-labelledby="apps-title" onKeyDown={(event) => {
      if (event.key !== "Escape") return;
      if (panel.current?.open) {
        panel.current.open = false;
        panel.current.querySelector("summary")?.focus();
      } else if (mobileCategoriesOpen) {
        setMobileCategoriesOpen(false);
        categoryToggle.current?.focus();
      }
    }}>
      <AvailableRequests requests={requests} apps={apps} />
      <header className={styles.heading}>
        <h2 id="apps-title">{query.trim() ? "Search results" : "Apps"}</h2>
        {!!filtered.length && <p className={styles.count} role="status" aria-atomic="true">{shown.length < filtered.length ? `Showing ${shown.length} of ${total}` : `${total} available`}</p>}
        <div className={styles.controls}>
          {(hasFilters || query) && <button className={styles.reset} type="button" onClick={clear}>{hasFilters ? "Clear filters" : "Clear search"}</button>}
          <details ref={panel} className={styles.filters}>
            <summary className={sort === "name" || view === "list" ? styles.hasFilters : undefined}>
              <SlidersHorizontal size={18} aria-hidden="true" /> Filters
            </summary>
            <div className={styles.filterPanel}>
              <label className={styles.sort}>Sort by
                <select value={sort} onChange={(event) => apply({ sort: event.target.value === "name" ? "name" : "" })}>
                  <option value="recent">Recently updated</option><option value="name">Name A–Z</option>
                </select>
              </label>
              <label className={styles.sort}>Layout
                <select value={view} onChange={(event) => apply({ view: event.target.value === "list" ? "list" : "" })}>
                  <option value="grid">Grid</option><option value="list">List</option>
                </select>
              </label>
            </div>
          </details>
        </div>
      </header>

      <div className={styles.categoryPicker}>
        {CATEGORIES.filter(({ id }) => id === "all" || id === "games").map(({ id, label }) => (
          <button key={id} type="button" className={styles.shortcut} aria-pressed={category === id}
            onClick={() => chooseCategory(id)}>{label}</button>
        ))}
        <button type="button" ref={categoryToggle} className={styles.categoryToggle} aria-controls="app-categories"
          aria-expanded={mobileCategoriesOpen} onClick={() => setMobileCategoriesOpen(!mobileCategoriesOpen)}>
          <strong>{category === "games" || category === "all" ? "Categories" : categoryName}</strong><CaretDown size={18} aria-hidden="true" />
        </button>
        <div className={styles.categories} id="app-categories" data-open={mobileCategoriesOpen} role="group" aria-label="App categories">
          {CATEGORIES.map(({ id, label }) => (
            <button key={id} type="button" className={styles.category} data-shortcut={id === "all" || id === "games"} aria-pressed={id === category} onClick={() => chooseCategory(id)}>{label}</button>
          ))}
        </div>
      </div>

      {category === "games" && (
        <div className={styles.genres} role="group" aria-label="Game genres">
          <button type="button" className={styles.category} aria-pressed={genre === "all"}
            onClick={() => apply({ genre: "" })}>All genres</button>
          {GAME_GENRES.map((id) => (
            <button type="button" key={id} className={styles.category} aria-pressed={genre === id}
              onClick={() => apply({ genre: id })}>{genreLabel(id)}</button>
          ))}
        </div>
      )}

      {filtered.length > 0 ? (
        <>
          <div className={styles.grid} id="app-grid" data-layout={view}>
            {shown.map((app, index) => <CatalogCard key={app.id} app={app} index={index} onOpen={(event) => remember(event, app.slug)} />)}
          </div>
          {shown.length < filtered.length && <div className={styles.pagination}>
            <button type="button" className={styles.more} aria-controls="app-grid" onClick={() => {
              const next = filtered[shown.length];
              setPagination({ query, limit: limit + PAGE_SIZE });
              if (next) requestAnimationFrame(() => document.getElementById(`catalog-card-${next.slug}`)?.focus());
            }}>Show more apps</button>
          </div>}
        </>
      ) : (
        <div className={styles.empty} role="status">
          {outside.length ? (
            <div>
              <h3>Available outside your filters</h3>
              {outside.slice(0, 3).map(app => (
                <Link key={app.id} id={`catalog-card-${app.slug}`} href={appHref(app.slug)} onClick={event => remember(event, app.slug)}>
                  {app.name} <span>· {categoryLabel(app.category)}</span> <ArrowRight size={15} aria-hidden="true" />
                </Link>
              ))}
            </div>
          ) : <h3>{query.trim()
            ? `No matching apps available${category === "all" ? "" : ` in ${scope}`}`
            : category === "all" ? "No apps on Dapport yet" : `No apps available in ${scope} yet`}</h3>}
          {category !== "all" && <button type="button" className={styles.reset} onClick={() => chooseCategory("all")}>
            {query.trim() ? "Search all categories" : "Browse all apps"}
          </button>}
          {!apps.length && !query.trim() && <Link className={styles.publish} href="/publisher">Publish on Dapport <ArrowRight size={18} aria-hidden="true" /></Link>}
        </div>
      )}
      {!query.trim() && category === "all" && themes.length > 0 && (
        <div className={styles.discover} role="group" aria-label="Explore by theme">
          <strong>Explore by theme</strong>
          {themes.map(theme => (
            <button type="button" className={styles.category} key={theme.label} onClick={() => {
              apply({ category: theme.category, genre: theme.genre });
              document.getElementById("apps")?.focus();
            }}>
              {theme.label} <span>{theme.count}</span> <ArrowRight size={14} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
      <AppRequests requests={requests} apps={apps} query={query.trim()} category={category}
        hasResults={!!filtered.length || !!outside.length} genre={genre} onClearGenre={() => apply({ genre: "" })} />
    </section>
  </>;
}

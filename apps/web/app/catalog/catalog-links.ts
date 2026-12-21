export function appHref(slug: string): string {
  return `/apps/${encodeURIComponent(slug)}`;
}

export function downloadHref(slug: string): string {
  return `/download?app=${encodeURIComponent(slug)}`;
}

type FilterKey = "query" | "category" | "genre" | "sort" | "view";

export function catalogUrl(href: string, changes: Partial<Record<FilterKey, string>>) {
  const url = new URL(href);
  url.searchParams.delete("channel");
  for (const [key, value] of Object.entries(changes)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  return url;
}

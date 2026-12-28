import type { CatalogCategory } from "@hub/domain";

// Only known store assets, without credentials, redirects encoded in paths or query strings.
const asset = /^https:\/\/solanaappstore\.com\/(?:a\/[a-f0-9]{64}\.(?:png|jpe?g|webp)|(?:i\/)?[a-zA-Z0-9_-]{43}(?:\.(?:png|jpe?g|webp))?)$/;
// Some older listings use the store's original two-part image path.
const legacyAsset = /^https:\/\/solanaappstore\.com\/_uploads\/[A-Za-z0-9_-]{59}\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function storeIcon(value: unknown): string | undefined {
  return typeof value === "string" && (asset.test(value) || legacyAsset.test(value)) ? value : undefined;
}

export function requestCandidatesPath(input: {
  query?: string | undefined;
  category?: CatalogCategory | "all" | undefined;
  offset?: number | undefined;
  browse?: boolean | undefined;
} = {}): string {
  const params: string[] = [];
  const query = input.query?.trim();
  if (query) params.push("q=" + encodeURIComponent(query));
  if (input.category && input.category !== "all") params.push("category=" + encodeURIComponent(input.category));
  if (input.browse && !query) params.push("browse=1");
  if (input.offset) params.push("offset=" + input.offset);
  return "/api/v1/requests" + (params.length ? "?" + params.join("&") : "");
}

export function publicAppUrl(origin: string, slug: string): string {
  return new URL("/apps/" + encodeURIComponent(slug), origin).toString();
}

export function developerInvite(origin: string, app: { name: string; packageName: string }): string {
  const link = new URL("/publisher", origin);
  link.searchParams.set("package", app.packageName);
  const name = app.name.replace(/[\u202A-\u202E\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();
  return `I’d love to use ${name} on my Android phone!\nYou can make it available through Dapport using your existing Solana Mobile release.\n${link.toString()}`;
}

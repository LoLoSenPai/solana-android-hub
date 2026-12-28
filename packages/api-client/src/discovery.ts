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

type InviteApp = { name: string; packageName: string; xHandle?: string | undefined };

function publisherUrl(origin: string, packageName: string) {
  const link = new URL("/publisher", origin);
  link.searchParams.set("package", packageName);
  return link.toString();
}

export function projectHandle(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const handle = raw.trim().replace(/^@/, "");
  return /^[A-Za-z0-9_]{1,15}$/.test(handle) && !/^(?:home|intent|share|search|explore|settings|login|i|null|undefined|none)$/i.test(handle)
    ? handle : undefined;
}

function invitationName(value: string) {
  const name = value.replace(/[\u202A-\u202E\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();
  // Listing text must never inject extra mentions or links into the invitation.
  return !name || name.length > 56 || /[@＠/#＃]|[.。．]\S/.test(name) ? "your app" : name;
}

export function developerInvite(origin: string, app: InviteApp): string {
  return `I’d love to use ${invitationName(app.name)} on my Android phone!\nYou can make it available through Dapport using your existing Solana Mobile release.\n${publisherUrl(origin, app.packageName)}`;
}

export function xInviteUrl(origin: string, app: InviteApp): string | undefined {
  const handle = projectHandle(app.xHandle);
  if (!handle) return undefined;
  const text = `Hey @${handle}, I’d love to use ${invitationName(app.name)} on Android! Could you bring it to Dapport using your Solana Mobile release?`;
  return "https://x.com/intent/tweet?text=" + encodeURIComponent(text)
    + "&url=" + encodeURIComponent(publisherUrl(origin, app.packageName));
}

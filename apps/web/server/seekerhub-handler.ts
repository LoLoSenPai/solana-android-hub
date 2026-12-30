import { timingSafeEqual } from "node:crypto";

export type VerificationInput = Readonly<{ appMint: string; wallet: string; requestId: string }>;
export type StoreListing = {
  description: string | null;
  icon: string | null;
  banner: string | null;
  screenshots: string[];
};
export type VerificationResult = {
  status: "ok";
  authority: "metadata_update_authority" | "collection_authority";
  packageName: string;
  versionCode: number;
  versionName: string;
  listingMint: string;
  apkSha256: string;
  certificateSha256: string;
  verifiedListing?: true;
  listingName?: string;
  listing?: StoreListing;
} | { status: "not_authority" | "not_listed" | "ambiguous" | "unavailable" };

export interface VerificationDependencies {
  secret: string | undefined;
  verify(input: VerificationInput, signal: AbortSignal): Promise<VerificationResult>;
  now?: () => Date;
}

const maxBytes = 1024;
const hex = /^[a-f0-9]{64}$/;
const uuid4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

// Keep this boundary importable in a standalone Node fixture, without the RPC SDK.
export function isMintOrWallet(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 32 || value.length > 44) return false;
  let decoded = 0n;
  for (const char of value) {
    const digit = alphabet.indexOf(char);
    if (digit < 0) return false;
    decoded = decoded * 58n + BigInt(digit);
  }
  const leadingZeros = value.match(/^1*/)?.[0].length ?? 0;
  return leadingZeros + (decoded ? Math.ceil(decoded.toString(16).length / 2) : 0) === 32;
}

export function safeText(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length <= limit &&
    !/[\p{Cc}\p{Cf}<>]|\/\/|\\\\|(?:https?|ftp|data|javascript|mailto|file|ipfs|intent):|www\.|[\p{L}\d-]+\.[\p{L}]{2,}\b/iu.test(value.normalize("NFKC"));
}

function cleanListingName(value: unknown, secret: string): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.normalize("NFKC").replace(/\s+/gu, " ").trim();
  if (!name || !safeText(name, 100) || /\p{Cs}/u.test(name) || name.includes(secret)) return undefined;
  return name;
}

// Only forward public Store asset links. Do not fetch, resolve or rewrite them.
const storeAsset = /^https:\/\/(?:r2\.)?(?:solanaappstore|solanamobiledappstore)\.com\/[A-Za-z0-9_./-]+$/;
function cleanListing(value: unknown, secret: string): StoreListing | undefined {
  if (!isRecord(value)) return undefined;
  const image = (uri: unknown): uri is string => typeof uri === "string" && uri.length <= 2048 &&
    storeAsset.test(uri) && !uri.includes(secret) && !uri.includes("..") && !/\.apk$/i.test(uri);
  const raw = typeof value.description === "string" ? value.description.trim() : "";
  const description = raw && raw.length <= 10_000 && !raw.includes(secret) &&
    !/[\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(raw) && !/\p{Cc}/u.test(raw.replace(/[\r\n\t]/g, "")) ? raw : null;
  const icon = image(value.icon) ? value.icon : null;
  const banner = image(value.banner) ? value.banner : null;
  const screenshots = Array.isArray(value.screenshots) ? value.screenshots.filter(image).slice(0, 20) : [];
  return description || icon || banner || screenshots.length ? { description, icon, banner, screenshots } : undefined;
}

export function reply(status: number, body: object) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

type RequestFields = Record<string, unknown> & { wallet: string; requestId: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function readInput(request: Request, signal: AbortSignal): Promise<RequestFields | null> {
  const length = request.headers.get("content-length");
  if (!request.body || request.headers.has("content-encoding") ||
    !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get("content-type") ?? "") ||
    (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes))) return null;

  const reader = request.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const bytes = new Uint8Array(maxBytes);
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > maxBytes) {
        cancel();
        return null;
      }
      bytes.set(value, size);
      size += value.length;
    }
    if (length !== null && Number(length) !== size) return null;
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
    // Neither keys nor values can contain colons. Reject duplicate keys before JSON.parse loses them.
    const input: unknown = JSON.parse(raw);
    if (!isRecord(input) ||
      raw.split(":").length !== Object.keys(input).length + 1 ||
      !Object.hasOwn(input, "wallet") || !isMintOrWallet(input.wallet) ||
      !Object.hasOwn(input, "requestId") || typeof input.requestId !== "string" || !uuid4.test(input.requestId)) return null;
    return { ...input, wallet: input.wallet, requestId: input.requestId };
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

export async function handleSeekerHubRequest(
  request: Request, secret: string | undefined,
  run: (input: RequestFields, signal: AbortSignal, secret: string) => Promise<Response>
): Promise<Response> {
  const unavailable = () => reply(503, { code: "UNAVAILABLE" });
  if (!secret || !hex.test(secret)) return unavailable();
  const auth = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) return reply(401, { code: "UNAUTHORIZED" });
  const url = new URL(request.url);
  if (request.method !== "POST" || url.protocol !== "https:" || url.search) return reply(400, { code: "BAD_REQUEST" });

  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, request.signal]);
  const timer = setTimeout(() => controller.abort(), 55_000);
  try {
    signal.throwIfAborted();
    const input = await readInput(request, signal).catch(() => null);
    signal.throwIfAborted();
    if (!input) return reply(400, { code: "BAD_REQUEST" });
    const aborted = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(new Error("VERIFICATION_ABORTED")), { once: true });
    });
    const response = await Promise.race([run(input, signal, secret), aborted]);
    signal.throwIfAborted();
    return response;
  } catch {
    return unavailable();
  } finally {
    clearTimeout(timer);
  }
}

export function handleSeekerHubVerify(request: Request, deps: VerificationDependencies): Promise<Response> {
  return handleSeekerHubRequest(request, deps.secret, async (fields, signal, secret) => {
    if (Object.keys(fields).length !== 3 || !Object.hasOwn(fields, "appMint") || !isMintOrWallet(fields.appMint)) {
      return reply(400, { code: "BAD_REQUEST" });
    }
    const input = Object.freeze({ appMint: fields.appMint, wallet: fields.wallet, requestId: fields.requestId });
    const result = await deps.verify(input, signal);
    signal.throwIfAborted();
    const unavailable = () => reply(503, { code: "UNAVAILABLE" });
    switch (result.status) {
      case "not_authority": return reply(403, { code: "NOT_AUTHORITY" });
      case "not_listed": return reply(404, { code: "NOT_LISTED" });
      case "ambiguous": return reply(409, { code: "AMBIGUOUS" });
      case "ok": {
        const { authority, packageName, versionName, versionCode, listingMint, apkSha256, certificateSha256 } = result;
        if ((authority !== "metadata_update_authority" && authority !== "collection_authority") ||
          typeof packageName !== "string" || packageName.length > 255 ||
          !/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName) ||
          !Number.isInteger(versionCode) || versionCode < 1 || versionCode > 2147483647 ||
          typeof versionName !== "string" || !versionName.trim() || versionName.length > 128 ||
          /:\/\/|[\r\n]/.test(versionName) || !isMintOrWallet(listingMint) ||
          typeof apkSha256 !== "string" || !hex.test(apkSha256) ||
          typeof certificateSha256 !== "string" || !hex.test(certificateSha256) ||
          [packageName, versionName, apkSha256, certificateSha256].some(value => value.includes(secret))) return unavailable();
        const verified = Object.hasOwn(result, "verifiedListing") && result.verifiedListing === true;
        const listingName = Object.hasOwn(result, "listingName")
          ? cleanListingName(result.listingName, secret) : undefined;
        const listing = Object.hasOwn(result, "listing") ? cleanListing(result.listing, secret) : undefined;
        return reply(200, {
          protocol: 1, ...input, checkedAt: (deps.now?.() ?? new Date()).toISOString(),
          authority, packageName, versionCode, versionName, listingMint, apkSha256, certificateSha256,
          ...(verified ? { verifiedListing: true } : {}),
          ...(listingName ? { listingName } : {}),
          ...(listing ? { listing } : {})
        });
      }
      default: return unavailable();
    }
  });
}

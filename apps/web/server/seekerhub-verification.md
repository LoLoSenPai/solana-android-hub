# SeekerHub verification (server only, protocol 1)

Disabled unless `SEEKERHUB_VERIFICATION_ENABLED=true` and
`SEEKERHUB_VERIFICATION_SECRET` is configured (dedicated 32 random bytes as
64 lowercase hex characters). Reads use the server's existing `HELIUS_API_KEY`.
Never expose these variables to clients. No database or publisher session.

Both features are off in the root `.env.example` and `.env.production.example`.
Provide values to the **web server process** at runtime. Turbo passes the
dedicated secret only to `@hub/web#dev`, not to shared builds or mobile tasks.
For a deployed server, inject it separately at runtime on both services.
Never use `NEXT_PUBLIC_`, `EXPO_PUBLIC_`, Next's `env` config or Expo extras.
Leave the secret blank when verification is disabled.

Local navigation and verification are independent. For a loopback bridge,
set `APP_ENV=local` and match `SEEKERHUB_LOCAL_PORT` to SeekerHub before
enabling `SEEKERHUB_BRIDGE_ENABLED`; a missing port selects the public origin.
This does not relax HTTPS for verify/discover or redirect their provider reads.
Keep both switches off for offline fixtures.

HTTPS POST `/api/v1/integrations/seekerhub/verify` with
`Authorization: Bearer <SEEKERHUB_VERIFICATION_SECRET>`, `Content-Type: application/json`
and exactly `{appMint, wallet, requestId}` (two base58 Solana addresses and a UUID v4).
The bearer authenticates a service, **not possession of the wallet**.

The verifier returns 200 with `verifiedListing: true` only after all technical
checks below. Require that literal flag and separate wallet authentication
before linking. Never grant ownership on a legacy 200 without the flag.
Failure is not a candidate or a request for manual review. No admin, registry,
Guardian, distribution, consent or database operations occur here.

Only 403 `NOT_AUTHORITY` (explicit verifier rejection) and 404 `NOT_LISTED`
(absent package in a complete fresh consumer catalogue) are negative decisions.
Never interpret 400, 401, 409 or 503 as loss. All responses are `no-store`.

Limits: 1 KiB request, 32 discovered releases, 512 KiB per JSON metadata document,
two active verifications per process, 55 s response deadline. Already started
provider reads can finish after timeout; a timed-out request starts no new stages.
No persistent storage or distributed rate limiter.

## Listing identity (protocol 1, phase 9)

1. Verify finalized App collection authority (update authority or collection
   delegation), including any verified parent collection. Read the App JSON
   schema version and package; reject any conflicting creator address.
2. Require the complete consumer `explore` index (under five minutes old), then
   re-read the exact package and versionCode from the consumer page without
   the Next display cache. Never use a detail-only or portal record as publication.
3. Require an unburnt, uncompressed Release with finalized immutable NFT evidence,
   verified membership of this App, the wallet as update authority and matching
   publishing schema, package and versionCode. Ignore other versions, including
   pending updates. The Release JSON need not contain presentation or APK data.
4. Require the matching Release JSON to declare exactly one entry in
   `properties.creators`, with the wallet address and numeric `share: 100`.
   Both App (`/m/...`) and Release (`/a/<id>.json`) documents must come directly
   from HTTPS on `r2.solanamobiledappstore.com` or `r2.solanaappstore.com`.
   No credentials, port, query, fragment, third-party origin or redirect.
   The hardened reader rejects redirects before the next DNS lookup for verify
   only. A missing/incompatible declaration cannot qualify a Release. No
   qualifying Release yields 409, or 503 if reads were incomplete.

**Trust boundary:** this is a portal-hosted creator declaration, **not** a
cryptographic Store attestation. The consumer selection supplies no confirmed
publisher wallet, App mint or Release mint. Reusing the real creator's document
with another wallet fails, as does a copy on an unrelated host. This policy
assumes the portal controls issuance of these documents; HTTPS alone does not
prove that a hosted declaration was approved for the exact mint. A same-version
pending NFT cannot be distinguished from the published mint by this feed.
Never infer the latest edit from hashes, certificate fingerprints, names,
URLs, images or Dapport consent.
See the [publishing specification](https://github.com/solana-mobile/dapp-publishing/blob/main/publishing-spec/SPEC.md)
and [portal publication flow](https://docs.solanamobile.com/dapp-store/publishing-cli).

`listingMint` is a deterministic
protocol-1 witness (first valid mint in base58 lexical order), **not** the
identity of the latest edit. A same-version pending edit cannot supply the
display or change the technical Store fields. Do not treat this mint as
the published revision or use it to fetch presentation. Version name and
both SHA-256 values come from the live Store row only. They are compatibility
fields, not proof of signing, file comparisons, or download permission.

## Public presentation

`listingName` uses only the visible release's displayName (normalized and
filtered, 100 UTF-16 units maximum). `listing` uses its description (plain
text, not HTML, at most 10,000 UTF-16 units), icon, banner and ordered screenshots
(up to 20). Only HTTPS Store asset links on solanaappstore.com or
solanamobiledappstore.com and their r2 subdomains are forwarded. No media or
install file is downloaded. Other origins are omitted, not verification failures.
Never use either field as identity evidence.

On a failed rich query discard partial data and retry only the technical
selection (`seekerHubCore`). If no presentation survives, omit `listing`
entirely: consumers must preserve their previous snapshot. Missing individual
images or description are null, missing screenshots are an empty array.
No NFT copy, media or install manifest is substituted. For Seeker Quiet #14
two Release NFTs can have different media; the consumer row is the only
source for the visible listing.

## Local contract fixture

Import `handleSeekerHubVerify(request, { secret, verify, now? })` directly from
`apps/web/server/seekerhub-handler.ts` (Node with TypeScript stripping).
Use a synthetic HTTPS Request and a fixture-only secret. No Next or env loader required.
`verify({ appMint, wallet, requestId }, signal)` returns a promise resolving to:

- `{ status: "ok", authority, packageName, versionCode, versionName, listingMint, apkSha256, certificateSha256, verifiedListing?: true, listingName?: string, listing?: { description: string | null, icon: string | null, banner: string | null, screenshots: string[] } }`
- `{ status: "not_authority" | "not_listed" | "ambiguous" | "unavailable" }`

The handler drops status, echoes the input, adds `protocol: 1` and UTC `checkedAt`
from `now(): Date` (default: current time). See `../tests/seekerhub-handler.test.ts`
for sample addresses, headers and the exact success envelope.

## Advisory discovery (server to server only)

HTTPS POST `/api/v1/integrations/seekerhub/discover` uses the same activation,
bearer, JSON and timeout rules. Unlike verify, it requires `protocol: 1` alongside
`requestId` and `wallet`. Optional `appMint` bypasses wallet search entirely.
Import `handleSeekerHubDiscover(request, { secret, discover })` from
`seekerhub-discovery-handler.ts` for offline fixtures. The callback receives
`(input, signal)` and returns `{ partial, apps }`. HTTP 200 adds only
`protocol`, `requestId` and `wallet`. Each app contains only `appMint`,
`packageName`, `name` and nullable `description`. Errors: 400, 401 or 503.

At most one authority page and one owner page, 20 distinct mint checks and
20 suggestions. No new candidate starts after 40 s. Both endpoints share two
active reader slots per process. Truncation or incomplete reads set `partial`;
unavailability is not an authoritative empty list. A missing or unauthorized
manual mint may return an empty list. Even a complete scan of indexed hints
is not proof of absence. Authority is checked against finalized accounts;
there is no Store, release, media, download or consent check. Never bind or
activate an app based on discovery alone. The discovery schema ignores the
App NFT image; a missing icon does not prevent wallet or direct mint search.

## Optional public navigation (separate from verification)

Disabled unless `SEEKERHUB_BRIDGE_ENABLED=true`. The two GET endpoints take
only `appMint` and `packageName`, never the verification secret, a wallet or
publisher credentials. Responses are not cached.

- `/api/v1/integrations/seekerhub/page` looks up the public Live ID on
  SeekerHub. Public listings and Android show feedback only for a valid ID.
  The studio can also start setup for a missing or private page. Only the
  signed-in builder can resolve their private association on SeekerHub.
  Requires SeekerHub's `DAPPORT_BRIDGE_ENABLED`, Store import and Explore.
  With `APP_ENV=local` only, `SEEKERHUB_LOCAL_PORT` allows a loopback web
  pilot. Android accepts the official SeekerHub origin only.
- `/api/v1/integrations/seekerhub/listing` returns the public slug and app
  identity only for an exact match in the approved catalogue, never a
  preview or an APK. Consent is checked independently of feedback access.

Run the web tests matching `seekerhub` without any live services. To also
exercise the catalogue SQL, set `REVIEW_DAPPORT_LISTING=true` only with a
disposable loopback PostgreSQL fixture, one valid mint in
`ALLOWED_PREVIEW_APP_MINTS`, package `com.lololabs.hubfixture`, slug
`hub-install-fixture`, active local consent and a published, validated,
officially approved synthetic release. Set `REVIEW_DAPPORT_WITHDRAWN=true`
for a second run after withdrawing consent on that fixture.

import { catalogCategorySchema, projectHandle, requestCandidatesPath } from "@hub/api-client";
import { z } from "zod";
import { storeIcon } from "./store-icon";

export class RequestError extends Error {}

export const requestKey = "dapport.appRequests.v1";

const savedApp = z.object({ packageName: z.string().min(1), name: z.string().min(1) });
const savedRequests = z.object({
  visitorId: z.uuid(),
  updates: z.boolean(),
  items: z.array(savedApp)
});
const candidate = savedApp.extend({
  xHandle: z.unknown().transform(projectHandle).optional(),
  iconUrl: z.unknown().transform(storeIcon).optional(),
  publisher: z.string().nullable(),
  category: catalogCategorySchema.nullish(),
  count: z.number().int().nonnegative()
});
const results = z.object({
  items: z.array(candidate),
  nextOffset: z.number().int().positive().nullable().default(null)
});
const receipt = z.object({ count: z.number().int().nonnegative(), requested: z.boolean() });

export type SavedRequests = z.infer<typeof savedRequests>;
export type SavedApp = z.infer<typeof savedApp>;
export type Candidate = z.infer<typeof candidate>;

export function readRequests(): SavedRequests | null {
  try {
    const raw = localStorage.getItem(requestKey);
    return raw ? savedRequests.parse(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function storeRequests(value: SavedRequests) {
  try {
    localStorage.setItem(requestKey, JSON.stringify(value));
  } catch {
    throw new RequestError("Allow storage in this browser to manage your requests.");
  }
}

export function setRequested(saved: SavedRequests, app: SavedApp, requested: boolean): SavedRequests {
  const items = saved.items.filter(item => item.packageName !== app.packageName);
  if (requested) items.push({ packageName: app.packageName, name: app.name });
  return { ...saved, items };
}

function requestError(status: number) {
  if (status === 409) return "This app is now available. Reload the catalogue to see it.";
  if (status === 404) return "This app is no longer open for requests.";
  if (status === 429) return "Too many requests. Please try again later.";
  return "Couldn’t reach app requests. Please try again.";
}

export async function fetchCandidates(input: NonNullable<Parameters<typeof requestCandidatesPath>[0]>, signal: AbortSignal) {
  const response = await fetch(requestCandidatesPath(input), { signal, cache: "no-store" });
  if (!response.ok) throw new RequestError(requestError(response.status));
  const page = results.parse(await response.json());
  if (input.category && input.category !== "all") {
    page.items = page.items.filter(item => item.category === input.category);
  }
  return page;
}

export async function shareInvitation(text: string) {
  if (navigator.share) {
    try {
      await navigator.share({ text });
      return "shared";
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return "cancelled";
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return "copied";
  } catch {
    return "manual";
  }
}

export async function submitRequest(app: SavedApp, requested: boolean) {
  const previous = readRequests();
  if (!previous && !requested) throw new RequestError("This browser no longer has the original request ID.");
  const saved = previous ?? { visitorId: crypto.randomUUID(), updates: true, items: [] };
  // Persist the ID first so retrying after a network interruption is idempotent.
  storeRequests(saved);
  const response = await fetch("/api/v1/requests", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ visitorId: saved.visitorId, packageName: app.packageName, requested })
  });
  if (!response.ok) throw new RequestError(requestError(response.status));
  const result = receipt.parse(await response.json());
  const current = readRequests();
  const next = setRequested(current?.visitorId === saved.visitorId ? current : saved, app, result.requested);
  storeRequests(next);
  return { ...result, next };
}

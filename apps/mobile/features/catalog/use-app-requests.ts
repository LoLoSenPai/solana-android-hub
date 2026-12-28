import { requestCandidatesPath } from "@hub/api-client";
import { useEffect, useSyncExternalStore } from "react";
import { Alert } from "react-native";
import { listRequests, requestVisitorId, saveRequests } from "@/storage/database";
import { hubOrigin } from "./api";
import { requestedPackages } from "./requests";

// Catalogue and category screens stay mounted together. Keep one writer for the
// SQLite list, even if a request completes after the user navigates back.
type RequestState = {
  following: string[] | null;
  busy: string | null;
  failed: boolean;
  latestChange?: { packageName: string; count: number };
};
let state: RequestState = { following: null, busy: null, failed: false };
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function update(changes: Partial<RequestState>) {
  state = { ...state, ...changes };
  for (const listener of listeners) listener();
}

let loading = false;
async function load() {
  if (state.following || loading) return;
  loading = true;
  update({ failed: false });
  try {
    update({ following: await listRequests() });
  } catch {
    update({ failed: true });
  } finally {
    loading = false;
  }
}

async function toggle(packageName: string) {
  if (state.busy || !state.following) return;
  const following = state.following;
  const requested = !following.includes(packageName);
  update({ busy: packageName });
  try {
    const response = await fetch(hubOrigin + requestCandidatesPath(), {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ packageName, visitorId: await requestVisitorId(), requested })
    });
    if (!response.ok) throw new Error();
    const result: unknown = await response.json();
    if (!result || typeof result !== "object" || !("requested" in result) || result.requested !== requested
      || !("count" in result) || typeof result.count !== "number" || !Number.isSafeInteger(result.count)
      || result.count < 0) throw new Error();
    const next = requestedPackages(following, packageName, requested);
    await saveRequests(next);
    update({ following: next, latestChange: { packageName, count: result.count } });
  } catch {
    Alert.alert("Couldn’t save your request", "Please try again later.");
  } finally {
    update({ busy: null });
  }
}

export function useAppRequests() {
  const snapshot = useSyncExternalStore(subscribe, () => state);
  useEffect(() => { void load(); }, []);
  return { ...snapshot, toggle, retry: load };
}

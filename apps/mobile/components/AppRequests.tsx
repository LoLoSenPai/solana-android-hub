import type { CatalogAppDto } from "@hub/api-client";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { hubOrigin } from "@/features/catalog/api";
import { parseRequests, requestedPackages, type RequestItem } from "@/features/catalog/requests";
import { listRequests, requestVisitorId, saveRequests } from "@/storage/database";
import { AppCard } from "./AppCard";
import { localStatusForApp } from "@/features/catalog/discovery";
import type { LocalInstallRecord } from "@/storage/database";

const endpoint = `${hubOrigin}/api/v1/requests`;

export function AppRequests({ query, apps, installed }: {
  query: string;
  apps: readonly CatalogAppDto[];
  installed: ReadonlyMap<string, LocalInstallRecord>;
}) {
  const [following, setFollowing] = useState<string[]>([]);
  const [items, setItems] = useState<RequestItem[]>([]);
  const [busy, setBusy] = useState<string>();
  const [message, setMessage] = useState("");
  const term = query.trim();
  useEffect(() => {
    void listRequests().then(setFollowing).catch(() => undefined);
  }, []);
  useEffect(() => {
    setItems([]);
    setMessage("");
    if (term && (term.length < 2 || term.length > 255)) return;
    const controller = new AbortController();
    async function loadRequests() {
      try {
        const response = await fetch(term ? `${endpoint}?q=${encodeURIComponent(term)}` : endpoint, { signal: controller.signal });
        if (!response.ok) return;
        const data: unknown = await response.json();
        if (!controller.signal.aborted) setItems(parseRequests(data));
      } catch {
        // The catalogue is usable independently of the discovery service.
      }
    }
    const timer = setTimeout(() => void loadRequests(), 420);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [term]);

  async function toggle(packageName: string) {
    if (busy) return;
    setBusy(packageName);
    setMessage("");
    try {
      const requested = !following.includes(packageName);
      const response = await fetch(endpoint, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ packageName, visitorId: await requestVisitorId(), requested })
      });
      if (!response.ok) throw new Error();
      const result: unknown = await response.json();
      if (!result || typeof result !== "object" || !("requested" in result) || result.requested !== requested
        || !("count" in result) || typeof result.count !== "number" || !Number.isSafeInteger(result.count)
        || result.count < 0) throw new Error();
      const count = result.count;
      const next = requestedPackages(following, packageName, requested);
      await saveRequests(next);
      setFollowing(next);
      setItems((rows) => rows.map((row) => row.packageName === packageName ? { ...row, count } : row));
    } catch {
      setMessage("Couldn’t save your request. Please try again later.");
    } finally {
      setBusy(undefined);
    }
  }

  const available = term ? [] : apps.filter((app) => following.includes(app.latestRelease.packageName));
  const suggestions = items.filter((item) => !apps.some((app) => app.latestRelease.packageName === item.packageName));
  return <>
    {available.length > 0 && <View className="mt-5">
      <Text className="mb-3 text-xl font-bold text-ink">Now available · Your requests</Text>
      {available.map((app) => <View key={app.id}>
        <AppCard app={app} localStatus={localStatusForApp(app, installed)} />
        <Pressable onPress={() => void toggle(app.latestRelease.packageName)} accessibilityRole="button" className="self-end py-3">
          <Text className="text-sm text-muted">Dismiss request</Text>
        </Pressable>
      </View>)}
    </View>}
    {suggestions.length > 0 && <View className="mt-6">
      <Text className="text-xl font-bold text-ink">{term ? "Request an app" : "Most requested"}</Text>
      <Text className="mb-2 mt-1 text-sm leading-5 text-muted">Not available on Dapport yet. Follow an app to see it here when its publisher joins.</Text>
      {suggestions.map((item) => {
        const active = following.includes(item.packageName);
        return <View key={item.packageName} className="flex-row items-center gap-3 border-b border-line py-3">
          <View className="flex-1">
            <Text className="font-bold text-ink" numberOfLines={2}>{item.name}</Text>
            <Text className="mt-1 text-sm text-muted" numberOfLines={2}>{item.publisher || item.packageName} · {item.count} {item.count === 1 ? "request" : "requests"}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityState={{ selected: active, disabled: !!busy }}
            accessibilityLabel={`${active ? "Cancel request for" : "Request"} ${item.name}`}
            disabled={!!busy} onPress={() => void toggle(item.packageName)} className="min-h-12 justify-center rounded-full bg-surface px-4">
            <Text className="font-bold text-ink">{busy === item.packageName ? "Saving…" : active ? "Requested ✓" : "Request"}</Text>
          </Pressable>
        </View>;
      })}
    </View>}
    {!term && following.some((name) => !available.some((app) => app.latestRelease.packageName === name)) && (
      <View className="mt-6">
        <Text className="mb-1 text-xl font-bold text-ink">Following on this device</Text>
        {following.filter((name) => !available.some((app) => app.latestRelease.packageName === name)).map((name) => (
          <View key={name} className="flex-row items-center gap-3">
            <Text className="flex-1 text-muted" numberOfLines={2}>{name}</Text>
            <Pressable disabled={!!busy} accessibilityLabel={`Cancel request for ${name}`} accessibilityRole="button"
              onPress={() => void toggle(name)} className="min-h-12 justify-center">
              <Text className="font-bold text-ink">Remove</Text>
            </Pressable>
          </View>
        ))}
      </View>
    )}
    {!!message && <Text accessibilityLiveRegion="polite" className="mt-3 text-sm text-muted">{message}</Text>}
  </>;
}

import { developerInvite, requestCandidatesPath, xInviteUrl, type CatalogAppDto } from "@hub/api-client";
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Linking, Pressable, Share, Text, View } from "react-native";
import { hubOrigin, publicWebsiteOrigin } from "@/features/catalog/api";
import { localStatusForApp, type BrowseCategory } from "@/features/catalog/discovery";
import { nextRequestOffset, parseRequests, requestSuggestions, type RequestItem } from "@/features/catalog/requests";
import { useAppRequests } from "@/features/catalog/use-app-requests";
import type { LocalInstallRecord } from "@/storage/database";
import { AppArtwork } from "./AppArtwork";
import { AppCard } from "./AppCard";
import { HubSymbol } from "./HubSymbol";

const previewSize = 5;

interface AppRequestsProps {
  query: string;
  category?: BrowseCategory;
  apps: readonly CatalogAppDto[];
  installed: ReadonlyMap<string, LocalInstallRecord>;
}

export function AppRequests({ query, category, apps, installed }: AppRequestsProps) {
  const requests = useAppRequests();
  const { following, busy, toggle, failed, retry } = requests;
  const term = query.trim();
  const saved = !term && !category && following ? following : [];
  const packages = apps.map((app) => app.latestRelease.packageName);
  const available = apps.filter((app) => saved.includes(app.latestRelease.packageName));
  const pending = saved.filter((name) => !packages.includes(name));

  return <>
    {failed && <Pressable accessibilityRole="button" className="mt-4 min-h-12 justify-center" onPress={() => void retry()}>
      <Text className="text-sm text-mint">Couldn’t load your requests. Tap to retry.</Text>
    </Pressable>}
    {available.length > 0 && <View className="mt-5">
      <Text accessibilityRole="header" className="mb-3 text-xl font-bold text-ink">Now available · Your requests</Text>
      {available.map((app) => <View key={app.id}>
        <AppCard app={app} localStatus={localStatusForApp(app, installed)} />
        <Pressable disabled={!!busy} onPress={() => void toggle(app.latestRelease.packageName)}
          accessibilityLabel={`Dismiss request for ${app.name}`} accessibilityRole="button" className="min-h-12 self-end justify-center">
          <Text className="text-sm text-muted">Dismiss request</Text>
        </Pressable>
      </View>)}
    </View>}
    {pending.length > 0 && <View className="mt-6">
      <Text accessibilityRole="header" className="mb-1 text-xl font-bold text-ink">Following on this device</Text>
      {pending.map((name) => (
        <View key={name} className="flex-row items-center gap-3">
          <Text className="flex-1 text-muted" numberOfLines={2}>{name}</Text>
          <Pressable disabled={!!busy} accessibilityLabel={`Cancel request for ${name}`} accessibilityRole="button"
            onPress={() => void toggle(name)} className="min-h-12 justify-center">
            <Text className="font-bold text-ink">{busy === name ? "Saving…" : "Remove"}</Text>
          </Pressable>
        </View>
      ))}
    </View>}
    {(!term || (term.length >= 2 && term.length <= 255 && !/\p{Cc}/u.test(term))) && (
      <Suggestions key={`${category}:${term}`} category={category ?? "all"} term={term} packages={packages} requests={requests} />
    )}
  </>;
}

function Suggestions({ category, term, packages, requests }: {
  category: BrowseCategory;
  term: string;
  packages: string[];
  requests: ReturnType<typeof useAppRequests>;
}) {
  const [items, setItems] = useState<RequestItem[]>([]);
  const [limit, setLimit] = useState(previewSize);
  const [offset, setOffset] = useState(0);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const { busy, following, toggle, latestChange } = requests;

  useEffect(() => {
    if (latestChange) setItems((rows) => rows.map((row) =>
      row.packageName === latestChange.packageName ? { ...row, count: latestChange.count } : row));
  }, [latestChange]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const path = requestCandidatesPath({ query: term, category, browse: true, offset });
        const response = await fetch(hubOrigin + path, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const data: unknown = await response.json();
        if (controller.signal.aborted) return;
        const page = parseRequests(data, category);
        setItems((previous) => [...previous, ...page]);
        setNextOffset(nextRequestOffset(data, offset));
        setStatus("ready");
      } catch {
        if (!controller.signal.aborted) setStatus("error");
      }
    }
    const timer = setTimeout(() => void load(), term && !offset ? 350 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [term, category, offset, attempt]);

  const suggestions = requestSuggestions(items, packages);
  const more = suggestions.length > limit || nextOffset !== null;

  function showMore() {
    if (suggestions.length <= limit && nextOffset !== null) {
      setStatus("loading");
      setOffset(nextOffset);
    }
    setLimit((value) => value + previewSize);
  }

  if (!suggestions.length && !more && status === "ready") return null;
  return <View className="mt-6 border-t border-line pt-5">
    <Text accessibilityRole="header" className="text-xl font-bold text-ink">Apps to request</Text>
    <Text className="mb-2 mt-1 text-sm leading-5 text-muted">These apps aren’t on Dapport yet. Request one to follow it here.</Text>
    {suggestions.slice(0, limit).map((item) => {
      const active = following?.includes(item.packageName) ?? false;
      const draft = active ? xInviteUrl(publicWebsiteOrigin, item) : undefined;
      const disabled = !!busy || !following;
      const saving = busy === item.packageName;
      return <View key={item.packageName} className="border-b border-line py-3">
        <View className="flex-row items-center gap-3">
          <AppArtwork app={{ iconUrl: item.iconUrl ?? null }} size={46} radius={14} />
          <View className="min-w-0 flex-1">
            <Text className="font-bold text-ink" numberOfLines={2}>{item.name}</Text>
            <Text className="mt-0.5 text-sm text-muted" numberOfLines={1}>{item.publisher || item.packageName}</Text>
            {item.count > 0 && <Text className="mt-0.5 text-xs text-muted">{item.count} {item.count === 1 ? "request" : "requests"}</Text>}
          </View>
          <Pressable accessibilityRole="button" accessibilityState={{ selected: active, disabled, busy: saving }}
            accessibilityLabel={`${active ? "Cancel request for" : "Request"} ${item.name}`}
            disabled={disabled} onPress={() => void toggle(item.packageName)}
            className={active ? "min-h-12 justify-center rounded-full bg-surface px-3" : "min-h-12 justify-center rounded-full border border-line bg-surface px-3 active:bg-raised"}>
            <Text className={active ? "text-sm font-bold text-muted" : "text-sm font-bold text-mint"}>
              {saving ? "Saving…" : active ? "Remove" : "Request"}
            </Text>
          </Pressable>
        </View>
        {active && <View className="mt-1 flex-row flex-wrap items-center justify-between">
          {draft ? <Pressable accessibilityRole="link" accessibilityHint="Open a draft with the suggested account from Seeker Tracker"
            className="min-h-12 justify-center rounded-full pr-2 active:bg-raised"
            onPress={() => void Linking.openURL(draft).catch(() => Alert.alert("Couldn’t open X", "Your request is saved. You can still share an invitation."))}>
            <Text className="text-sm font-bold text-mint">Mention @{item.xHandle} on X</Text>
          </Pressable> : <Text accessibilityLiveRegion="polite" className="text-sm font-semibold text-muted">Requested</Text>}
          <Pressable accessibilityRole="button" accessibilityLabel={`Invite developer of ${item.name}`}
            accessibilityHint="Opens the share sheet with a message for the developer"
            className="min-h-12 flex-row items-center gap-2 rounded-full px-3 active:bg-raised"
            onPress={() => void Share.share({ title: "Invite developer", message: developerInvite(publicWebsiteOrigin, item) })
              .catch(() => Alert.alert("Sharing unavailable", "Your request is saved. Try sharing again later."))}>
            <HubSymbol name="share" size={17} color="#77A7FF" />
            <Text className="text-sm font-bold text-mint">{draft ? "Share invite" : "Invite developer"}</Text>
          </Pressable>
        </View>}
      </View>;
    })}
    {status === "loading" && <ActivityIndicator accessibilityLabel="Loading suggestions" className="my-4" color="#77A7FF" />}
    {status === "error" && (
      <Pressable accessibilityRole="button" className="min-h-12 justify-center" onPress={() => {
        setStatus("loading");
        setAttempt((value) => value + 1);
      }}>
        <Text className="text-sm text-mint">Couldn’t load suggestions. Tap to retry.</Text>
      </Pressable>
    )}
    {status === "ready" && more && (
      <Pressable accessibilityRole="button" accessibilityLabel="Show more apps to request"
        className="mt-2 min-h-12 flex-row items-center justify-center gap-2 rounded-full active:bg-raised" onPress={showMore}>
        <Text className="font-semibold text-mint">Show more</Text>
        <HubSymbol name="keyboard_arrow_down" size={18} color="#77A7FF" />
      </Pressable>
    )}
  </View>;
}

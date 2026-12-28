import type { CatalogAppDto } from "@hub/api-client";
import { Link } from "expo-router";
import { FlatList, Pressable, Text, View } from "react-native";
import { formatCategory } from "@/features/catalog/discovery";
import type { RequestItem } from "@/features/catalog/requests";
import type { LocalInstallRecord } from "@/storage/database";
import { AppArtwork } from "./AppArtwork";
import { HubSymbol } from "./HubSymbol";

type Installed = ReadonlyMap<string, LocalInstallRecord>;
type Heading = { title: string; action?: string; onPress?: () => void };

export function DiscoverHeader({ title, action, onPress }: Heading) {
  return (
    <View className="mb-2 mt-4 min-h-12 flex-row flex-wrap items-center justify-between gap-x-2">
      <Text accessibilityRole="header" className="text-[22px] font-bold tracking-[-0.5px] text-ink">{title}</Text>
      {action && onPress && (
        <Pressable accessibilityRole="button" accessibilityLabel={`${action}, ${title}`}
          className="min-h-12 flex-row items-center active:opacity-75" onPress={onPress}>
          <Text className="text-sm font-semibold text-mint">{action}</Text>
          <HubSymbol name="chevron_right" size={18} color="#77A7FF" />
        </Pressable>
      )}
    </View>
  );
}

export function AvailableUpdates({ apps, installed, onOpenLibrary }: {
  apps: readonly CatalogAppDto[];
  installed: Installed;
  onOpenLibrary: () => void;
}) {
  if (!apps.length) return null;
  return <>
    <DiscoverHeader title="Updates available" action="Library" onPress={onOpenLibrary} />
    <View className="rounded-[22px] border border-line bg-surface px-3">
      {apps.slice(0, 3).map((app, index) => {
        const from = installed.get(app.latestRelease.packageName)?.versionName;
        const to = app.latestRelease.versionName;
        return (
          <Link key={app.id} href={{ pathname: "/apps/[slug]", params: { slug: app.slug } }} asChild>
            <Pressable accessibilityRole="button" accessibilityLabel={`Update ${app.name} to version ${to}`}
              className="flex-row items-center gap-3 py-3 active:opacity-75"
              style={index > 0 ? { borderTopWidth: 1, borderTopColor: "#26384D" } : undefined}>
              <AppArtwork app={app} size={48} radius={14} />
              <View className="min-w-0 flex-1">
                <Text numberOfLines={1} className="text-base font-bold text-ink">{app.name}</Text>
                <Text numberOfLines={1} className="mt-0.5 text-sm text-muted">
                  {from && from !== to ? `${from} → ${to}` : `Version ${to}`}
                </Text>
              </View>
              <Text className="rounded-full bg-mint px-3 py-2 text-sm font-bold text-canvas">Update</Text>
            </Pressable>
          </Link>
        );
      })}
      {apps.length > 3 && (
        <Pressable accessibilityRole="button" onPress={onOpenLibrary} className="min-h-12 items-center justify-center">
          <Text className="text-sm font-semibold text-mint">See all {apps.length} updates in Library</Text>
        </Pressable>
      )}
    </View>
  </>;
}

export function AppShelf({ apps, installed, detail, ...heading }: Heading & {
  apps: readonly CatalogAppDto[];
  installed: Installed;
  detail: "category" | "release" | "requested";
}) {
  if (!apps.length) return null;
  return <>
    <DiscoverHeader {...heading} />
    <FlatList
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginHorizontal: -16 }}
      contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}
      data={apps}
      initialNumToRender={5}
      keyExtractor={(app) => app.id}
      renderItem={({ item: app }) => {
        const label = installed.has(app.latestRelease.packageName) ? "Installed"
          : detail === "requested" ? "Now available"
          : detail === "release" ? `v${app.latestRelease.versionName}` : formatCategory(app.category);
        return (
          <Link href={{ pathname: "/apps/[slug]", params: { slug: app.slug } }} asChild>
            <Pressable accessibilityRole="button" accessibilityLabel={`${app.name}, ${label}`}
              className="w-[100px] items-center active:opacity-75">
              <AppArtwork app={app} size={84} radius={22} />
              <Text numberOfLines={2} className="mt-2 text-center text-sm font-semibold text-ink">{app.name}</Text>
              <Text numberOfLines={1} className={detail === "requested" ? "mt-0.5 text-xs text-mint" : "mt-0.5 text-xs text-muted"}>
                {label}
              </Text>
            </Pressable>
          </Link>
        );
      }}
    />
  </>;
}

export function MostRequested({ items }: { items: readonly RequestItem[] }) {
  if (!items.length) return null;
  return <>
    <DiscoverHeader title="Most requested" />
    <Text className="text-sm leading-5 text-muted">Not on Dapport yet. Choose an app to request it.</Text>
    {items.map((item) => {
      const count = `${item.count} ${item.count === 1 ? "request" : "requests"}`;
      return (
        <Link key={item.packageName}
          href={{ pathname: "/categories/[category]", params: { category: "all", q: item.packageName } }} asChild>
          <Pressable accessibilityRole="button" accessibilityLabel={`${item.name}, ${count}`}
            accessibilityHint="Opens request options" className="flex-row items-center gap-3 border-b border-line py-3 active:opacity-75">
            <AppArtwork app={{ iconUrl: item.iconUrl ?? null }} size={46} radius={14} />
            <View className="min-w-0 flex-1">
              <Text className="text-base font-bold text-ink" numberOfLines={2}>{item.name}</Text>
              <Text className="mt-0.5 text-sm text-muted" numberOfLines={1}>{item.publisher || item.packageName}</Text>
            </View>
            <Text className="text-sm font-semibold text-mint">{count}</Text>
            <HubSymbol name="chevron_right" size={18} color="#77A7FF" />
          </Pressable>
        </Link>
      );
    })}
  </>;
}

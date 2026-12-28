import { requestCandidatesPath, type CatalogAppDto } from "@hub/api-client";
import { type Href, useFocusEffect, useRouter } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Image, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import DAPPORT_HERO from "../../assets/dapport-particle-hero-v2.png";
import HUB_ICON from "../../assets/icon.png";
import { AppShelf, AvailableUpdates, DiscoverHeader, MostRequested } from "@/components/DiscoverSections";
import { CategoryTile } from "@/components/category-tile";
import { HubSymbol } from "@/components/HubSymbol";
import { CATEGORY_DEFINITIONS, type BrowseCategory } from "@/features/catalog/discovery";
import { hubOrigin, loadCatalog } from "@/features/catalog/api";
import { discoverHome, mostRequested } from "@/features/catalog/discover-home";
import { parseRequests, type RequestItem } from "@/features/catalog/requests";
import { useAppRequests } from "@/features/catalog/use-app-requests";
import { useInstalledApps } from "@/features/installer/use-installed-apps";

const HOME_CATEGORIES: readonly BrowseCategory[] = CATEGORY_DEFINITIONS
  .filter((category) => category.id !== "all")
  .map((category) => category.id);

export default function DiscoverScreen() {
  const router = useRouter();
  const [apps, setApps] = useState<readonly CatalogAppDto[]>([]);
  const { installedApps, refresh: refreshInstalled } = useInstalledApps();
  const { following, retry: retryFollowing } = useAppRequests();
  const [requests, setRequests] = useState<readonly RequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void loadCatalog().then((catalog) => {
      if (signal.aborted) return;
      setApps(catalog);
      setError(false);
    }).catch(() => {
      if (!signal.aborted) setError(true);
    }).finally(() => {
      if (!signal.aborted) {
        setLoading(false);
        setRefreshing(false);
      }
    });

    // This optional feed must never delay or block the installable catalogue.
    void fetch(hubOrigin + requestCandidatesPath(), { signal })
      .then(async (response) => response.ok ? parseRequests(await response.json()) : [])
      .catch(() => [])
      .then((items) => { if (!signal.aborted) setRequests(items); });
    return () => controller.abort();
  }, [refreshKey]));

  function refresh() {
    setRefreshing(true);
    setRefreshKey((key) => key + 1);
    void refreshInstalled();
    void retryFollowing();
  }

  const installedByPackage = useMemo(
    () => new Map(installedApps.map((app) => [app.packageName, app])),
    [installedApps]
  );
  const home = useMemo(() => discoverHome(apps, installedByPackage, following), [apps, installedByPackage, following]);
  const popular = useMemo(() => mostRequested(requests, apps), [apps, requests]);

  const openCategory = (category: BrowseCategory) => router.push(`/categories/${category}` as Href);

  return (
    <SafeAreaView className="flex-1 bg-canvas" edges={["top"]}>
      <ScrollView
        className="flex-1"
        contentContainerClassName="pb-36"
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor="#77A7FF" />}
      >
        <PortalHero
          onExplore={() => router.push("./catalogue")}
          onSearch={() => router.navigate({ pathname: "./catalogue", params: { focusSearch: "1" } })}
          onSettings={() => router.push("/settings")}
        />

        <View className="-mt-28 px-4">
          {loading ? (
            <View className="items-center rounded-[26px] border border-line bg-surface px-7 py-10">
              <ActivityIndicator color="#77A7FF" />
              <Text className="mt-3 text-sm text-muted">Loading the latest apps…</Text>
            </View>
          ) : error ? (
            <View className="items-center rounded-[26px] border border-line bg-surface px-7 py-10">
              <HubSymbol name="cloud_off" size={34} color="#95A5B7" />
              <Text className="mt-4 text-lg font-bold text-ink">Catalogue temporarily unavailable</Text>
              <Text className="mt-2 text-center leading-5 text-muted">Check your connection, then try again.</Text>
              <Pressable
                accessibilityRole="button"
                className="mt-5 rounded-full border border-line bg-raised px-5 py-3 active:opacity-75"
                disabled={refreshing}
                onPress={refresh}
              >
                <Text className="font-semibold text-ink">Try again</Text>
              </Pressable>
            </View>
          ) : null}
          {!loading && !error && apps.length === 0 ? (
            <View className="items-center rounded-[26px] border border-dashed border-line bg-surface px-7 py-12">
              <HubSymbol name="apps" size={38} color="#95A5B7" />
              <Text className="mt-4 text-lg font-bold text-ink">The catalogue is opening</Text>
              <Text className="mt-2 text-center leading-5 text-muted">Apps appear once their release is confirmed for Seeker and checked by Dapport.</Text>
            </View>
          ) : null}
          {!loading && !error && (
            <>
              <AvailableUpdates apps={home.updates} installed={installedByPackage} onOpenLibrary={() => router.navigate("./my-apps")} />
              <AppShelf title="You asked for it!" apps={home.requested} installed={installedByPackage} detail="requested" />
              <AppShelf title="New on Dapport" apps={home.added} installed={installedByPackage} detail="category"
                action="Catalogue" onPress={() => router.push("./catalogue")} />
              <AppShelf title="Recently updated" apps={home.updated} installed={installedByPackage} detail="release" />
              <AppShelf title="Latest releases" apps={home.latest} installed={installedByPackage} detail="release" />
            </>
          )}
          <DiscoverHeader title="Explore categories" action="See all" onPress={() => openCategory("all")} />
          <View className="flex-row flex-wrap justify-between">
            {HOME_CATEGORIES.map((category) => (
              <CategoryTile key={category} category={category} onPress={() => openCategory(category)} />
            ))}
          </View>
          {!loading && !error && <MostRequested items={popular} />}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function PortalHero({ onExplore, onSearch, onSettings }: { onExplore: () => void; onSearch: () => void; onSettings: () => void }) {
  return (
    <View className="overflow-hidden bg-canvas pb-[168px]">
      <Image
        accessibilityIgnoresInvertColors
        resizeMode="stretch"
        source={DAPPORT_HERO}
        style={{ bottom: 0, height: "100%", left: 0, position: "absolute", right: 0, top: 0, width: "100%" }}
      />

      <View className="px-5 pt-3">
        <View className="flex-row items-center justify-between">
          <View className="flex-1 flex-row items-center">
            <Image source={HUB_ICON} style={{ width: 40, height: 40, borderRadius: 13 }} />
            <Text className="ml-3 flex-1 text-[20px] font-bold text-white">Dapport</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open settings"
            className="h-12 w-12 items-center justify-center rounded-full border border-[#304763] bg-[#07111FCC] active:opacity-75"
            onPress={onSettings}
          >
            <HubSymbol name="settings" size={23} color="#DCE8F7" />
          </Pressable>
        </View>

        <Pressable
          accessibilityRole="button"
          className="mt-3 min-h-[52px] flex-row items-center rounded-[20px] border border-[#304763] bg-[#07111FCC] px-4 py-2 active:opacity-75"
          onPress={onSearch}
        >
          <HubSymbol name="search" size={22} color="#AEBED2" />
          <Text className="ml-3 flex-1 text-base text-[#DCE8F7]">Search apps and games</Text>
        </Pressable>

        <View className="mt-5 max-w-[280px]">
          <Text accessibilityRole="header" className="text-[32px] font-bold leading-[36px] tracking-[-1px] text-white">Solana apps.{"\n"}Any Android.</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Explore the catalogue"
            className="mt-4 min-h-12 self-start flex-row items-center justify-center rounded-full bg-white px-5 py-2 active:opacity-85"
            onPress={onExplore}
          >
            <Text className="shrink font-bold text-[#091018]">Explore the catalogue</Text>
            <HubSymbol name="arrow_forward" size={18} color="#091018" style={{ marginLeft: 8 }} />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

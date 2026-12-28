import { AppInstaller } from "@hub/app-installer";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, AppState, Pressable, ScrollView, Text, View } from "react-native";
import { HubSymbol } from "@/components/HubSymbol";
import { type HubReleaseManifest } from "@/features/hub-update/model";
import { checkForHubUpdate, expectedHubUpdateRelease } from "@/features/hub-update/service";
import { usePackageInstall } from "@/features/installer/use-app-install";
import { getInstallAction } from "@/features/catalog/install-action";
import { InstallProgress } from "@/features/installer/InstallProgress";

type UpdateStage = "checking" | "current" | "permission" | "ready" | "error";

export default function HubUpdateScreen() {
  const [checkStage, setStage] = useState<UpdateStage>("checking");
  const [manifest, setManifest] = useState<HubReleaseManifest | null>(null);
  const [currentVersion, setCurrentVersion] = useState("—");
  const [checkDetail, setDetail] = useState("Checking the latest signed Dapport release…");
  const installation = usePackageInstall(manifest?.packageName);
  const installed = installation.installedPackage;
  const isCurrent = manifest && installed && installed.packageName === manifest.packageName
    && ["current", "newer-installed"].includes(getInstallAction(manifest, installed));
  const showInstallation = checkStage === "ready" && installation.stage !== "idle";
  const stage = isCurrent ? "current" : showInstallation ? installation.stage : checkStage;
  const detail = isCurrent ? `Version ${installed.versionName ?? installed.versionCode} is up to date.`
    : showInstallation || (checkStage === "ready" && installation.detail) ? installation.detail : checkDetail;
  const downloadProgress = installation.fraction;

  const load = useCallback(async () => {
    setStage("checking");
    const result = await checkForHubUpdate({ force: true });
    if (result.status === "disabled") {
      setStage("error");
      setDetail("Integrated Dapport updates are available in production builds.");
      return;
    }
    if (result.status === "error") {
      setStage("error");
      setCurrentVersion(result.current?.versionName ?? result.current?.versionCode ?? "—");
      setDetail(result.message);
      return;
    }
    setCurrentVersion(result.current.versionName ?? result.current.versionCode);
    setManifest(result.manifest);
    if (result.status === "current") {
      setStage("current");
      setDetail(`Version ${result.current.versionName ?? result.current.versionCode} is up to date.`);
      return;
    }
    const capability = await AppInstaller.getInstallCapability();
    if (!capability.canRequestPackageInstalls) {
      setStage("permission");
      setDetail("Allow updates from Dapport once, then return here.");
    } else {
      setStage("ready");
      setDetail(`Version ${result.manifest.versionName} is ready.`);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (checkStage !== "permission") return;
    const refreshPermission = () => {
      void AppInstaller.getInstallCapability().then((capability) => {
        if (!capability.canRequestPackageInstalls) return;
        setStage("ready");
        setDetail(`Version ${manifest?.versionName ?? ""} is ready.`);
      });
    };
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") refreshPermission();
    });
    refreshPermission();
    return () => subscription.remove();
  }, [manifest?.versionName, checkStage]);

  const install = () => manifest && installation.installUpdate(expectedHubUpdateRelease(manifest));
  const busy = stage === "checking" || installation.busy;

  return (
    <ScrollView className="flex-1 bg-canvas" contentContainerClassName="p-5 pb-14" showsVerticalScrollIndicator={false}>
      <View className="mt-2 h-14 w-14 items-center justify-center rounded-[20px] bg-raised">
        <HubSymbol name="system_update" size={29} color="#77A7FF" />
      </View>
      <Text className="mt-5 text-xs font-bold uppercase tracking-[1.8px] text-mint">Dapport</Text>
      <Text className="mt-2 text-[34px] font-bold leading-[38px] tracking-[-0.8px] text-ink">Update Dapport.</Text>
      <Text className="mt-3 leading-6 text-muted">Download the new version here, then confirm the update in Android.</Text>

      <View className="mt-7 overflow-hidden rounded-[26px] border border-line bg-surface">
        <VersionRow label="Installed" value={installed?.versionName ?? installed?.versionCode ?? currentVersion} />
        <VersionRow label="Available" value={manifest?.versionName ?? "—"} last />
      </View>

      {manifest?.releaseNotes.length ? (
        <View className="mt-5 rounded-[24px] border border-line bg-surface p-5">
          <Text className="text-base font-bold text-ink">What’s new</Text>
          {manifest.releaseNotes.map((note) => (
            <View key={note} className="mt-3 flex-row items-start">
              <View className="mt-2 h-1.5 w-1.5 rounded-full bg-mint" />
              <Text className="ml-3 flex-1 leading-6 text-muted">{note}</Text>
            </View>
          ))}
          <Text className="mt-4 text-xs text-muted">Download size: {formatBytes(manifest.apkSize)}</Text>
        </View>
      ) : null}

      {stage === "downloading" ? (
        <InstallProgress
          fraction={downloadProgress}
          label={downloadProgress >= 1 ? "Checking update" : "Downloading"}
        />
      ) : null}

      <View className={stage === "error" ? "mt-5 flex-row rounded-[22px] border border-warning bg-surface p-4" : "mt-5 flex-row rounded-[22px] border border-line bg-raised p-4"}>
        <HubSymbol name={stage === "error" ? "error" : stage === "current" ? "check_circle" : "info"} size={22} color={stage === "error" ? "#FFC857" : "#77A7FF"} />
        <Text className={stage === "error" ? "ml-3 flex-1 leading-6 text-warning" : "ml-3 flex-1 leading-6 text-muted"}>{detail}</Text>
      </View>

      {busy && stage !== "downloading" ? <ActivityIndicator className="mt-6" color="#77A7FF" /> : null}
      {stage === "permission" ? (
        <Pressable className="mt-7 rounded-[18px] bg-mint p-4 active:opacity-80" onPress={() => void AppInstaller.openUnknownSourcesSettings()}>
          <Text className="text-center font-bold text-canvas">Allow Dapport updates</Text>
        </Pressable>
      ) : null}
      {(stage === "ready" || stage === "permission-granted" || (stage === "error" && showInstallation)) && !busy ? (
        <Pressable className="mt-7 rounded-[18px] bg-mint p-4 active:opacity-80" onPress={() => void install()}>
          <Text className="text-center font-bold text-canvas">{stage === "error" ? "Try again" : "Download and update"}</Text>
        </Pressable>
      ) : null}
      {stage === "downloading" ? (
        <Pressable className="mt-4 rounded-[18px] border border-line p-4 active:bg-surface" onPress={() => void installation.cancel()}>
          <Text className="text-center font-bold text-ink">Cancel download</Text>
        </Pressable>
      ) : null}
      {stage === "pending" && !busy ? (
        <View className="mt-5 gap-3">
          <Pressable className="rounded-[18px] bg-mint p-4 active:opacity-80" onPress={() => void installation.refresh()}>
            <Text className="text-center font-bold text-canvas">Check installation</Text>
          </Pressable>
          <Pressable className="rounded-[18px] border border-line p-4 active:bg-surface" onPress={() => void installation.cancel()}>
            <Text className="text-center font-bold text-ink">Cancel installation</Text>
          </Pressable>
        </View>
      ) : null}
      {stage === "error" && !showInstallation ? (
        <Pressable className="mt-7 rounded-[18px] border border-line p-4 active:bg-surface" onPress={() => void load()}>
          <Text className="text-center font-bold text-ink">Try again</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

function VersionRow({ label, value, last = false }: { label: string; value: string; last?: boolean }) {
  return (
    <View className={last ? "flex-row items-center justify-between px-5 py-4" : "flex-row items-center justify-between border-b border-line px-5 py-4"}>
      <Text className="text-sm text-muted">{label}</Text>
      <Text className="text-sm font-bold text-ink">{value}</Text>
    </View>
  );
}

function formatBytes(value: number): string {
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

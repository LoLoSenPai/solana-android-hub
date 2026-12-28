import { AppInstaller } from "@hub/app-installer";
import type { CatalogAppDto } from "@hub/api-client";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { getInstallAction } from "../catalog/install-action";
import { listInstalledApps, saveInstalledApp } from "../../storage/database";
import { createInstallController, emptyInstallState } from "./install-controller";

const controllers = new Map<string, ReturnType<typeof createInstallController>>();
function controllerFor(packageName: string) {
  let controller = controllers.get(packageName);
  if (!controller) {
    controller = createInstallController(packageName, {
      getInstallCapability: () => AppInstaller.getInstallCapability(),
      getInstalledPackageInfo: (name) => AppInstaller.getInstalledPackageInfo(name),
      openUnknownSourcesSettings: () => AppInstaller.openUnknownSourcesSettings(),
      openInstalledApp: async (name) => {
        if (!AppInstaller.openInstalledApp) throw Object.assign(new Error("App launch unavailable"), { code: "APP_LAUNCH_UNAVAILABLE" });
        await AppInstaller.openInstalledApp(name);
      },
      prepareInstall: (id, release) => AppInstaller.prepareInstall(id, release),
      installPrepared: (id) => AppInstaller.installPrepared(id),
      getInstallOperation: (id) => AppInstaller.getInstallOperation(id),
      getPendingInstall: (name) => AppInstaller.getPendingInstall(name),
      abandonInstall: (id) => AppInstaller.abandonInstall(id),
      discardPrepared: (id) => AppInstaller.discardPrepared(id),
      cancel: (id) => AppInstaller.cancel(id),
      addListener: (event, listener) => AppInstaller.addListener(event, listener),
      listInstalledApps, saveInstalledApp, now: Date.now,
      wait: () => new Promise((resolve) => setTimeout(resolve, 1000)),
    });
    controllers.set(packageName, controller);
  }
  return controller;
}
const noRefresh = () => Promise.resolve();
const emptyController = {
  subscribe: () => () => undefined,
  getSnapshot: () => emptyInstallState,
  refresh: noRefresh,
  onForeground: noRefresh,
  install: noRefresh,
  installUpdate: noRefresh,
  open: noRefresh,
  cancel: noRefresh,
};

export function usePackageInstall(packageName?: string) {
  const controller = packageName ? controllerFor(packageName) : emptyController;
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const { refresh, onForeground } = controller;
  useFocusEffect(useCallback(() => { void onForeground(); }, [onForeground]));
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") void onForeground();
    });
    return () => subscription.remove();
  }, [onForeground]);
  return { ...state, refresh, install: controller.install, installUpdate: controller.installUpdate, cancel: controller.cancel, open: controller.open };
}

export function useAppInstall(app: CatalogAppDto | null) {
  const state = usePackageInstall(app?.latestRelease.packageName);
  return {
    ...state,
    action: app ? getInstallAction(app.latestRelease, state.installedPackage ?? undefined) : "install" as const,
    install: () => app ? state.install(app) : Promise.resolve(),
  };
}

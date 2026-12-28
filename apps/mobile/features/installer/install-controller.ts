import type { CatalogAppDto } from "@hub/api-client";
import type { DownloadProgressEvent, ExpectedRelease, InstallCapability, InstalledPackageInfo, InstallOperation, PreparedApk } from "@hub/app-installer";
import type { LocalInstallRecord } from "../../storage/database";
import { installErrorMessage } from "./errors";
import { getInstallAction } from "../catalog/install-action";

export type PackageVisibility = "loading" | "installed" | "not_installed" | "visibility_unknown";
export interface AppInstallState {
  installedPackage: InstalledPackageInfo | null;
  installedPermissions: readonly string[] | undefined;
  visibility: PackageVisibility;
  stage: "idle" | "permission" | "permission-granted" | "downloading" | "cancelling" | "checking" | "submitted" | "pending" | "error";
  detail: string;
  fraction: number;
  busy: boolean;
}

export interface InstallDependencies {
  getInstallCapability: () => Promise<InstallCapability>;
  getInstalledPackageInfo: (packageName: string) => Promise<InstalledPackageInfo | { status: "not_installed" | "visibility_unknown" }>;
  openUnknownSourcesSettings: () => Promise<void>;
  openInstalledApp: (packageName: string) => Promise<void>;
  prepareInstall: (operationId: string, expected: ExpectedRelease) => Promise<PreparedApk>;
  installPrepared: (preparedId: string) => Promise<unknown>;
  getInstallOperation: (operationId: string) => Promise<InstallOperation | null>;
  getPendingInstall: (packageName: string) => Promise<InstallOperation | null>;
  abandonInstall: (operationId: string) => Promise<void>;
  discardPrepared: (preparedId: string) => Promise<void>;
  cancel: (operationId: string) => Promise<void>;
  addListener: (eventName: "onDownloadProgress", listener: (event: DownloadProgressEvent) => void) => { remove(): void };
  listInstalledApps: () => Promise<readonly LocalInstallRecord[]>;
  saveInstalledApp: (record: LocalInstallRecord) => Promise<void>;
  wait: () => Promise<void>;
  now: () => number;
}

export const emptyInstallState: AppInstallState = {
  installedPackage: null, installedPermissions: undefined, visibility: "loading",
  stage: "idle", detail: "", fraction: 0, busy: false,
};
const pendingMessage = "Android is still handling this installation. If the confirmation closed, cancel the request before trying again.";
const interruptedMessage = "Android didn’t confirm the installation. Check the installed version or try again.";
interface Attempt {
  operationId: string;
  app?: CatalogAppDto;
  expected?: ExpectedRelease;
}

// Owned by the package store, not by a screen: navigation never cancels the download.
export function createInstallController(packageName: string, deps: InstallDependencies, resultTimeoutMs = 15_000) {
  let state = emptyInstallState;
  let refreshVersion = 0;
  let pending: Attempt | null = null;
  let deadline = 0;
  let reconcilePromise: Promise<void> | null = null;
  let activeDownload: { operationId: string; cancelled: boolean } | null = null;
  const listeners = new Set<() => void>();
  const patch = (value: Partial<AppInstallState>) => {
    state = { ...state, ...value };
    listeners.forEach((listener) => listener());
  };
  const showPending = () => patch({ stage: "pending", detail: pendingMessage });
  const fail = (cause: unknown) => pending ? showPending() : patch({ stage: "error", detail: installErrorMessage(cause) });

  async function restorePending() {
    const operation = await deps.getPendingInstall(packageName);
    if (pending || operation?.status !== "submitted" || operation.packageName !== packageName) return;
    // A previous JS runtime may have submitted a different release. Never attribute
    // its result or permissions to the current catalogue entry.
    pending = { operationId: operation.operationId };
    showPending();
  }

  async function reconcile() {
    if (!pending) return;
    if (reconcilePromise) return reconcilePromise;
    const attempt = pending;
    reconcilePromise = (async () => {
      const operation = await deps.getInstallOperation(attempt.operationId);
      if (operation && (operation.operationId !== attempt.operationId || operation.packageName !== packageName)) {
        throw new Error("Installation result mismatch");
      }
      if (operation?.status === "submitted") return;
      if (!operation && (deps.now() < deadline || await deps.getPendingInstall(packageName))) return;
      if (!operation || operation.status === "interrupted" || operation.status === "timeout") {
        const installed = await deps.getInstalledPackageInfo(packageName);
        pending = null;
        // A missing callback is not evidence that Dapport installed the APK. Show
        // the actual package if it matches, without fabricating a SQLite receipt.
        if (attempt.expected && installed.status === "installed" && installed.packageName === packageName
          && getInstallAction(attempt.expected, installed) === "current") {
          patch({ stage: "idle", detail: "The requested version is installed.", fraction: 1 });
        } else {
          patch({ stage: "error", detail: interruptedMessage });
        }
        return;
      }
      pending = null;
      if (operation.status !== "success") {
        fail({ code: `INSTALL_${operation.status.toUpperCase()}` });
        return;
      }
      const app = attempt.app;
      if (app) await deps.saveInstalledApp({
        packageName, appId: app.id, slug: app.slug, appName: app.name,
        releaseId: app.latestRelease.id, versionCode: app.latestRelease.versionCode,
        versionName: app.latestRelease.versionName, certificateSha256: app.latestRelease.certificateSha256,
        permissions: app.latestRelease.permissions, installedAt: deps.now(),
      });
      patch({ stage: "idle", detail: "Android confirmed the installation.", fraction: 1 });
    })();
    try { await reconcilePromise; } finally { reconcilePromise = null; }
  }

  async function refresh() {
    const version = ++refreshVersion;
    // A cancelled update still leaves the previous version installed.
    try {
      if (!pending && !state.busy) await restorePending();
      await reconcile();
    } catch (cause) { if (version === refreshVersion) fail(cause); }
    try {
      const [installed, records] = await Promise.all([
        deps.getInstalledPackageInfo(packageName), deps.listInstalledApps().catch(() => []),
      ]);
      if (version !== refreshVersion) return;
      // SQLite supplies permission history only. Android is the source of truth for Open/Update.
      const record = records.find((item) => item.packageName === packageName);
      patch({
        visibility: installed.status,
        installedPackage: installed.status === "installed" ? installed : null,
        installedPermissions: installed.status === "installed" && record?.versionCode === installed.versionCode
          && record.certificateSha256 === installed.certificateSha256 ? record.permissions : undefined,
      });
      if (state.stage === "permission") {
        const capability = await deps.getInstallCapability();
        if (version === refreshVersion && capability.canRequestPackageInstalls) {
          patch({ stage: "permission-granted", detail: "Permission granted. Tap Continue to start the download." });
        }
      }
    } catch (cause) {
      if (version === refreshVersion) {
        patch({ installedPackage: null, installedPermissions: undefined, visibility: "visibility_unknown" });
        fail(cause);
      }
    }
  }

  async function onForeground() {
    // JS timers may have slept through the whole Android dialog. Give the
    // terminal broadcast a fresh grace period even after the initial poll ended.
    if (pending && state.busy) deadline = deps.now() + 3_000;
    await refresh();
    const attempt = pending;
    if (!attempt || state.busy) return;
    for (let i = 0; i < 3 && pending === attempt && !state.busy; i++) {
      await deps.wait();
      if (pending === attempt && !state.busy) await refresh();
    }
  }

  function install(app: CatalogAppDto) {
    const release = app.latestRelease;
    return start({
      downloadUrl: release.apkUrl, byteSize: release.apkSize, sha256: release.apkSha256,
      packageName: release.packageName, versionCode: release.versionCode, minSdk: release.minSdk,
      certificateSha256: release.certificateSha256, permissions: release.permissions,
    }, app);
  }

  async function start(expected: ExpectedRelease, app?: CatalogAppDto) {
    if (state.busy) return;
    // Set before the first await so two taps cannot both submit an Android session.
    patch({ busy: true });
    let preparedId: string | undefined;
    let progress: { remove(): void } | undefined;
    let download: NonNullable<typeof activeDownload> | undefined;
    try {
      if (!pending) await restorePending();
      if (pending) {
        await reconcile();
        return;
      }
      if (expected.packageName !== packageName) throw new Error("APK_PACKAGE_MISMATCH");
      const capability = await deps.getInstallCapability();
      if (!capability.supported) throw new Error("Installation is unsupported on this device");
      if (!capability.canRequestPackageInstalls) {
        patch({ stage: "permission", detail: "Allow installs from Dapport once, then return here." });
        await deps.openUnknownSourcesSettings();
        return;
      }
      const operationId = `${app ? "install" : "hub_update"}_${deps.now()}_${Math.random().toString(36).slice(2)}`;
      download = { operationId, cancelled: false };
      activeDownload = download;
      patch({ stage: "downloading", detail: app ? "Downloading app…" : "Downloading the update…", fraction: 0 });
      progress = deps.addListener("onDownloadProgress", (event) => {
        if (event.operationId !== operationId || download?.cancelled) return;
        const fraction = Number.isFinite(event.fraction) ? Math.min(1, Math.max(0, event.fraction)) : 0;
        patch({ fraction, ...(fraction >= 1 ? { stage: "checking", detail: "Download complete. Checking the app…" } : {}) });
      });
      const prepared = await deps.prepareInstall(operationId, expected);
      preparedId = prepared.preparedId;
      progress.remove();
      progress = undefined;
      // A completed native preparation can race a cancellation request. Never hand it to Android.
      if (download.cancelled) return;
      patch({ stage: "checking", detail: "App is ready. Opening Android…" });
      await deps.installPrepared(prepared.preparedId);
      pending = { ...(app ? { app } : {}), expected, operationId };
      patch({ stage: "submitted", detail: "Confirm the installation in Android.", fraction: 1 });
      deadline = deps.now() + resultTimeoutMs;
      while (pending && deps.now() < deadline) {
        await deps.wait();
        await reconcile();
      }
      if (pending) showPending();
    } catch (cause) {
      if (!download?.cancelled) fail(cause);
    } finally {
      progress?.remove();
      if (preparedId) await deps.discardPrepared(preparedId).catch(() => undefined);
      await refresh();
      if (activeDownload === download) activeDownload = null;
      patch(download?.cancelled
        ? { stage: "idle", detail: "The download was cancelled.", fraction: 0, busy: false }
        : { busy: false });
    }
  }

  async function cancel() {
    if (pending && state.stage === "pending" && !state.busy) {
      const attempt = pending;
      patch({ busy: true, detail: "Checking the Android installation…" });
      try {
        await reconcile();
        if (pending !== attempt) return;
        await deps.abandonInstall(attempt.operationId);
        for (let i = 0; i < 4 && pending === attempt; i++) {
          await deps.wait();
          await reconcile();
        }
        if (pending) showPending();
      } catch {
        if (pending) patch({ detail: "Android couldn’t stop the installation. Check its status again." });
      } finally {
        await refresh();
        patch({ busy: false });
      }
      return;
    }
    if (state.stage !== "downloading" || !activeDownload || activeDownload.cancelled) return;
    const download = activeDownload;
    download.cancelled = true;
    patch({ stage: "cancelling", detail: "Stopping the download…", busy: true });
    try {
      await deps.cancel(download.operationId);
    } catch {
      // Keep the local guard even if the bridge fails: a late result must still be discarded.
      if (activeDownload === download) {
        patch({ detail: "Cancellation could not be confirmed. Waiting for the download to stop." });
      }
    }
  }

  async function open() {
    if (state.busy) return;
    patch({ busy: true });
    try {
      await refresh();
      if (state.installedPackage) {
        await deps.openInstalledApp(packageName);
      } else {
        patch({ stage: "error", detail: state.visibility === "not_installed"
          ? "This app is no longer installed. Install it to continue."
          : "Android could not confirm this app is installed. Try opening it from your home screen." });
      }
    } catch (cause) { fail(cause); }
    finally { patch({ busy: false }); }
  }

  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    install, installUpdate: (release: ExpectedRelease) => start(release), open, refresh, onForeground, cancel,
  };
}

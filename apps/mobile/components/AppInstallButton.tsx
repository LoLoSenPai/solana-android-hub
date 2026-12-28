import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import type { useAppInstall } from "@/features/installer/use-app-install";

type Installation = ReturnType<typeof useAppInstall>;

// Rotate a clipped semicircle into each half of the track, clockwise from 12 o'clock.
function DownloadRing({ percent }: { percent: number }) {
  return (
    <View style={ring.track}>
      {[0, 180].map(start => {
        const sweep = Math.min(180, Math.max(0, percent * 3.6 - start));
        if (!sweep) return null;
        return (
          <View key={start} style={[ring.bounds, { transform: [{ rotate: `${start}deg` }] }]}>
            <View style={ring.window}>
              <View style={[ring.rotor, { transform: [{ rotate: `${sweep}deg` }] }]}>
                <View style={ring.half}><View style={ring.stroke} /></View>
              </View>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const circle = { width: 20, height: 20, borderRadius: 10, borderWidth: 3 };
const ring = StyleSheet.create({
  track: { ...circle, borderColor: "rgba(1,2,19,0.2)", margin: 1 },
  bounds: { position: "absolute", top: -3, left: -3, width: 20, height: 20 },
  window: { marginLeft: 10, width: 10, height: 20, overflow: "hidden" },
  rotor: { marginLeft: -10, width: 20, height: 20 },
  half: { width: 10, height: 20, overflow: "hidden" },
  stroke: { ...circle, borderColor: "#010213" }
});

export function AppInstallButton({ installation, compact = false }: { installation: Installation; compact?: boolean }) {
  const { action, stage, busy, fraction, visibility } = installation;
  const opensApp = action === "current" || action === "newer-installed" || action === "different-edition";
  const percent = Math.max(0, Math.min(100, Math.round(fraction * 100)));
  const loading = visibility === "loading";
  const downloading = stage === "downloading";
  const pending = stage === "pending";
  const label = downloading ? `Downloading ${percent}%`
    : pending ? "Check"
    : stage === "cancelling" ? "Cancelling…"
      : stage === "checking" ? "Checking…"
      : stage === "submitted" ? "Installing…"
        : loading ? "Checking…"
          : stage === "permission" ? "Allow installs"
            : stage === "permission-granted" ? "Continue"
              : opensApp ? "Open"
                : action === "update" ? "Update"
                  : stage === "error" ? "Try again" : "Install";
  const disabled = busy || loading;

  return (
    <View className={compact ? "flex-row items-center gap-2" : "mt-5 flex-row items-center gap-3"}>
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy: disabled }}
      disabled={disabled}
      className={compact ? "flex-row items-center justify-center rounded-full bg-ink px-5 py-3 active:opacity-80" : "flex-1 flex-row items-center justify-center rounded-[18px] bg-mint px-5 py-4 active:opacity-80"}
      onPress={() => void (pending ? installation.refresh() : opensApp ? installation.open() : installation.install())}
    >
      {downloading ? (
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel="Download progress"
          accessibilityValue={{ min: 0, max: 100, now: percent }}
          className="mr-2"
        >
          <DownloadRing percent={percent} />
        </View>
      ) : disabled ? <ActivityIndicator size="small" color="#010213" style={{ marginRight: 8 }} /> : null}
      <Text className={compact ? "text-sm font-bold text-canvas" : "text-center text-base font-bold text-canvas"}>{compact && downloading ? `${percent}%` : label}</Text>
    </Pressable>
      {downloading || (pending && !compact) ? (
        <Pressable
          accessibilityRole="button"
          disabled={pending && busy}
          accessibilityLabel={pending ? "Cancel installation" : "Cancel download"}
          className={compact ? "items-center justify-center rounded-full border border-line bg-surface px-3 py-3 active:opacity-80" : "items-center justify-center rounded-[18px] border border-line bg-surface px-4 py-4 active:opacity-80"}
          onPress={() => void installation.cancel()}
        >
          <Text className="text-sm font-semibold text-ink">Cancel</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

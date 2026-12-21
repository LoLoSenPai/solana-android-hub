import { describe, expect, it } from "vitest";
import { getInstallAction, type InstallAction } from "./install-action";

describe("app detail install action", () => {
  it.each<[string, string | undefined, InstallAction]>([
    ["2", undefined, "install"],
    ["2", "1", "update"],
    ["2", "2", "current"],
    ["1", "2", "newer-installed"]
  ])("maps target %s and installed %s to %s", (target, installed, expected) => {
    expect(getInstallAction(
      { versionCode: target, certificateSha256: "aabb" },
      installed ? { versionCode: installed, certificateSha256: "AA:BB" } : undefined
    )).toBe(expected);
  });

  it("does not offer an update to a release signed by a different key", () => {
    expect(getInstallAction(
      { versionCode: "2", certificateSha256: "aabb" },
      { versionCode: "1", certificateSha256: "cddc" }
    )).toBe("different-edition");
  });
});

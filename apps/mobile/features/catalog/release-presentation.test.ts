import { describe, expect, it } from "vitest";
import { humanizePermission, permissionSummary } from "./release-presentation";

describe("release presentation", () => {
  it("turns common Android permission identifiers into useful names", () => {
    expect(humanizePermission("android.permission.INTERNET")).toBe("Internet access");
    expect(humanizePermission("android.adservices.common.ACCESS_ADSERVICES_TOPICS")).toBe("Interest-based advertising topics");
    expect(humanizePermission("com.example.app.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION")).toBe("Internal app component protection");
  });

  it("summarizes permission counts", () => {
    expect(permissionSummary([])).toBe("No permissions declared for this release");
    expect(permissionSummary(["android.permission.INTERNET"])).toBe("1 permission declared · Tap to review");
    expect(permissionSummary(["a", "b"])).toBe("2 permissions declared · Tap to review");
  });
});

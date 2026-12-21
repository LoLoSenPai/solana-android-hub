import { describe, expect, it, vi } from "vitest";
import { installTarget } from "../app/download/install-target";

const origin = "https://dapport.app";
const app = { name: "Puzzle", slug: "puzzle-123" };

describe("download handoff", () => {
  it("serves the same app to the QR code and the explicit Android link", async () => {
    const findApp = vi.fn(() => Promise.resolve(app));
    expect(await installTarget(app.slug, origin, findApp)).toEqual({
      ...app, downloadUrl: "https://dapport.app/download?app=puzzle-123", openUrl: "dapport://install/puzzle-123"
    });
    expect(findApp).toHaveBeenCalledWith(app.slug);
  });

  it("ignores missing, malformed and ambiguous slugs without querying the catalogue", async () => {
    const findApp = vi.fn(() => Promise.resolve(app));
    for (const slug of [undefined, "", ["one", "two"], "https://other.example", "../a", "a?b", "a".repeat(129)]) {
      expect(await installTarget(slug, origin, findApp)).toBeNull();
    }
    expect(findApp).not.toHaveBeenCalled();
  });

  it("does not build install links for absent or mismatched catalogue entries", async () => {
    expect(await installTarget("missing", origin, () => Promise.resolve(undefined))).toBeNull();
    expect(await installTarget("mismatch", origin, () => Promise.resolve(app))).toBeNull();
  });
});

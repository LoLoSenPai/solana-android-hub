import { describe, expect, it } from "vitest";
import { appSlugFromRoute } from "./app-route";

describe("app links", () => {
  it.each(["app", "a", "wallet--8nzoqyx"] as const)("accepts the app slug %s as a single path segment", (slug) => {
    expect(appSlugFromRoute(slug)).toBe(slug);
  });

  it.each([undefined, "", ["app", "other"], "../app", "app%2Fother", "app?install=1", "https://dapport.app"] as const)(
    "rejects invalid app route values",
    (value) => expect(appSlugFromRoute(value)).toBeNull()
  );
});

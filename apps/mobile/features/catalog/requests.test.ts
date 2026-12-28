import { describe, expect, it } from "vitest";
import { nextRequestOffset, parseRequests, requestedPackages, requestSuggestions } from "./requests";

describe("requested apps", () => {
  const sample = { name: "Example", packageName: "com.example.app", publisher: "Studio", count: 2 };

  it("keeps only safe icons, and requires explicit category matches on filtered pages", () => {
    const iconUrl = `https://solanaappstore.com/a/${"a".repeat(64)}.png`;
    const wallet = { ...sample, category: "wallets", iconUrl };
    const data = { items: [sample, { ...wallet, category: "games" }, wallet] };
    expect(parseRequests(data, "wallets")).toEqual([{ ...sample, iconUrl }]);
    const unsafe = { ...wallet, iconUrl: iconUrl + "?tracker=bad", publisher: " " };
    expect(parseRequests({ items: [unsafe] })).toEqual([{ ...sample, publisher: null, iconUrl: undefined }]);
    expect(parseRequests({ items: [{ ...sample, packageName: "bad&url" }, { ...sample, name: "a\nb" }] })).toEqual([]);
  });

  it("keeps the complete page behind the preview and excludes duplicates and already available apps", () => {
    const items = Array.from({ length: 20 }, (_, i) => ({ ...sample, packageName: "app.example" + i }));
    const page = parseRequests({ items });
    expect(page).toHaveLength(20);
    expect(requestSuggestions([...page, ...page], ["app.example1"])).toEqual(items.filter((_, i) => i !== 1));
    expect(nextRequestOffset({ nextOffset: 20 }, 0)).toBe(20);
    expect(nextRequestOffset({ nextOffset: 40 }, 20)).toBe(40);
    for (const nextOffset of [0, 20, -1, null, "40", 21]) expect(nextRequestOffset({ nextOffset }, 20)).toBeNull();
  });

  it("only keeps valid suggestions separate from the installable catalogue", () => {
    const app = { name: "Launcher", publisher: null, packageName: "app.launcher", count: 0 };
    expect(parseRequests({ items: [null, {}, app, { ...app, count: -1 }] })).toEqual([app]);
    expect(parseRequests({})).toEqual([]);
    expect(parseRequests({ items: [{ ...app, xHandle: "@DevTeam" }] })[0]?.xHandle).toBe("DevTeam");
    expect(parseRequests({ items: [{ ...app, xHandle: "@one @two" }] })[0]?.xHandle).toBeUndefined();
  });
  it("can safely repeat a request or its removal", () => {
    expect(requestedPackages(["one"], "one", true)).toEqual(["one"]);
    expect(requestedPackages(["one", "two"], "one", false)).toEqual(["two"]);
    expect(requestedPackages([], "one", false)).toEqual([]);
  });
});

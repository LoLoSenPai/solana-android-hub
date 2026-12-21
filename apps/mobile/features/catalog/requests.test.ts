import { describe, expect, it } from "vitest";
import { parseRequests, requestedPackages } from "./requests";

describe("requested apps", () => {
  it("only keeps valid suggestions separate from the installable catalogue", () => {
    const app = { name: "Launcher", publisher: null, packageName: "app.launcher", count: 0 };
    expect(parseRequests({ items: [null, {}, app, { ...app, count: -1 }] })).toEqual([app]);
    expect(parseRequests({})).toEqual([]);
  });
  it("can safely repeat a request or its removal", () => {
    expect(requestedPackages(["one"], "one", true)).toEqual(["one"]);
    expect(requestedPackages(["one", "two"], "one", false)).toEqual(["two"]);
    expect(requestedPackages([], "one", false)).toEqual([]);
  });
});

import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ListingStatus } from "../app/publisher/PublisherLanding";

type Status = ComponentProps<typeof ListingStatus>["result"];
const example: Status = {
  kind: "checked", packageName: "com.example.game", name: "Example", publisher: "Studio",
  iconUrl: null, count: 0, live: null, store: { status: "visible", versionCode: "38", versionName: "2.6.0" }
};
const render = (overrides: Partial<Status>) =>
  renderToStaticMarkup(createElement(ListingStatus, { result: { ...example, ...overrides } }));

describe("public publisher availability results", () => {
  it("explains how to list an app, omitting zero counts", () => {
    const markup = render({});
    expect(markup).toContain("v2.6.0");
    expect(markup).toContain("Not listed");
    expect(markup).toContain("Connect your publisher wallet");
    expect(markup).not.toContain("0 requests");
    expect(render({ count: 2 })).toContain("2 requests");
  });

  it("links to a live listing and flags a different build even for the same version name", () => {
    const live = { slug: "example", versionCode: "37", versionName: "2.6.0" };
    expect(render({ live })).toContain("different versions");
    expect(render({ live })).toContain('href="/apps/example"');
    expect(render({ live: { ...live, versionCode: "38" } })).not.toContain("different versions");
  });

  it("never treats an upstream outage as a missing release", () => {
    const unavailable = render({ store: { status: "unavailable" } });
    expect(unavailable).toContain("Check unavailable");
    expect(unavailable).not.toContain("Not found");
    expect(render({ store: { status: "not_visible" } })).toContain("Not found");
  });
});

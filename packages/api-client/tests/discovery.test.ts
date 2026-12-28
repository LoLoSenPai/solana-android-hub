import { describe, expect, it } from "vitest";
import { developerInvite, projectHandle, publicAppUrl, requestCandidatesPath, storeIcon, xInviteUrl } from "../src";

describe("shared store discovery links", () => {
  it("accepts only well-formed legacy store image paths", () => {
    const url = "https://solanaappstore.com/_uploads/" + "a".repeat(59) + "/22aba201-d043-4321-9123-3612f0954df1";
    expect(storeIcon(url)).toBe(url);
    for (const invalid of [url + "?a=1", url + "/..", url.replace(".com", ".com.example"), url.slice(0, -1)]) {
      expect(storeIcon(invalid)).toBeUndefined();
    }
  });

  it("keeps top requests separate from browsing and encodes combined searches", () => {
    expect(requestCandidatesPath()).toBe("/api/v1/requests");
    expect(requestCandidatesPath({ category: "all", browse: true })).toBe("/api/v1/requests?browse=1");
    expect(requestCandidatesPath({ query: "  A & B ", category: "games", offset: 20 })).toBe(
      "/api/v1/requests?q=A%20%26%20B&category=games&offset=20"
    );
  });

  it("targets a stable app or prefilled publisher page without carrying visitor data", () => {
    const origin = "https://dapport.app/?query=ignored";
    expect(publicAppUrl(origin, "foo-123")).toBe("https://dapport.app/apps/foo-123");
    const message = developerInvite(origin, { name: "Panda\nMerge", packageName: "com.sensei.pandamerge" });
    expect(message).toContain("Panda Merge");
    expect(message.split("\n").at(-1)).toBe("https://dapport.app/publisher?package=com.sensei.pandamerge");
  });

  it("only opens a draft for an explicit, valid handle and keeps user data out of it", () => {
    const app = { name: "Puzzle: A & B", packageName: "org.example.game" };
    const origin = "https://dapport.app/?visitorId=private";
    for (const xHandle of [undefined, "", "home", "intent", "not a handle", "team?url=evil", "@@fake", "a".repeat(16)]) {
      expect(xInviteUrl(origin, { ...app, xHandle })).toBeUndefined();
    }
    expect(projectHandle({ name: "team" })).toBeUndefined();
    const link = new URL(xInviteUrl(origin, { ...app, xHandle: " @Game_team " })!);
    expect(link.origin + link.pathname).toBe("https://x.com/intent/tweet");
    expect(link.searchParams.get("text")).toContain("Hey @Game_team, I’d love to use Puzzle: A & B");
    expect(link.searchParams.get("url")).toBe("https://dapport.app/publisher?package=org.example.game");
    expect(link.href).not.toContain("private");
    const unsafe = { ...app, name: "Game @target\nhttps://bad.example", xHandle: "project" };
    expect(new URL(xInviteUrl(origin, unsafe)!).searchParams.get("text")).not.toMatch(/target|bad.example/);
    expect(developerInvite(origin, unsafe)).not.toContain("@");
  });
});

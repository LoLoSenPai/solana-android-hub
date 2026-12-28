import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { copyText, shareLink } from "../app/components/share-link";
import { storeBadgeHtml } from "../app/publisher/StoreBadge";

const origin = "https://dapport.app";
const url = origin + "/apps/example";
const data = { title: "Example on Dapport", url };

describe("public app sharing", () => {
  it("uses the same listing for native shares, copied links and publisher badges", async () => {
    const share = vi.fn();
    const writeText = vi.fn();
    await shareLink({ share }, data);
    expect(share).toHaveBeenCalledWith(data);
    await shareLink({ clipboard: { writeText } }, data);
    expect(writeText).toHaveBeenCalledWith(url);
    const html = storeBadgeHtml(origin, "example");
    expect(html).toContain(`href="${url}"`);
    expect(html).toContain('src="https://dapport.app/get-it-on-dapport.svg"');
    expect(html).toContain('alt="Get it on Dapport"');
    expect(html).not.toContain("?");
    expect(await copyText({ clipboard: { writeText } }, html)).toBe("copied");
    expect(writeText).toHaveBeenLastCalledWith(html);
    expect(await copyText({}, html)).toBe("manual");
  });

  it("keeps the slug in a single URL segment and strips preview parameters", () => {
    const html = storeBadgeHtml(origin + "/publisher?package=preview", 'a/b" onerror="x');
    expect(html).toContain('href="https://dapport.app/apps/a%2Fb%22%20onerror%3D%22x"');
    expect(html).not.toContain("preview");
  });

  it("serves a standalone badge without external assets or scripting", () => {
    const svg = readFileSync(new URL("../public/get-it-on-dapport.svg", import.meta.url), "utf8");
    expect(svg).toContain('viewBox="0 0 168 52"');
    expect(svg).toContain("data:image/png;base64,");
    expect(svg).not.toMatch(/<script|href="https?:/);
  });
});

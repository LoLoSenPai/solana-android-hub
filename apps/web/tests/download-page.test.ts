import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import DownloadPage from "../app/download/page";

const { requestHeaders } = vi.hoisted(() => ({ requestHeaders: new Headers() }));
vi.mock("next/headers", () => ({ headers: () => Promise.resolve(requestHeaders) }));
vi.mock("../server/runtime", () => ({ hubConfig: { hubOrigin: "https://dapport.app" } }));
vi.mock("../server/catalog-service", () => ({
  getCatalogApp: (slug: string) => Promise.resolve(slug === "puzzle" ? { slug, name: "Puzzle" } : undefined)
}));

async function render(userAgent: string, app?: string) {
  requestHeaders.set("user-agent", userAgent);
  return renderToStaticMarkup(await DownloadPage({ searchParams: Promise.resolve(app === undefined ? {} : { app }) }));
}

describe("download page", () => {
  it("renders a local QR and a link back to the selected app on desktop", async () => {
    const html = await render("Desktop", "puzzle");
    expect(html).toContain("<title>Open this page on your Android phone</title>");
    expect(html).toContain('href="/apps/puzzle"');
    expect(html).not.toContain("dapport://");
  });

  it("leaves opening the listing to an explicit tap on Android and offers a fallback", async () => {
    vi.stubEnv("NEXT_PUBLIC_HUB_ANDROID_APK_URL", "https://example.com/dapport.apk");
    try {
      const html = await render("Mozilla/5.0 (Linux; Android 14)", "puzzle");
      expect(html).toContain('href="dapport://install/puzzle"');
      expect(html).toContain('href="https://example.com/dapport.apk"');
      expect(html).toContain("Return to this page");
      expect(html).not.toContain("<title>Open this page on your Android phone</title>");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps the generic download usable when no listing is available", async () => {
    expect(await render("Android")).toContain("Get Dapport");
    const html = await render("Android", "missing");
    expect(html).toContain("This listing is unavailable");
    expect(html).not.toContain("dapport://");
  });
});

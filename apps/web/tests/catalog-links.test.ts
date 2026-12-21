import { describe, expect, it } from "vitest";
import { appHref, catalogUrl, downloadHref } from "../app/catalog/catalog-links";

describe("catalogue links", () => {
  it.each(["approved", "trusted", "unknown"])("drops legacy %s links without losing other filters", (channel) => {
    const source = `https://dapport.app/?category=games&channel=${channel}&genre=puzzle&view=list#apps`;
    const url = catalogUrl(source, { query: "Pixel Café" });
    expect(url.href).toBe("https://dapport.app/?category=games&genre=puzzle&view=list&query=Pixel+Caf%C3%A9#apps");
    expect(catalogUrl(url.href, { query: "", genre: "" }).href).toBe("https://dapport.app/?category=games&view=list#apps");
  });

  it("uses one app URL and carries the selected app into the download page", () => {
    expect(appHref("degenmerge")).toBe("/apps/degenmerge");
    expect(downloadHref("degenmerge")).toBe("/download?app=degenmerge");
  });
});

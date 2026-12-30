import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { describe, expect, it } from "vitest";
import turbo from "../../../turbo.json";
import { parseHubConfig, publicRuntimeConfig } from "../src/index.js";

const secretKey = "SEEKERHUB_VERIFICATION_SECRET";
const switches = ["SEEKERHUB_VERIFICATION_ENABLED", "SEEKERHUB_BRIDGE_ENABLED"];

describe("SeekerHub pilot configuration", () => {
  it.each([".env.example", ".env.production.example"])("keeps %s disabled by default", (file) => {
    const env = parseEnv(readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8"));
    for (const key of switches) expect(env[key]).toBe("false");
    expect(env[secretKey]).toBe("");
    expect(Object.keys(env).filter(key => /^(NEXT|EXPO)_PUBLIC_.*SEEKERHUB/u.test(key))).toEqual([]);
    if (file === ".env.example") {
      expect(env.APP_ENV).toBe("local");
      expect(env.SEEKERHUB_LOCAL_PORT).toMatch(/^[1-9]\d{3,4}$/u);
      expect(Number(env.SEEKERHUB_LOCAL_PORT)).toBeLessThanOrEqual(65535);
    } else {
      expect(env).not.toHaveProperty("SEEKERHUB_LOCAL_PORT");
    }
  });

  it("passes the dedicated secret only to the web dev server in Turbo", () => {
    const settings = [...switches, "SEEKERHUB_LOCAL_PORT"];
    expect(turbo.tasks.build.env).toEqual(expect.arrayContaining(settings));
    const { "@hub/web#dev": web, ...otherTasks } = turbo.tasks;
    expect(web.passThroughEnv).toEqual(expect.arrayContaining([...settings, "APP_ENV", "HELIUS_API_KEY", secretKey]));
    expect(JSON.stringify(otherTasks)).not.toContain(secretKey);
  });

  it("does not change public runtime config when verification and navigation are enabled", () => {
    const config = parseHubConfig({
      SEEKERHUB_VERIFICATION_ENABLED: "true",
      [secretKey]: "ab".repeat(32),
      SEEKERHUB_BRIDGE_ENABLED: "true",
      SEEKERHUB_LOCAL_PORT: "3100"
    });
    expect(publicRuntimeConfig(config)).toEqual(publicRuntimeConfig(parseHubConfig({})));
  });
});

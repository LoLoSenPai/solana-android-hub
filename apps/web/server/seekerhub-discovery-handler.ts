// Explicit extension keeps the contract usable with Node's native TypeScript loader.
import { handleSeekerHubRequest, isMintOrWallet, reply, safeText } from "./seekerhub-handler.ts";
export { safeText };

export type DiscoveryInput = Readonly<{ protocol: 1; requestId: string; wallet: string; appMint?: string }>;
export type Candidate = { appMint: string; packageName: string; name: string; description: string | null };
export type DiscoveryResult = { partial: boolean; apps: readonly Candidate[] };
export interface DiscoveryDependencies {
  secret: string | undefined;
  discover(input: DiscoveryInput, signal: AbortSignal): Promise<DiscoveryResult>;
}

export const candidateLimit = 20;

export function handleSeekerHubDiscover(request: Request, deps: DiscoveryDependencies): Promise<Response> {
  return handleSeekerHubRequest(request, deps.secret, async (fields, signal, secret) => {
    const { requestId, wallet, protocol, appMint } = fields;
    const manual = Object.hasOwn(fields, "appMint");
    if (!Object.hasOwn(fields, "protocol") || protocol !== 1 || Object.keys(fields).length !== (manual ? 4 : 3) ||
      (manual && !isMintOrWallet(appMint))) return reply(400, { code: "BAD_REQUEST" });
    const envelope = { protocol, requestId, wallet } as const;
    const input = Object.freeze(isMintOrWallet(appMint) ? { ...envelope, appMint } : envelope);
    const result = await deps.discover(input, signal);
    signal.throwIfAborted();
    const unavailable = () => reply(503, { code: "UNAVAILABLE" });
    const candidates = result.apps;
    if (typeof result.partial !== "boolean" || !Array.isArray(result.apps) ||
      candidates.length > (manual ? 1 : candidateLimit)) return unavailable();
    const apps: Candidate[] = [];
    const seen = new Set<string>();
    for (const candidate of candidates) {
      const { appMint: mint, packageName, name, description } = candidate;
      if (!isMintOrWallet(mint) || (manual && mint !== appMint) || seen.has(mint) ||
        typeof packageName !== "string" || packageName.length > 255 ||
        !/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName) ||
        !safeText(name, 80) || !name.trim() || (description !== null && !safeText(description, 500)) ||
        [packageName, name, description].some(value => value?.includes(secret))) return unavailable();
      seen.add(mint);
      apps.push({ appMint: mint, packageName, name, description });
    }
    return reply(200, { ...envelope, partial: result.partial, apps });
  });
}

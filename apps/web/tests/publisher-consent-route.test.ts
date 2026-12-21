import type * as NextServer from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as challenge } from "../app/api/v1/publisher/apps/[appKey]/consent/challenge/route";
import { POST as consent } from "../app/api/v1/publisher/apps/[appKey]/consent/route";

const mocks = vi.hoisted(() => ({
  after: vi.fn<(task: () => Promise<void>) => void>(),
  challenge: vi.fn(), consent: vi.fn(), session: vi.fn(), sync: vi.fn()
}));
vi.mock("next/server", async (importOriginal) => ({
  ...await importOriginal<typeof NextServer>(), after: mocks.after
}));
vi.mock("@/server/http", () => import("../server/http"));
vi.mock("@/server/runtime", () => ({ hubConfig: { hubOrigin: "https://hub.example", appEnvironment: "production" } }));
vi.mock("@/server/session-service", () => ({ getCurrentSession: mocks.session }));
vi.mock("@/server/publisher-service", () => ({
  createDistributionConsentChallenge: mocks.challenge, recordDistributionConsent: mocks.consent
}));
vi.mock("@/server/release-sync-service", () => ({ syncPublisherApp: mocks.sync }));

const context = { params: Promise.resolve({ appKey: "app" }) };
const signed = { challengeId: "137a5183-d772-44e1-9af7-d92e93ce636f", signature: "a".repeat(86) };
const session = { publisherId: "publisher" };

function request(body: unknown) {
  return new Request("https://hub.example/api/v1/publisher/apps/app/consent", {
    method: "POST", headers: { origin: "https://hub.example" }, body: JSON.stringify(body)
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue(session);
});
afterEach(() => { vi.restoreAllMocks(); });

describe("publisher distribution authorization", () => {
  it("does not turn a manual request into automatic consent", async () => {
    expect((await challenge(request({ releasePolicy: "manual" }), context)).status).toBe(400);
    expect((await consent(request({ ...signed, releasePolicy: "manual" }), context)).status).toBe(400);
    expect(mocks.challenge).not.toHaveBeenCalled();
    expect(mocks.consent).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("requires a verified signature before scheduling release discovery", async () => {
    mocks.challenge.mockResolvedValue({ challengeId: signed.challengeId });
    expect((await challenge(request({ releasePolicy: "automatic" }), context)).status).toBe(200);
    expect(mocks.challenge).toHaveBeenCalledWith(session, "app", "automatic");
    mocks.consent.mockResolvedValue(null);
    expect((await consent(request({ ...signed, releasePolicy: "automatic" }), context)).status).toBe(401);
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("acknowledges saved consent even when initial sync fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocks.consent.mockResolvedValue("saved");
    mocks.sync.mockRejectedValue(new Error("SYNC_UNAVAILABLE"));
    const response = await consent(request({ ...signed, releasePolicy: "automatic" }), context);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ consentId: "saved" });
    expect(mocks.consent).toHaveBeenCalledWith({ session, appId: "app", challengeId: signed.challengeId, signatureBase64Url: signed.signature, releasePolicy: "automatic" });
    expect(mocks.after).toHaveBeenCalledOnce();
    const task = mocks.after.mock.calls[0]?.[0];
    expect(task).toBeDefined();
    await task?.();
    expect(mocks.sync).toHaveBeenCalledWith(session, "app", "claim");
  });
});

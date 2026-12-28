import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "../app/api/v1/publisher/apps/[appKey]/releases/route";

const mocks = vi.hoisted(() => ({ session: vi.fn(), releases: vi.fn(), sync: vi.fn() }));
vi.mock("@/server/http", () => import("../server/http"));
vi.mock("@/server/session-service", () => ({ getCurrentSession: mocks.session }));
vi.mock("@/server/publisher-operations-service", () => import("../server/publisher-operations-service"));
vi.mock("../server/runtime", () => ({ database: {} }));
vi.mock("@hub/database", () => ({
  PublisherOperationsRepository: class {
    listReleases = mocks.releases;
    latestSync = mocks.sync;
  }
}));

const request = new Request("https://hub.example/api/v1/publisher/apps/app/releases");
const context = { params: Promise.resolve({ appKey: "app" }) };

beforeEach(() => { vi.resetAllMocks(); });

describe("publisher release report", () => {
  it("requires a publisher session for both history and sync state", async () => {
    expect((await GET(request, context)).status).toBe(401);
    expect(mocks.releases).not.toHaveBeenCalled();
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("scopes both reads to the signed-in publisher and reports sync even without a release", async () => {
    mocks.session.mockResolvedValue({ publisherId: "owner" });
    mocks.releases.mockResolvedValue([]);
    mocks.sync.mockResolvedValue({ last_success_at: new Date("2026-10-10T12:11:00Z"), status: "succeeded" });
    const response = await GET(request, context);
    expect(mocks.releases).toHaveBeenCalledWith("app", "owner");
    expect(mocks.sync).toHaveBeenCalledWith("app", "owner");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      releases: [], sync: { last_success_at: "2026-10-10T12:11:00.000Z", status: "succeeded" }
    });
  });
});

import { handleSeekerHubDiscover } from "../../../../../../server/seekerhub-discovery-handler";

export const runtime = "nodejs";
export const maxDuration = 60;

export function POST(request: Request) {
  return handleSeekerHubDiscover(request, {
    secret: process.env.SEEKERHUB_VERIFICATION_ENABLED === "true"
      ? process.env.SEEKERHUB_VERIFICATION_SECRET : undefined,
    async discover(input, signal) {
      const { discoverSeekerHub } = await import("../../../../../../server/seekerhub-discovery");
      return discoverSeekerHub(input, signal);
    }
  });
}

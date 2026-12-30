import { handleSeekerHubVerify } from "../../../../../../server/seekerhub-handler";

export const runtime = "nodejs";
export const maxDuration = 60;

export function POST(request: Request) {
  return handleSeekerHubVerify(request, {
    secret: process.env.SEEKERHUB_VERIFICATION_ENABLED === "true"
      ? process.env.SEEKERHUB_VERIFICATION_SECRET : undefined,
    async verify(input, signal) {
      const { verifySeekerHub } = await import("../../../../../../server/seekerhub-verification");
      return verifySeekerHub(input, signal);
    }
  });
}

import { distributionListing } from "../../../../../../server/seekerhub-bridge";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return distributionListing(request, async identity => {
    const { listCatalog } = await import("../../../../../../server/catalog-service");
    return listCatalog({ channel: "approved", identity });
  });
}

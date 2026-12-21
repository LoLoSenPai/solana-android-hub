import { NextResponse } from "next/server";
import { allowAppRequest } from "../../../../../server/app-requests";
import { packageNameSchema } from "../../../../../server/app-requests-catalog";
import { apiError, requestId } from "../../../../../server/http";
import { checkPublisherListing } from "../../../../../server/publisher-listing-check";

export const maxDuration = 60;

export async function GET(request: Request) {
  const id = requestId(request);
  const packages = new URL(request.url).searchParams.getAll("package");
  const input = packageNameSchema.safeParse(packages.length === 1 ? packages[0] : undefined);
  if (!input.success) {
    return apiError(400, "INVALID_PACKAGE", id, "Enter a valid Android package name.");
  }
  try {
    if (!await allowAppRequest(request)) {
      return apiError(429, "RATE_LIMITED", id, "Too many requests. Try again later.");
    }
    return NextResponse.json(await checkPublisherListing(input.data), {
      headers: { "cache-control": "no-store", "x-request-id": id }
    });
  } catch {
    return apiError(503, "LISTING_CHECK_UNAVAILABLE", id, "Listing checks are temporarily unavailable.");
  }
}

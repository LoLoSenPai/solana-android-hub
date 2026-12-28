import { NextResponse } from "next/server";
import { catalogCategorySchema } from "@hub/api-client";
import { z } from "zod";
import { allowAppRequest, listAppRequests, setAppRequest } from "../../../../server/app-requests";
import { packageNameSchema, readLimitedJson } from "../../../../server/app-requests-catalog";
import { apiError, hasExpectedOrigin, requestId } from "../../../../server/http";
import { hubConfig } from "../../../../server/runtime";

export const maxDuration = 60;

const requestSchema = z.strictObject({
  packageName: packageNameSchema, visitorId: z.uuid(), requested: z.boolean()
});

function success(body: unknown, id: string) {
  return NextResponse.json(body, { headers: { "cache-control": "no-store", "x-request-id": id } });
}

function limited(id: string) {
  return apiError(429, "RATE_LIMITED", id, "Too many requests. Try again later.");
}

function unavailable(id: string) {
  return apiError(503, "REQUESTS_UNAVAILABLE", id, "App requests are temporarily unavailable.");
}

export async function GET(request: Request) {
  const id = requestId(request);
  const params = new URL(request.url).searchParams;
  const query = params.get("q")?.trim() ?? "";
  const category = catalogCategorySchema.optional().safeParse(params.get("category") ?? undefined);
  const browse = params.get("browse") ?? "0";
  const offset = params.get("offset") ?? "0";
  if (!category.success || !/^[01]$/.test(browse) || !/^(0|[1-9]\d{0,5})$/.test(offset)
    || (offset !== "0" && !query && !category.data && browse !== "1")) {
    return apiError(400, "INVALID_QUERY", id, "Check the category and pagination options.");
  }
  if (query && (query.length < 2 || query.length > 255 || /\p{Cc}/u.test(query))) {
    return apiError(400, "INVALID_QUERY", id, "Search by name or package using 2 to 255 characters.");
  }
  try {
    if (!await allowAppRequest(request)) return limited(id);
    return success(await listAppRequests(query, { category: category.data, browse: browse === "1", offset: Number(offset) }), id);
  } catch {
    return unavailable(id);
  }
}

export async function POST(request: Request) {
  const id = requestId(request);
  // Native clients omit Origin. Browsers must submit JSON from the configured site.
  if (request.headers.has("origin") && !hasExpectedOrigin(request, hubConfig.hubOrigin)) {
    return apiError(403, "ORIGIN_REJECTED", id, "Request origin was rejected.");
  }
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return apiError(415, "INVALID_CONTENT_TYPE", id, "Send application/json.");
  }
  const input = requestSchema.safeParse(await readLimitedJson(request, 1024).catch(() => null));
  if (!input.success) return apiError(400, "INVALID_REQUEST", id, "Invalid app request.");
  try {
    if (!await allowAppRequest(request, input.data.requested ? input.data.packageName : undefined)) return limited(id);
    const result = await setAppRequest(input.data);
    if (result === "APP_NOT_FOUND") return apiError(404, result, id, "This app is not available for requests.");
    if (result === "APP_ALREADY_AVAILABLE") return apiError(409, result, id, "This app is already available on Dapport.");
    return success(result, id);
  } catch {
    return unavailable(id);
  }
}

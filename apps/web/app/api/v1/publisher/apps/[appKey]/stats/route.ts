import { NextResponse } from "next/server";
import { z } from "zod";
import { getAppRequestCounts } from "@/server/app-requests";
import { apiError, requestId } from "@/server/http";
import { database } from "@/server/runtime";
import { getCurrentSession } from "@/server/session-service";

export async function GET(request: Request, context: { params: Promise<{ appKey: string }> }) {
  const id = requestId(request);
  const session = await getCurrentSession();
  if (!session) return apiError(401, "SESSION_REQUIRED", id, "Sign in to see app activity.");
  const { appKey } = await context.params;
  if (!z.uuid().safeParse(appKey).success) return apiError(400, "INVALID_APP", id, "Invalid app.");
  const [app] = await database<{ package_name: string; views: string; install_intents: string }[]>`
    select a.package_name, coalesce(m.views,0)::text as views, coalesce(m.install_intents,0)::text as install_intents
    from hub.apps a left join hub.app_web_metrics m on m.app_id = a.id
    where a.id = ${appKey} and a.publisher_id = ${session.publisherId}
      and a.claim_status = 'verified' and a.revoked_at is null and a.suspended_at is null
  `;
  if (!app) return apiError(404, "APP_NOT_FOUND", id, "App not found.");
  const requests = await getAppRequestCounts([app.package_name]);
  return NextResponse.json({
    views: Number(app.views), installIntents: Number(app.install_intents),
    requests: requests.get(app.package_name) ?? 0
  }, { headers: { "cache-control": "no-store" } });
}

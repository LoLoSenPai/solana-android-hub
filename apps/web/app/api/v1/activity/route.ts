import { z } from "zod";
import { hasExpectedOrigin } from "@/server/http";
import { database, hubConfig } from "@/server/runtime";
import { enforceRateLimit } from "@/server/security-service";

const event = z.object({
  slug: z.string().regex(/^[a-z0-9-]{1,140}$/),
  type: z.enum(["view", "install"])
}).strict();

export async function POST(request: Request) {
  if (!hasExpectedOrigin(request, hubConfig.hubOrigin)) return new Response(null, { status: 403 });
  if (Number(request.headers.get("content-length")) > 512) return new Response(null, { status: 413 });
  const input = event.safeParse(await request.json().catch(() => null));
  if (!input.success) return new Response(null, { status: 400 });
  if (!await enforceRateLimit({ request, routeClass: "publisher_discovery", subject: "web-metrics", limit: 60, windowSeconds: 60 })) {
    return new Response(null, { status: 429 });
  }
  const { slug, type } = input.data;
  await database`
    insert into hub.app_web_metrics (app_id, views, install_intents)
    select a.id, ${type === "view" ? 1 : 0}::bigint, ${type === "install" ? 1 : 0}::bigint
    from hub.apps a
    where a.slug = ${slug} and a.distribution_enabled and a.claim_status = 'verified'
      and a.revoked_at is null and a.suspended_at is null
      and exists (select 1 from hub.releases r join hub.release_approvals p on p.release_id = r.id
        where r.app_id = a.id and r.validation_status = 'server_binary_valid' and r.publication_status = 'published'
        and r.quarantine_code is null and p.source = 'official_provider' and p.status = 'verified_approved' and p.superseded_at is null)
    on conflict (app_id) do update set views = hub.app_web_metrics.views + excluded.views,
      install_intents = hub.app_web_metrics.install_intents + excluded.install_intents
  `;
  return new Response(null, { status: 204 });
}

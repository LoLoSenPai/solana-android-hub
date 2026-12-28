import type { AppEnvironment, CatalogCategory, GameGenre, PublisherLinks } from "@hub/domain";
import type { HubSql } from "./client";

export interface PublisherAppSummary {
  id: string;
  appMint: string;
  slug: string;
  name: string;
  packageName: string;
  iconUrl: string | null;
  claimStatus: string;
  distributionEnabled: boolean;
  releasePolicy: string;
  consentStatus: string | null;
  releaseCount: string;
  category: CatalogCategory;
  genres: readonly GameGenre[];
  publisherLinks: PublisherLinks;
}

export class PublisherOperationsRepository {
  public constructor(private readonly sql: HubSql) {}

  public async listApps(publisherId: string, environment: AppEnvironment): Promise<readonly PublisherAppSummary[]> {
    const rows = await this.sql<{
      id: string; app_mint: string; slug: string; name: string; package_name: string; icon_uri: string | null; claim_status: string;
      distribution_enabled: boolean; release_policy: string; consent_status: string | null; release_count: string;
      primary_category: CatalogCategory | null; tags: GameGenre[] | null;
      publisher_links: unknown;
    }[]>`
      select a.id, a.app_mint, a.slug, a.name, a.package_name, a.icon_uri, a.claim_status, a.distribution_enabled, a.release_policy,
        consent.status as consent_status, count(r.id)::text as release_count,
        classification.primary_category, classification.tags,
        coalesce(publisher_links.links, '{}'::jsonb) as publisher_links
      from hub.apps a
      left join hub.releases r on r.app_id = a.id
      left join hub.app_classifications classification on classification.app_id = a.id
      left join lateral (
        select jsonb_object_agg(link.link_type::text, link.url) as links
        from hub.app_publisher_links link where link.app_id = a.id
      ) publisher_links on true
      left join lateral (
        select status from hub.distribution_consents where app_id = a.id
          and environment = ${environment}::hub.app_environment and superseded_at is null
        order by created_at desc limit 1
      ) consent on true
      where a.publisher_id = ${publisherId}
      group by a.id, consent.status, classification.primary_category, classification.tags, publisher_links.links order by a.updated_at desc
    `;
    return rows.map((row) => ({
      id: row.id,
      appMint: row.app_mint,
      slug: row.slug,
      name: row.name,
      packageName: row.package_name,
      iconUrl: row.icon_uri,
      claimStatus: row.claim_status,
      distributionEnabled: row.distribution_enabled,
      releasePolicy: row.release_policy,
      consentStatus: row.consent_status,
      releaseCount: row.release_count,
      category: row.primary_category ?? "other",
      genres: row.tags ?? [],
      publisherLinks: mapPublisherLinks(row.publisher_links)
    }));
  }

  public async latestSync(appId: string, publisherId: string) {
    // Keep diagnostics, URLs and provider responses out of the publisher payload.
    const [sync] = await this.sql<{
      last_success_at: Date | null; completed_at: Date | null;
      status: "running" | "failed" | "partial" | "succeeded" | null;
      store_status: "verified" | "release_not_found" | "not_visible" | "unavailable" | null;
      store_version: string | null;
    }[]>`
      select state.last_success_at, job.completed_at,
        case
          when job.status = 'running' and job.lease_expires_at > now() then 'running'
          when job.status = 'succeeded' then 'succeeded'
          when job.error_code = 'SYNC_INCOMPLETE' then 'partial'
          when job.status is not null then 'failed'
        end as status,
        case when job.result #>> '{officialApproval,status}' in ('verified','release_not_found','not_visible','unavailable')
          then job.result #>> '{officialApproval,status}' end as store_status,
        case when job.result #>> '{officialApproval,versionCode}' ~ '^[1-9][0-9]{0,18}$'
          then job.result #>> '{officialApproval,versionCode}' end as store_version
      from hub.apps a
      left join hub.sync_state state on state.app_id = a.id
      left join lateral (
        select status, completed_at, error_code, lease_expires_at, result from hub.sync_jobs
        where app_id = a.id order by created_at desc, id desc limit 1
      ) job on true
      where a.id = ${appId} and a.publisher_id = ${publisherId}
    `;
    return sync ?? null;
  }

  public async listReleases(appId: string, publisherId: string) {
    return this.sql<{
      id: string; release_mint: string; version_name: string; version_code: string; validation_status: string;
      publication_status: string; quarantine_code: string | null; created_at: Date;
      published_at: Date | null; metadata_checked_at: Date | null; store_confirmed_at: Date | null;
      validation_completed_at: Date | null;
      validation_run_status: string | null; validation_failure_codes: string[];
      is_store_confirmed: boolean; is_live: boolean;
    }[]>`
      select r.id, r.release_mint, r.version_name, r.version_code::text, r.validation_status,
        approval.id is not null and not coalesce(approval.evidence @> '{"retained":true}',false) as is_store_confirmed,
        coalesce(approval.id is not null and r.publication_status = 'published'
          and r.validation_status = 'server_binary_valid' and r.quarantine_code is null
          and a.distribution_enabled and a.claim_status = 'verified' and a.revoked_at is null and a.suspended_at is null
          and not exists (
            select 1 from hub.releases newer join hub.release_approvals proof on proof.release_id = newer.id
            where newer.app_id = r.app_id and newer.version_code > r.version_code
              and newer.publication_status = 'published' and newer.validation_status = 'server_binary_valid'
              and newer.quarantine_code is null and proof.source = 'official_provider'
              and proof.status = 'verified_approved' and proof.superseded_at is null
          ), false) as is_live,
        r.publication_status, r.quarantine_code, r.discovered_at as created_at, r.published_at,
        metadata.completed_at as metadata_checked_at, validation.completed_at as validation_completed_at,
        (select min(proof.created_at) from hub.release_approvals proof where proof.release_id = r.id
          and proof.source = 'official_provider' and proof.status = 'verified_approved') as store_confirmed_at,
        validation.status as validation_run_status, coalesce(validation.failure_codes, array[]::text[]) as validation_failure_codes
      from hub.releases r join hub.apps a on a.id = r.app_id
      left join hub.release_approvals approval on approval.release_id = r.id and approval.source = 'official_provider'
        and approval.status = 'verified_approved' and approval.superseded_at is null
      left join lateral (
        select completed_at from hub.release_validation_runs
        where release_id = r.id and stage = 'metadata' and status = 'succeeded'
        order by created_at desc limit 1
      ) metadata on true
      left join lateral (
        select status, failure_codes, completed_at from hub.release_validation_runs
        where release_id = r.id and stage = 'binary'
        order by created_at desc limit 1
      ) validation on true
      where r.app_id = ${appId} and a.publisher_id = ${publisherId}
        and r.quarantine_code is distinct from 'listing_revision'
      order by r.version_code desc
    `;
  }

  public async revokeDistribution(appId: string, publisherId: string, environment: AppEnvironment): Promise<boolean> {
    return this.sql.begin(async (tx) => {
      const [app] = await tx<{ id: string }[]>`
        select id from hub.apps where id = ${appId} and publisher_id = ${publisherId} for update
      `;
      if (!app) return false;
      await tx`
        update hub.distribution_consents set status = 'revoked', revoked_at = now(), revocation_reason = null
        where app_id = ${appId} and environment = ${environment}::hub.app_environment and status = 'active'
      `;
      await tx`
        update hub.apps set distribution_enabled = false, revoked_at = now(), updated_at = now() where id = ${appId}
      `;
      await tx`
        update hub.releases set publication_status = 'withdrawn', updated_at = now()
        where app_id = ${appId} and publication_status in ('preview', 'published')
      `;
      return true;
    });
  }

  public async ignoreRelease(releaseId: string, publisherId: string): Promise<boolean> {
    const [release] = await this.sql<{ id: string }[]>`
      update hub.releases r set publication_status = 'ignored', updated_at = now()
      from hub.apps a
      where r.id = ${releaseId} and r.app_id = a.id and a.publisher_id = ${publisherId}
        and r.publication_status in ('preview', 'unpublished')
      returning r.id
    `;
    return Boolean(release);
  }

  public async requestApproval(releaseId: string, publisherId: string, publisherWalletId: string, evidenceJson: string): Promise<string | null> {
    const [request] = await this.sql<{ id: string }[]>`
      insert into hub.approval_requests (release_id, publisher_wallet_id, evidence)
      select r.id, ${publisherWalletId}, ${evidenceJson}::jsonb
      from hub.releases r join hub.apps a on a.id = r.app_id
      where r.id = ${releaseId} and a.publisher_id = ${publisherId}
        and not exists (select 1 from hub.approval_requests existing where existing.release_id = r.id and existing.status = 'pending')
      returning id
    `;
    return request?.id ?? null;
  }
}

function mapPublisherLinks(value: unknown): PublisherLinks {
  const links = value !== null && typeof value === "object" ? value as Record<string, unknown> : {};
  const link = (type: keyof PublisherLinks) => typeof links[type] === "string" ? links[type] : null;
  return { website: link("website"), x: link("x"), discord: link("discord"), telegram: link("telegram") };
}

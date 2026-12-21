import type { AppEnvironment } from "@hub/domain";
import type { HubSql } from "./client";

export interface PublicationHealthIssue {
  app: string;
  code: string;
  version: string | null;
  validationId: string | null;
}

export class PublicationHealthRepository {
  public constructor(private readonly sql: HubSql) {}

  public async read(environment: AppEnvironment): Promise<{ issues: PublicationHealthIssue[]; truncated: boolean }> {
    const issueLimit = 25;
    const rows = await this.sql<{ app: string; code: string; version: string | null; validation_id: string | null }[]>`
      with eligible_apps as (
        select a.id, a.slug, a.package_name, a.release_policy, dc.verified_at as consented_at
        from hub.apps a
        join hub.distribution_consents dc on dc.app_id = a.id
          and dc.environment = ${environment}::hub.app_environment and dc.status = 'active' and dc.superseded_at is null
        where a.claim_status = 'verified' and a.distribution_enabled and a.suspended_at is null and a.revoked_at is null
          and exists (select 1 from hub.app_claims c where c.app_id = a.id and c.status = 'verified' and c.superseded_at is null)
      ), validation_issues as (
        select a.slug as app, r.version_code::text as version, v.correlation_id as validation_id,
          case
            when r.quarantined then 'RELEASE_QUARANTINED'
            when r.validation_status = 'server_binary_valid' then
              case when a.release_policy = 'automatic' and greatest(a.consented_at, r.discovered_at) < now() - interval '1 hour'
                and (${environment} <> 'production' or r.confirmed) then 'AUTOMATIC_PUBLICATION_PENDING' end
            when v.status = 'failed' and 'VALIDATOR_DISPATCH_FAILED' = any(v.failure_codes) then
              case when v.observed->>'detail' ~ '^VALIDATOR_DISPATCH_HTTP_[1-5][0-9]{2}$'
                then v.observed->>'detail' else 'VALIDATOR_DISPATCH_FAILED' end
            when v.status = 'failed' and 'VALIDATOR_TIMEOUT' = any(v.failure_codes) then 'VALIDATOR_TIMEOUT'
            when v.status = 'failed' and 'VALIDATOR_RUNNER_FAILED' = any(v.failure_codes) then 'VALIDATOR_RUNNER_FAILED'
            when v.status = 'failed' and 'MANIFEST_INVALID' = any(v.failure_codes) then 'MANIFEST_INVALID'
            when v.status = 'queued' and (v.created_at < now() - interval '45 minutes' or previous.timed_out)
              then 'VALIDATOR_OVERDUE'
            when v.status = 'running' and coalesce(v.started_at, v.created_at) < now() - interval '45 minutes'
              then 'VALIDATOR_OVERDUE'
            when a.release_policy = 'automatic' and v.correlation_id is null
              and greatest(a.consented_at, r.discovered_at) < now() - interval '1 hour' then 'VALIDATOR_NOT_STARTED'
          end as code
        from eligible_apps a
        join lateral (
          -- A newer upload awaiting Solana must not hide a blocked store-confirmed release.
          select candidate.*, row_number() over (
            order by version_code desc, quarantined desc, publication_status = 'published' desc, discovered_at desc, id desc
          ) as position
          from (
            select rel.id, rel.validation_status, rel.publication_status, rel.version_code, rel.discovered_at,
              rel.validation_status = 'quarantined' or rel.quarantine_code is not null as quarantined,
              proof.id is not null as confirmed
            from hub.releases rel
            left join hub.release_approvals proof on proof.release_id = rel.id and proof.source = 'official_provider'
              and proof.status = 'verified_approved' and proof.superseded_at is null and not proof.evidence @> '{"retained":true}'
            where rel.app_id = a.id and rel.publication_status in ('unpublished', 'published')
              and rel.quarantine_code is distinct from 'listing_revision' and rel.validation_status <> 'discovered'
          ) candidate
        ) r on (r.position = 1 and r.quarantined)
          or (r.publication_status = 'unpublished' and not r.quarantined and (r.position = 1 or r.confirmed))
        left join lateral (
          select id, correlation_id, status, observed, failure_codes, created_at, started_at
          from hub.release_validation_runs
          where release_id = r.id and stage = 'binary' and provider = 'github_actions_ephemeral'
          order by created_at desc, id desc limit 1
        ) v on true
        left join lateral (
          select status = 'failed' and 'VALIDATOR_TIMEOUT' = any(failure_codes) as timed_out
          from hub.release_validation_runs
          where v.status = 'queued' and release_id = r.id and stage = 'binary' and provider = 'github_actions_ephemeral'
            and (created_at, id) < (v.created_at, v.id)
          order by created_at desc, id desc limit 1
        ) previous on true
      ), store_checks as (
        select j.app_id, j.id, j.completed_at, j.created_at,
          j.result #>> '{officialApproval,status}' as status,
          j.result #>> '{officialApproval,versionCode}' as version
        from eligible_apps a join hub.sync_jobs j on j.app_id = a.id
        where ${environment} = 'production' and j.status in ('succeeded', 'failed') and j.completed_at is not null
          and j.result #>> '{officialApproval,androidPackage}' = a.package_name
          and j.result #>> '{officialApproval,sourceReference}' = 'https://dappstore.solanamobile.com/graphql#explore'
          and j.result #>> '{officialApproval,status}' in ('verified', 'release_not_found', 'not_visible')
      ), latest_store_check as (
        select distinct on (app_id) app_id, status, version, completed_at from store_checks
        order by app_id, completed_at desc, created_at desc, id desc
      ), store_issues as (
        select a.slug as app, s.version, null::uuid as validation_id,
          case
            when s.status = 'not_visible' and proof.superseded_at <= s.completed_at then 'OFFICIAL_STORE_REMOVAL_CONFIRMED'
            when s.status = 'release_not_found' and s.version ~ '^[1-9][0-9]*$'
              and history.prior > coalesce(history.last_change, '-infinity'::timestamptz) then 'OFFICIAL_RELEASE_NOT_FOUND'
          end as code
        from latest_store_check s join eligible_apps a on a.id = s.app_id
        left join lateral (
          -- Any active proof, including a retained version, rules out a confirmed removal.
          select p.superseded_at from hub.releases r join hub.release_approvals p on p.release_id = r.id
          where r.app_id = s.app_id and p.source = 'official_provider' and p.status = 'verified_approved'
          order by p.superseded_at desc nulls first limit 1
        ) proof on s.status = 'not_visible'
        left join lateral (
          -- Two observations at least two hours apart, uninterrupted by a different version or status.
          select max(c.completed_at) filter (where c.completed_at <= s.completed_at - interval '2 hours') as prior,
            max(c.completed_at) filter (where (c.status, c.version) is distinct from (s.status, s.version)) as last_change
          from store_checks c where c.app_id = s.app_id
        ) history on s.status = 'release_not_found'
        where s.status in ('not_visible', 'release_not_found')
      ), sync_issues as (
        select a.slug as app, null::text as version, null::uuid as validation_id,
          case when s.completed_at is null or s.completed_at < now() - interval '2 hours'
            then 'SCHEDULED_SYNC_OVERDUE'
            when s.status = 'failed' and s.error_code <> 'SYNC_INCOMPLETE'
              and coalesce(state.last_success_at, a.consented_at) < now() - interval '2 hours'
              then 'RELEASE_SYNC_FAILED'
          end as code
        from eligible_apps a
        left join hub.sync_state state on state.app_id = a.id
        left join lateral (
          select status, completed_at, error_code
          from hub.sync_jobs
          where app_id = a.id and kind = 'scheduled' and completed_at is not null
          order by created_at desc, id desc limit 1
        ) s on true
        where a.consented_at < now() - interval '2 hours'
      )
      select app, code, version, validation_id from (
        select * from validation_issues union all select * from sync_issues union all select * from store_issues
      ) issues
      where code is not null
      order by (code like 'VALIDATOR_DISPATCH_%') desc, app, code
      limit ${issueLimit + 1}
    `;
    return {
      issues: rows.slice(0, issueLimit).map((row) => ({
        app: row.app, code: row.code, version: row.version, validationId: row.validation_id
      })),
      truncated: rows.length > issueLimit
    };
  }
}

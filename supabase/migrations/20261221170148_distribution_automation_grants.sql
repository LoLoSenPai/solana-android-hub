-- A separately confirmed publisher instruction supplements one existing
-- consent. Never alter the original wallet message, its policy or signature.
create table hub.distribution_automation_grants (
  consent_id uuid primary key references hub.distribution_consents(id) on delete restrict,
  recorded_by text not null check (length(btrim(recorded_by)) between 1 and 150),
  reason text not null check (length(btrim(reason)) between 1 and 1000),
  recorded_at timestamptz not null default now(),
  revoked_at timestamptz check (revoked_at >= recorded_at)
);

alter table hub.distribution_automation_grants enable row level security;
alter table hub.distribution_automation_grants force row level security;
revoke all on hub.distribution_automation_grants from public, anon, authenticated, service_role, hub_backend;
grant select on hub.distribution_automation_grants to hub_backend;
create policy automation_grants_backend_read on hub.distribution_automation_grants
  for select to hub_backend using (true);

-- Only operators can record or revoke supplemental instructions. The web
-- backend can read them and cannot extend one to another app or consent.
create view hub.automatic_distribution_consents with (security_invoker = true) as
  select dc.id, dc.app_id, dc.environment
  from hub.distribution_consents dc
  where dc.status = 'active' and dc.superseded_at is null and dc.revoked_at is null
    and (dc.release_policy = 'automatic' or exists (
      select 1 from hub.distribution_automation_grants g
      where g.consent_id = dc.id and g.revoked_at is null
    ));

revoke all on hub.automatic_distribution_consents from public, anon, authenticated, service_role, hub_backend;
grant select on hub.automatic_distribution_consents to hub_backend;

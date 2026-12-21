-- Cumulative public web events only. No visitor IDs, URLs or event history.
create table hub.app_web_metrics (
  app_id uuid primary key references hub.apps(id) on delete cascade,
  views bigint not null default 0 check (views >= 0),
  install_intents bigint not null default 0 check (install_intents >= 0)
);
alter table hub.app_web_metrics enable row level security;
alter table hub.app_web_metrics force row level security;
revoke all on hub.app_web_metrics from public, anon, authenticated, service_role;
grant select, insert, update on hub.app_web_metrics to hub_backend;
create policy app_web_metrics_backend on hub.app_web_metrics for all to hub_backend using (true) with check (true);

-- Metadata is taken from the server-verified public listing, never from a visitor.
create table hub.app_requests (
  environment hub.app_environment not null,
  package_name text not null,
  visitor_hash bytea not null,
  display_name text not null,
  publisher text,
  requested_at timestamptz not null default now(),
  primary key (environment, package_name, visitor_hash),
  constraint app_requests_package_format check (
    char_length(package_name) <= 255 and package_name ~ '^[A-Za-z][A-Za-z0-9_]*([.][A-Za-z][A-Za-z0-9_]*)+$'
  ),
  constraint app_requests_hash_length check (octet_length(visitor_hash) = 32),
  constraint app_requests_name_length check (char_length(display_name) between 1 and 255),
  constraint app_requests_publisher_length check (publisher is null or char_length(publisher) between 1 and 255)
);

alter table hub.app_requests enable row level security;
alter table hub.app_requests force row level security;
revoke all on hub.app_requests from public, anon, authenticated, service_role, hub_backend;
grant select, insert, delete on hub.app_requests to hub_backend;
create policy app_requests_backend_only on hub.app_requests
  for all to hub_backend using (true) with check (true);

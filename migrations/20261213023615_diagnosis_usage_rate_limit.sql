-- Blackbox: per-user AI diagnosis usage, for rate limiting Bedrock calls.
-- Only the app's server route touches this table (service_role, which
-- bypasses RLS). No grants and no policies for anon/authenticated, so
-- users cannot read, insert, or delete their own usage rows to dodge
-- the limit.

create table public.diagnosis_usage (
  id         uuid primary key default gen_random_uuid(),
  owner_id   text not null references auth."user"(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index diagnosis_usage_owner_created_idx
  on public.diagnosis_usage (owner_id, created_at desc);

alter table public.diagnosis_usage enable row level security;

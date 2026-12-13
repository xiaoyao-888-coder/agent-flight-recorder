-- Blackbox: saved agent runs and their public share links.
-- Owners can CRUD only their own rows (RLS). Public share reads go through
-- the app's server route, which validates the token with service_role;
-- anon gets no grant on either table.

create table public.runs (
  id            uuid primary key default gen_random_uuid(),
  owner_id      text not null default auth.uid() references auth."user"(id) on delete cascade,
  title         text not null,
  source_format text not null,
  trace         jsonb not null,
  findings      jsonb not null default '[]'::jsonb,
  summary       jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);

create index runs_owner_created_idx on public.runs (owner_id, created_at desc);

alter table public.runs enable row level security;

create policy "runs_select_own" on public.runs for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "runs_insert_own" on public.runs for insert
  to authenticated with check ((select auth.uid()) = owner_id);
create policy "runs_update_own" on public.runs for update
  to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "runs_delete_own" on public.runs for delete
  to authenticated using ((select auth.uid()) = owner_id);

grant select, insert, update, delete on public.runs to authenticated;

create table public.shares (
  id         uuid primary key default gen_random_uuid(),
  run_id     uuid not null references public.runs(id) on delete cascade,
  owner_id   text not null default auth.uid() references auth."user"(id) on delete cascade,
  token      text not null unique,
  created_at timestamptz not null default now()
);

create index shares_owner_idx on public.shares (owner_id);
create index shares_run_idx on public.shares (run_id);

alter table public.shares enable row level security;

create policy "shares_select_own" on public.shares for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "shares_insert_own" on public.shares for insert
  to authenticated
  with check (
    (select auth.uid()) = owner_id
    and exists (
      select 1 from public.runs r
      where r.id = run_id and r.owner_id = (select auth.uid())
    )
  );
create policy "shares_delete_own" on public.shares for delete
  to authenticated using ((select auth.uid()) = owner_id);

grant select, insert, delete on public.shares to authenticated;

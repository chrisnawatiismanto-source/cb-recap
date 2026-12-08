create table public.app_users (
  email text primary key check (email = lower(email)),
  is_admin boolean not null default false,
  added_at timestamptz not null default now()
);
create table public.batches (
  batch uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('INV1822','INV2324','INV','PEN','PAY','OFF','CHK')),
  sheet_name text not null,
  header jsonb not null default '[]',
  row_count int not null default 0,
  active boolean not null default false,
  uploaded_at timestamptz not null default now(),
  uploaded_by text default (auth.jwt()->>'email')
);
create unique index batches_one_active on public.batches(kind) where active;
create table public.src_rows (
  id bigint generated always as identity primary key,
  batch uuid not null references public.batches(batch) on delete cascade,
  kind text not null,
  code text not null,
  d jsonb not null
);
create index src_rows_code on public.src_rows(code);
create index src_rows_batch on public.src_rows(batch);
create function public.is_member() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_users where email = lower(auth.jwt()->>'email'));
$$;
create function public.is_admin() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_users where email = lower(auth.jwt()->>'email') and is_admin);
$$;
alter table public.app_users enable row level security;
alter table public.batches enable row level security;
alter table public.src_rows enable row level security;
create policy "members read users" on public.app_users for select to authenticated using (public.is_member());
create policy "members read batches" on public.batches for select to authenticated using (public.is_member());
create policy "admins add batches" on public.batches for insert to authenticated with check (public.is_admin() and not active);
create policy "members read rows" on public.src_rows for select to authenticated using (public.is_member());
create policy "admins add rows" on public.src_rows for insert to authenticated with check (
  public.is_admin() and exists (select 1 from public.batches b where b.batch = src_rows.batch and not b.active and b.kind = src_rows.kind));
create function public.activate_batch(p_batch uuid) returns void language plpgsql security definer set search_path = '' as $$
declare k text; n int;
begin
  if not public.is_admin() then raise exception 'Only admins can upload data'; end if;
  select kind into k from public.batches where batch = p_batch and not active;
  if k is null then raise exception 'Upload not found'; end if;
  select count(*) into n from public.src_rows where batch = p_batch;
  delete from public.batches where kind = k and batch <> p_batch;
  update public.batches set active = true, row_count = n where batch = p_batch;
end $$;
create function public.doctor_rows(p_code text) returns table(kind text, d jsonb) language sql stable security invoker set search_path = '' as $$
  select r.kind, r.d from public.src_rows r join public.batches b on b.batch = r.batch and b.active
  where r.code = upper(trim(p_code)) order by r.id;
$$;
create function public.doctor_list() returns table(code text, name text) language sql stable security invoker set search_path = '' as $$
  select r.code, max(r.d->>0) from public.src_rows r join public.batches b on b.batch = r.batch and b.active and b.kind = 'CHK'
  group by r.code order by r.code;
$$;
revoke execute on function public.activate_batch(uuid) from public, anon;
revoke execute on function public.doctor_rows(text) from public, anon;
revoke execute on function public.doctor_list() from public, anon;
revoke all on public.app_users, public.batches, public.src_rows from anon;

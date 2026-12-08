-- v2.4: keep CHKBUD building blocks in a small summary table, updated by triggers, so "Saldo all doctors"
-- reads a few thousand rows instead of scanning every invoice (that took over 8 s on the free database).
create table if not exists public.saldo_sum (
  batch uuid not null references public.batches(batch) on delete cascade,
  code text not null, item text not null, amt numeric not null default 0,
  primary key (batch, code, item));
alter table public.saldo_sum enable row level security;   -- read only through saldo_parts()
revoke all on public.saldo_sum from anon, authenticated;

create or replace function public.saldo_rows(t text) returns text language sql immutable as $f$
  select format($q$
    select x.batch, x.code, x.item, sum(x.amt) amt from (
      select r.batch, r.code,
        case r.kind when 'INV1822' then r.d->>'status budget4' when 'PAY' then 'pay' || left(r.d->>'CB Date', 4) when 'OFF' then 'offset' else r.c->>'status cb' end item,
        public.num(case r.kind when 'PEN' then r.c->'Fee cb' when 'INV1822' then r.d->'saldo cb' when 'PAY' then r.d->'Amount' when 'OFF' then r.d->'Amount' else r.c->'saldo cb' end) amt
      from %s r
      where r.kind in ('INV1822', 'INV2324', 'INV', 'PEN', 'OFF') or (r.kind = 'PAY' and r.d->>'CB Date' ~ '^\d{4}-')
    ) x where x.code is not null and x.item is not null group by 1, 2, 3 $q$, t);
$f$;

create or replace function public.saldo_sum_ins() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  execute 'insert into public.saldo_sum (batch, code, item, amt) select s.* from (' || public.saldo_rows('new_rows') || ') s
    join public.batches b on b.batch = s.batch
    on conflict (batch, code, item) do update set amt = public.saldo_sum.amt + excluded.amt';
  return null;
end $$;
create or replace function public.saldo_sum_del() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- rows of a retired upload are being purged: its summary goes with the batch, so skip
  execute 'insert into public.saldo_sum (batch, code, item, amt) select s.batch, s.code, s.item, -s.amt from (' || public.saldo_rows('old_rows') || ') s
    join public.batches b on b.batch = s.batch and not b.retired
    on conflict (batch, code, item) do update set amt = public.saldo_sum.amt + excluded.amt';
  return null;
end $$;
create or replace function public.saldo_sum_upd() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  execute 'insert into public.saldo_sum (batch, code, item, amt) select s.batch, s.code, s.item, sum(s.amt) from (
      select batch, code, item, -amt amt from (' || public.saldo_rows('old_rows') || ') o
      union all select batch, code, item, amt from (' || public.saldo_rows('new_rows') || ') n) s
    join public.batches b on b.batch = s.batch group by 1, 2, 3
    on conflict (batch, code, item) do update set amt = public.saldo_sum.amt + excluded.amt';
  return null;
end $$;
drop trigger if exists rows_saldo_ins on public.rows;
drop trigger if exists rows_saldo_del on public.rows;
drop trigger if exists rows_saldo_upd on public.rows;
create trigger rows_saldo_ins after insert on public.rows referencing new table as new_rows for each statement execute function public.saldo_sum_ins();
create trigger rows_saldo_del after delete on public.rows referencing old table as old_rows for each statement execute function public.saldo_sum_del();
create trigger rows_saldo_upd after update on public.rows referencing old table as old_rows new table as new_rows for each statement execute function public.saldo_sum_upd();

-- one-time fill from what is already there (only uploads that are not retired)
truncate public.saldo_sum;
do $$ begin
  execute 'insert into public.saldo_sum (batch, code, item, amt) ' ||
    public.saldo_rows('(select r.* from public.rows r join public.batches b on b.batch = r.batch and not b.retired)');
end $$;

-- All CHKBUD building blocks of the live uploads, as one JSON array (one call, no paging).
drop function if exists public.saldo_parts();
create function public.saldo_parts() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', code, 'item', item, 'amt', amt)), '[]')
  from (select s.code, s.item, sum(s.amt) amt from public.saldo_sum s join public.batches b on b.batch = s.batch and b.active
        where (select public.is_member()) group by 1, 2 having sum(s.amt) <> 0) x;
$$;
revoke execute on function public.saldo_parts() from public, anon;
grant execute on function public.saldo_parts() to authenticated;

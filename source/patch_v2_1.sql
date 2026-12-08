-- v2.1: switching an upload live is instant; old rows are removed afterwards in small steps (each request has an 8 s limit).
select set_config('app.bulk', 'on', false);

drop table public.src_rows;   -- v1 storage, replaced by public.rows
drop function public.activate_batch(uuid);
drop function public.doctor_rows(text);
drop function public.doctor_list();

alter table public.batches add column retired boolean not null default false;
-- v1 batches (their rows were in src_rows) and the two stalled INV18-22 uploads are retired
update public.batches b set active = false, retired = true
  where (b.active and not exists (select 1 from public.rows r where r.batch = b.batch))
     or (not b.active and b.kind = 'INV1822');
delete from public.batches where retired;

create or replace function public.activate_batch2(p_batch uuid, p_replace boolean) returns void language plpgsql security definer set search_path = '' as $$
declare k text; n int; t timestamptz;
begin
  if not public.is_admin() then raise exception 'Only admins can upload data'; end if;
  select kind, uploaded_at into k, t from public.batches where batch = p_batch and not active and not retired;
  if k is null then raise exception 'Upload not found'; end if;
  select count(*) into n from public.rows where batch = p_batch;
  if p_replace then
    update public.batches set active = false, retired = true where kind = k and batch <> p_batch and active;
  end if;
  -- earlier uploads of this kind that never finished
  update public.batches set retired = true where kind = k and not active and not retired and batch <> p_batch and uploaded_at < t;
  update public.batches set active = true, row_count = n where batch = p_batch;
end $$;

-- Remove rows of retired uploads, 5000 per call. Returns how many were removed (0 when done).
create function public.purge_retired() returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.is_admin() then raise exception 'Only admins can upload data'; end if;
  perform set_config('app.bulk', 'on', true);
  with t as (select r.id from public.rows r join public.batches b on b.batch = r.batch and b.retired limit 5000)
  delete from public.rows x using t where x.id = t.id;
  get diagnostics n = row_count;
  if n = 0 then delete from public.batches b where b.retired; end if;
  return n;
end $$;

-- Fresh statistics keep the formula lookups on their indexes.
create function public.refresh_stats() returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only admins can upload data'; end if;
  analyze public.rows;
end $$;

revoke execute on function public.purge_retired(), public.refresh_stats() from public, anon;
grant execute on function public.purge_retired(), public.refresh_stats() to authenticated;
analyze public.rows;

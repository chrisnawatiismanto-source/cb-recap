-- v2.12: "Replace only the dates in this sheet" also for INV PENAGIHAN (date column Invoice Date2).
create or replace function public.delete_period(p_kind text, p_from text, p_to text, p_keep uuid, p_after bigint)
returns bigint language plpgsql security definer set search_path = '' as $$
declare col text; last bigint;
begin
  if not public.is_admin() then raise exception 'Only admins can upload data'; end if;
  col := case p_kind when 'PYLIST' then 'Payment Date' when 'PAY' then 'CB Date' when 'INV' then 'Inv Date' when 'PEN' then 'Invoice Date2' end;
  if col is null then raise exception 'Replacing by date is not available for %', p_kind; end if;
  perform set_config('app.bulk', 'on', true);   -- like an upload: not in Change history
  select max(id) into last from (select id from public.rows where kind = p_kind and id > p_after order by id limit 3000) t;
  if last is null then return null; end if;
  with del as (
    delete from public.rows r using public.batches b
    where r.kind = p_kind and r.id > p_after and r.id <= last
      and b.batch = r.batch and b.active and r.batch <> p_keep
      and left(r.d->>col, 10) between p_from and p_to
    returning r.batch)
  update public.batches x set row_count = x.row_count - c.n
  from (select batch, count(*) n from del group by batch) c where x.batch = c.batch;
  return last;
end $$;
select 'patch_v2_12 ok' as result;

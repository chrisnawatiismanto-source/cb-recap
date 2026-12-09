-- v2.10: the "show all" search (empty box) as a plain query; the old one-size plan scanned every row.
create or replace function public.search_rows(p_kind text, p_q text) returns setof public.rows
language plpgsql stable security invoker set search_path = '' as $$
begin
  if coalesce(trim(p_q), '') = '' then
    return query select r.* from public.rows r join public.batches b on b.batch = r.batch and b.active
      where r.kind = p_kind order by r.id limit 200;
  else
    return query select * from public.search_fast(p_kind, p_q);
  end if;
end $$;
select 'patch_v2_10 ok' as result;

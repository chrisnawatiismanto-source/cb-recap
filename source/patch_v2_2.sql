-- v2.2: recalculation skips old/unfinished uploads, and can be limited to the invoices linked to one edited lookup row.
drop function if exists public.recalc(text, bigint);
create function public.recalc(p_kind text, p_after bigint, p_field text default null, p_keys text[] default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare ids bigint[];
begin
  if not public.is_admin() then raise exception 'Only admins can recalculate'; end if;
  perform set_config('app.bulk', 'on', true);
  select array_agg(id) into ids from (
    select r.id from public.rows r join public.batches b on b.batch = r.batch and b.active
    where r.kind = p_kind and r.id > coalesce(p_after, 0)
      and (p_field is null or lower(coalesce(r.c->>p_field, r.d->>p_field)) = any(p_keys))
    order by r.id limit 1500) s;
  if ids is null then return null; end if;
  update public.rows r set d = r.d where r.id = any(ids);
  return case when cardinality(ids) < 1500 then null else ids[cardinality(ids)] end;
end $$;
revoke execute on function public.recalc(text, bigint, text, text[]) from public, anon;
grant execute on function public.recalc(text, bigint, text, text[]) to authenticated;

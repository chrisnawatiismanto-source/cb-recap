-- v2.8: faster Edit-data search. Casting every row to text took 5-15 s on the free plan (8 s limit).
-- search_fast: exact matches through indexes (doctor code, invoice no, Inv No, customer code, lookup codes).
create or replace function public.search_fast(p_kind text, p_q text) returns setof public.rows
language plpgsql stable security invoker set search_path = '' as $$
declare q text := trim(coalesce(p_q, '')); w text;
begin
  w := format('r.code = %L', upper(q));
  if p_kind in ('INV1822', 'INV2324', 'INV', 'PEN') then
    w := w || format(' or upper(trim(coalesce(r.d->>''Invoice No'', r.d->>''InvoiceNo''))) = %L', upper(q));
  elsif p_kind = 'PYLIST' then w := w || format(' or lower(r.d->>''Inv No'') = %L', lower(q));
  elsif p_kind in ('CBRATE', 'OMREQ', 'PENMAP') then w := w || format(' or lower(r.d->>''Customer Code'') = %L', lower(q));
  elsif p_kind = 'DOCNAME' then w := w || format(' or lower(r.d->>''Code'') = %L', lower(q));
  end if;
  if p_kind in ('PENMAP', 'PENFEE') then w := w || format(' or lower(r.d->>''OMCode Penagihan'') = %L', lower(q)); end if;
  return query execute format(
    'select r.* from public.rows r join public.batches b on b.batch = r.batch and b.active where r.kind = %L and (%s) order by r.id limit 200',
    p_kind, w);
end $$;

-- search_scan: look inside every column, 3000 rows per call. Returns {"last": id or null when done, "rows": [...]}.
create or replace function public.search_scan(p_kind text, p_q text, p_after bigint) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare last bigint; res jsonb;
begin
  select max(id) into last from (select id from public.rows where kind = p_kind and id > p_after order by id limit 3000) t;
  if last is null then return jsonb_build_object('last', null, 'rows', '[]'::jsonb); end if;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.id), '[]') into res
  from public.rows r join public.batches b on b.batch = r.batch and b.active
  where r.kind = p_kind and r.id > p_after and r.id <= last and (r.d || r.c)::text ilike '%' || trim(p_q) || '%';
  return jsonb_build_object('last', last, 'rows', res);
end $$;

revoke execute on function public.search_fast(text, text), public.search_scan(text, text, bigint) from public, anon;
grant execute on function public.search_fast(text, text), public.search_scan(text, text, bigint) to authenticated;
select 'patch_v2_8 ok' as result;

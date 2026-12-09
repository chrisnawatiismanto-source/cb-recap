-- v2.11: run the search functions as the owner (members checked once). Under row-level security the
-- expression indexes (lower(), upper(), ->>) could not be used, so every search read the whole table.

create or replace function public.search_fast(p_kind text, p_q text) returns setof public.rows
language plpgsql stable security definer set search_path = '' as $$
declare q text := trim(coalesce(p_q, '')); w text;
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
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

create or replace function public.search_scan(p_kind text, p_q text, p_after bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare last bigint; res jsonb;
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  select max(id) into last from (select id from public.rows where kind = p_kind and id > p_after order by id limit 3000) t;
  if last is null then return jsonb_build_object('last', null, 'rows', '[]'::jsonb); end if;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.id), '[]') into res
  from public.rows r join public.batches b on b.batch = r.batch and b.active
  where r.kind = p_kind and r.id > p_after and r.id <= last and (r.d || r.c)::text ilike '%' || trim(p_q) || '%';
  return jsonb_build_object('last', last, 'rows', res);
end $$;

create or replace function public.search_rows(p_kind text, p_q text) returns setof public.rows
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  if coalesce(trim(p_q), '') = '' then
    return query select r.* from public.rows r join public.batches b on b.batch = r.batch and b.active
      where r.kind = p_kind order by r.id limit 200;
  else
    return query select * from public.search_fast(p_kind, p_q);
  end if;
end $$;

create or replace function public.find_invoices(p_nos text[]) returns setof public.rows
language sql stable security definer set search_path = '' as $$
  select r.* from public.rows r join public.batches b on b.batch = r.batch and b.active
  where (select public.is_member()) and r.kind in ('INV1822', 'INV2324', 'INV', 'PEN')
    and upper(trim(coalesce(r.d->>'Invoice No', r.d->>'InvoiceNo'))) = any (select upper(trim(x)) from unnest(p_nos) x)
  order by r.id;
$$;

select 'patch_v2_11 ok' as result;

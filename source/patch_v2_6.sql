-- v2.6: find invoice rows by a list of invoice numbers (for "Delete invoices from a list").
create index if not exists rows_invno on public.rows (upper(trim(coalesce(d->>'Invoice No', d->>'InvoiceNo'))))
  where kind in ('INV1822', 'INV2324', 'INV', 'PEN');

create or replace function public.find_invoices(p_nos text[]) returns setof public.rows
language sql stable security invoker set search_path = '' as $$
  select r.* from public.rows r join public.batches b on b.batch = r.batch and b.active
  where r.kind in ('INV1822', 'INV2324', 'INV', 'PEN')
    and upper(trim(coalesce(r.d->>'Invoice No', r.d->>'InvoiceNo'))) = any (select upper(trim(x)) from unnest(p_nos) x)
  order by r.id;
$$;
revoke execute on function public.find_invoices(text[]) from public, anon;
grant execute on function public.find_invoices(text[]) to authenticated;
select 'patch_v2_6 ok' as result;

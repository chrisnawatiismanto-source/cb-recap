-- v2.15: the cb rate and fee lookups ignore spaces at the end of the category ("IOM" finds "IOM ").
-- A rate with exactly the same category still wins, so invoices that already find a rate keep it.
do $p$
declare def text := pg_get_functiondef('public.calc_row()'::regprocedure); i int; n text;
  a text[] := array[
    $a$public.xeq(x.d->'Category2', d->'Category2') and$a$,
    $a$public.in_range(d->'Inv Date', x.d->'Start date', x.d->'End Date')
        order by x.id + 0$a$,
    $a$public.xeq(x.d->'Category2Description', d->'Category2Description')
$a$,
    $a$public.in_range(d->'Invoice Date2', x.d->'Validity Start', x.d->'Validity End')
        order by x.id + 0$a$];
  b text[] := array[
    $b$public.xeq(to_jsonb(rtrim(x.d->>'Category2')), to_jsonb(rtrim(d->>'Category2'))) and$b$,
    $b$public.in_range(d->'Inv Date', x.d->'Start date', x.d->'End Date')
        order by public.xeq(x.d->'Category2', d->'Category2') desc, x.id + 0$b$,
    $b$public.xeq(to_jsonb(rtrim(x.d->>'Category2Description')), to_jsonb(rtrim(d->>'Category2Description')))
$b$,
    $b$public.in_range(d->'Invoice Date2', x.d->'Validity Start', x.d->'Validity End')
        order by public.xeq(x.d->'Category2Description', d->'Category2Description') desc, x.id + 0$b$];
begin
  if position('rtrim(x.d->>''Category2'')' in def) > 0 then return; end if;
  for i in 1..4 loop
    n := replace(def, a[i], b[i]);
    if n = def then raise exception 'calc_row has changed (part %); patch not applied', i; end if;
    def := n;
  end loop;
  execute def;
end $p$;
select 'patch_v2_15 ok' as result;

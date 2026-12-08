-- v2.3: (1) a typed (hand-entered) value now also wins when a row is recalculated, not only at upload;
-- (2) saldo_parts() gives the CHKBUD building blocks per doctor, calculated live from the invoices, payments and offsets.
create or replace function public.calc_row() returns trigger language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  d jsonb := new.d; o jsonb := coalesce(new.o, '{}'); f jsonb := '{}'; k text; v jsonb; r jsonb;
  code jsonb; rate jsonb; pv jsonb; pd jsonb; bt numeric; fee jsonb; dt jsonb;
begin
  if new.kind in ('INV', 'INV2324', 'PEN') then
    -- f gets each formula result in turn; o (hand-typed) wins over it, and later formulas use the winner.
    if new.kind = 'INV' then
      select x.d->'Doctor Code (rev)' into code from public.rows x join public.batches b on b.batch = x.batch and b.active
        where x.kind = 'OMREQ' and lower(x.d->>'Customer Code') = lower(d->>'Customer Code')
          and lower(x.d->>'Doctor Code') = lower(d->>'Doctor Code')
          and public.xeq(x.d->'Customer Code', d->'Customer Code') and public.xeq(x.d->'Category 1', d->'Category1')
          and public.xeq(x.d->'Doctor Code', d->'Doctor Code') and public.xeq(x.d->'Doctor Name', d->'Doctor')
        order by x.id + 0 limit 1;   -- "+ 0": find matches by index, not by walking the whole table in id order
      f := f || jsonb_build_object('Doctor Code-fnl', coalesce(code, d->'Doctor Code', 'null'));
    end if;
    if new.kind = 'PEN' then
      bt := case when public.num(d->'cn-total') = 0 then public.num(d->'BeforeTax') else public.num(d->'BeforeTax') + public.num(d->'cn-dpp') end;
      f := f || jsonb_build_object('Before tax (fnl)', bt);
      select x.d->'OMCode Penagihan' into code from public.rows x join public.batches b on b.batch = x.batch and b.active
        where x.kind = 'PENMAP' and lower(x.d->>'Customer Code') = lower(d->>'CustomerCode')
          and lower(x.d->>'DoctorCode') = lower(d->>'DoctorCode')
          and public.xeq(x.d->'Customer Code', d->'CustomerCode') and public.xeq(x.d->'DoctorCode', d->'DoctorCode')
          and public.xeq(x.d->'Doctor', d->'Doctor')
        order by x.id + 0 limit 1;   -- "+ 0": find matches by index, not by walking the whole table in id order
      -- Excel falls back to the cell's own previous value; the imported value plays that part.
      f := f || jsonb_build_object('OMCode Penagihan', coalesce(code, d->'OMCode Penagihan', d->'DoctorCode', 'null'));
    end if;
    -- import: a value in the file that differs from the formula was typed by hand, so keep it as an override
    if tg_op = 'INSERT' then
      for k in select jsonb_object_keys(f) loop
        if d ? k and not public.same(d->k, f->k) and not o ? k then o := o || jsonb_build_object(k, d->k); end if;
      end loop;
    end if;
    f := f || (o - array(select jsonb_object_keys(o) except select jsonb_object_keys(f)));

    if new.kind = 'INV' then
      select x.d->'Name' into v from public.rows x join public.batches b on b.batch = x.batch and b.active
        where x.kind = 'DOCNAME' and lower(x.d->>'Code') = lower(f->>'Doctor Code-fnl') order by x.id + 0 limit 1;   -- "+ 0": find matches by index, not by walking the whole table in id order
      f := f || jsonb_build_object('Doctor name-fnl', case when found then coalesce(v, '0') else '"notfound"' end);
      select x.d->'Cb rate' into rate from public.rows x join public.batches b on b.batch = x.batch and b.active
        where x.kind = 'CBRATE' and lower(x.d->>'Customer Code') = lower(d->>'Customer Code')
          and lower(x.d->>'Doctor Code') = lower(f->>'Doctor Code-fnl')
          and public.xeq(x.d->'Customer Code', d->'Customer Code') and public.xeq(x.d->'Doctor Code', f->'Doctor Code-fnl')
          and public.xeq(x.d->'Category2', d->'Category2') and public.xeq(x.d->'Status', d->'Status')
          and public.in_range(d->'Inv Date', x.d->'Start date', x.d->'End Date')
        order by x.id + 0 limit 1;   -- "+ 0": find matches by index, not by walking the whole table in id order
      f := f || jsonb_build_object('cb rate %', case when found and jsonb_typeof(rate) = 'number' then rate else '0.1' end);
    end if;
    if new.kind = 'PEN' then
      select x.d->'OMName Penagihan' into v from public.rows x join public.batches b on b.batch = x.batch and b.active
        where x.kind = 'PENMAP' and lower(x.d->>'OMCode Penagihan') = lower(f->>'OMCode Penagihan') order by x.id + 0 limit 1;   -- "+ 0": find matches by index, not by walking the whole table in id order
      f := f || jsonb_build_object('OMName Penagihan', case when found then coalesce(v, '0') else '"notfound"' end);
      select x.d->'Fee' into fee from public.rows x join public.batches b on b.batch = x.batch and b.active
        where x.kind = 'PENFEE' and lower(x.d->>'OMCode Penagihan') = lower(f->>'OMCode Penagihan')
          and public.xeq(x.d->'OMCode Penagihan', f->'OMCode Penagihan')
          and public.xeq(x.d->'Category2Description', d->'Category2Description')
          and public.xeq(x.d->'Category1Description', d->'Category1Description')
          and public.xeq(x.d->'Status', d->'Status')
          and public.in_range(d->'Invoice Date2', x.d->'Validity Start', x.d->'Validity End')
        order by x.id + 0 limit 1;   -- "+ 0": find matches by index, not by walking the whole table in id order
      if not found then fee := null; end if;
      f := f || jsonb_build_object('Fee %', coalesce(fee, '"#N/A"'));
      f := f || (o - array(select jsonb_object_keys(o) except select jsonb_object_keys(f)));
      f := f || jsonb_build_object('Fee cb', case when jsonb_typeof(f->'Fee %') = 'number'
        then public.num(f->'Before tax (fnl)') * public.num(f->'Fee %') else public.num(d->'Quantity') * 100000 end);
      pd := coalesce(o->'py date', d->'py date');
      dt := d->'Invoice Date2';
      f := f || jsonb_build_object('status cb', case when pd #>> '{}' = 'not paid' then 'unavailable penagihan'
        else 'available penagihan' || coalesce(left(dt #>> '{}', 4), '') end);
    else
      f := f || (o - array(select jsonb_object_keys(o) except select jsonb_object_keys(f)));
      rate := case when new.kind = 'INV' then f->'cb rate %' else coalesce(o->'cb rate %', d->'cb rate %') end;
      f := f || jsonb_build_object('saldo cb', public.num(rate) * public.num(d->'Before Tax'));
      select x.d->'Payment Doc No', x.d->'Payment Date' into pv, pd from public.rows x join public.batches b on b.batch = x.batch and b.active
        where x.kind = 'PYLIST' and lower(x.d->>'Inv No') = lower(d->>'Invoice No') order by x.id + 0 limit 1;   -- "+ 0": find matches by index, not by walking the whole table in id order
      if not found then pv := '"not paid"'; pd := '"not paid"'; end if;
      f := f || jsonb_build_object('py voucher', coalesce(pv, '0'), 'py date', coalesce(pd, '0'));
      f := f || (o - array(select jsonb_object_keys(o) except select jsonb_object_keys(f)));
      f := f || jsonb_build_object('status cb', case when f->>'py voucher' = 'not paid' then 'unavailable' else 'available' end
        || coalesce(left(d->>'Inv Date', 4), ''));
    end if;
    if tg_op = 'INSERT' then
      for k in select jsonb_object_keys(f) loop
        if d ? k and not public.same(d->k, f->k) and not o ? k then o := o || jsonb_build_object(k, d->k); end if;
      end loop;
      f := f || (o - array(select jsonb_object_keys(o) except select jsonb_object_keys(f)));
      -- formula columns live in c, not d; PEN keeps its own OMCode Penagihan as the formula's fallback
      d := d - array(select jsonb_object_keys(f) except select 'OMCode Penagihan');
    end if;
    f := f || (o - array(select jsonb_object_keys(o) except select jsonb_object_keys(f)));   -- typed values always win, also on recalculation
    new.c := f;
  end if;
  new.d := d; new.o := o;
  r := d || new.c;
  new.code := upper(trim(case new.kind
    when 'INV' then r->>'Doctor Code-fnl' when 'INV2324' then r->>'Doctor Code-fnl'
    when 'PEN' then r->>'OMCode Penagihan' when 'INV1822' then r->>'DoctorCode7'
    when 'PAY' then r->>'Doctor Code' when 'OFF' then r->>'Doctor Code' when 'CHK' then r->>'Doctor Code'
    else null end));
  if tg_op = 'UPDATE' and (old.d is distinct from new.d or old.o is distinct from new.o) then
    new.updated_at := now(); new.updated_by := auth.jwt()->>'email';
  end if;
  return new;
end $$;

-- Re-apply the rows that have typed values (recalculation had overwritten some, e.g. a typed Fee cb).
select set_config('app.bulk', 'on', false);
update public.rows set d = d where kind in ('INV', 'INV2324', 'PEN') and o <> '{}';
select set_config('app.bulk', 'off', false);

-- Per doctor code: amount per status (available2025, available penagihan2026, unavailable penagihan, ...),
-- per payment year (pay2025) and offset, from the live uploads. The page turns these into the CHKBUD columns.
create or replace function public.saldo_parts() returns table(code text, item text, amt numeric) language sql stable security definer set search_path = '' as $$
  select p.code, p.item, sum(p.amt) from (
    select r.code, case r.kind when 'INV1822' then r.d->>'status budget4' else r.c->>'status cb' end item,
      public.num(case r.kind when 'PEN' then r.c->'Fee cb' when 'INV1822' then r.d->'saldo cb' else r.c->'saldo cb' end) amt
    from public.rows r join public.batches b on b.batch = r.batch and b.active where r.kind in ('INV1822', 'INV2324', 'INV', 'PEN')
    union all
    select r.code, 'pay' || left(r.d->>'CB Date', 4), public.num(r.d->'Amount')
    from public.rows r join public.batches b on b.batch = r.batch and b.active where r.kind = 'PAY' and r.d->>'CB Date' ~ '^\d{4}-'
    union all
    select r.code, 'offset', public.num(r.d->'Amount')
    from public.rows r join public.batches b on b.batch = r.batch and b.active where r.kind = 'OFF'
  ) p where (select public.is_member()) and p.code is not null group by 1, 2;
$$;
revoke execute on function public.saldo_parts() from public, anon;
grant execute on function public.saldo_parts() to authenticated;

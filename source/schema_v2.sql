-- CB Recap v2: every sheet row is a row here; invoice formulas (doctor code, cb rate, saldo cb, paid status,
-- penagihan fee) are calculated by the database like the Excel formulas, and hand-typed values are kept as overrides.

alter table public.batches drop constraint if exists batches_kind_check;
alter table public.batches add constraint batches_kind_check check (kind in
  ('INV1822','INV2324','INV','PEN','PAY','OFF','CHK','CBRATE','PENMAP','PENFEE','OMREQ','DOCNAME','PYLIST'));
drop index if exists public.batches_one_active;   -- "add rows" uploads leave several live batches per kind

create table public.rows (
  id bigint generated always as identity primary key,
  batch uuid not null references public.batches(batch) on delete cascade,
  kind text not null,
  d jsonb not null,                    -- the sheet's own columns
  o jsonb not null default '{}',       -- hand-typed values that replace a formula result
  c jsonb not null default '{}',       -- formula results (after overrides)
  code text,                           -- final doctor code, for the recap
  updated_at timestamptz,
  updated_by text
);
create index rows_code on public.rows(code);
create index rows_batch on public.rows(batch);
create index rows_kind_id on public.rows(kind, id);
create index rows_cbrate on public.rows (lower(d->>'Customer Code'), lower(d->>'Doctor Code')) where kind = 'CBRATE';
create index rows_omreq on public.rows (lower(d->>'Customer Code'), lower(d->>'Doctor Code')) where kind = 'OMREQ';
create index rows_docname on public.rows (lower(d->>'Code')) where kind = 'DOCNAME';
create index rows_pylist on public.rows (lower(d->>'Inv No')) where kind = 'PYLIST';
create index rows_penmap on public.rows (lower(d->>'Customer Code'), lower(d->>'DoctorCode')) where kind = 'PENMAP';
create index rows_penmap_om on public.rows (lower(d->>'OMCode Penagihan')) where kind = 'PENMAP';
create index rows_penfee on public.rows (lower(d->>'OMCode Penagihan')) where kind = 'PENFEE';

create table public.changes (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  by text default (auth.jwt()->>'email'),
  row_id bigint,
  kind text,
  action text not null,                -- insert / update / delete
  old jsonb,                           -- {batch, d, o} before
  new jsonb                            -- {batch, d, o} after
);
create index changes_at on public.changes(at desc);

-- Excel-style equality: text compares without case, blank equals blank, a number never equals text.
create function public.xeq(a jsonb, b jsonb) returns boolean language sql immutable set search_path = '' as $$
  select case
    when coalesce(a, 'null') in ('null', '""') and coalesce(b, 'null') in ('null', '""') then true
    when jsonb_typeof(a) = 'string' and jsonb_typeof(b) = 'string' then lower(a #>> '{}') = lower(b #>> '{}')
    else coalesce(a = b, false) end;
$$;
-- Same value, allowing for rounding of money amounts.
create function public.same(a jsonb, b jsonb) returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(a) = 'number' and jsonb_typeof(b) = 'number'
    then abs((a #>> '{}')::numeric - (b #>> '{}')::numeric) < 0.01 else public.xeq(a, b) end;
$$;
create function public.num(a jsonb) returns numeric language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(a) = 'number' then (a #>> '{}')::numeric else 0 end;
$$;
-- Excel date range test: a blank start always passes, a blank end never does.
create function public.in_range(dt jsonb, s jsonb, e jsonb) returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(dt) = 'string'
    and (coalesce(s, 'null') in ('null', '""') or (jsonb_typeof(s) = 'string' and s #>> '{}' <= dt #>> '{}'))
    and jsonb_typeof(e) = 'string' and dt #>> '{}' <= e #>> '{}';
$$;

create function public.calc_row() returns trigger language plpgsql security definer set search_path = '' as $$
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
create trigger rows_calc before insert or update on public.rows for each row execute function public.calc_row();

-- Change history for hand edits (not for uploads or recalculation).
create function public.log_row() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('app.bulk', true) = 'on' then return null; end if;
  if tg_op = 'INSERT' then
    if exists (select 1 from public.batches where batch = new.batch and active) then
      insert into public.changes(row_id, kind, action, new) values (new.id, new.kind, 'insert', jsonb_build_object('batch', new.batch, 'd', new.d, 'o', new.o));
    end if;
  elsif tg_op = 'UPDATE' then
    if old.d is distinct from new.d or old.o is distinct from new.o then
      insert into public.changes(row_id, kind, action, old, new) values (new.id, new.kind, 'update',
        jsonb_build_object('batch', old.batch, 'd', old.d, 'o', old.o), jsonb_build_object('batch', new.batch, 'd', new.d, 'o', new.o));
    end if;
  else
    insert into public.changes(row_id, kind, action, old) values (old.id, old.kind, 'delete', jsonb_build_object('batch', old.batch, 'd', old.d, 'o', old.o));
  end if;
  return null;
end $$;
create trigger rows_log after insert or update or delete on public.rows for each row execute function public.log_row();

alter table public.rows enable row level security;
alter table public.changes enable row level security;
create policy "members read" on public.rows for select to authenticated using (public.is_member());
create policy "admins add" on public.rows for insert to authenticated with check (
  public.is_admin() and exists (select 1 from public.batches b where b.batch = rows.batch and b.kind = rows.kind));
create policy "admins edit" on public.rows for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admins delete" on public.rows for delete to authenticated using (public.is_admin());
create policy "admins read history" on public.changes for select to authenticated using (public.is_admin());
revoke all on public.rows, public.changes from anon;

-- Switch an uploaded batch live. Replace: other batches of that kind go. Add: they stay.
create function public.activate_batch2(p_batch uuid, p_replace boolean) returns void language plpgsql security definer set search_path = '' as $$
declare k text; n int;
begin
  if not public.is_admin() then raise exception 'Only admins can upload data'; end if;
  select kind into k from public.batches where batch = p_batch and not active;
  if k is null then raise exception 'Upload not found'; end if;
  perform set_config('app.bulk', 'on', true);
  select count(*) into n from public.rows where batch = p_batch;
  if p_replace then delete from public.batches where kind = k and batch <> p_batch; end if;
  delete from public.batches where kind = k and not active and batch <> p_batch;   -- failed earlier uploads
  update public.batches set active = true, row_count = n where batch = p_batch;
  analyze public.rows;   -- fresh statistics keep the formula lookups on their indexes
end $$;

-- Recalculate formulas for one kind, 1500 rows per call (after CB rate / PYLIST changes). Returns last id, or null when done.
create function public.recalc(p_kind text, p_after bigint) returns bigint language plpgsql security definer set search_path = '' as $$
declare last bigint;
begin
  if not public.is_admin() then raise exception 'Only admins can recalculate'; end if;
  perform set_config('app.bulk', 'on', true);
  with t as (select id from public.rows where kind = p_kind and id > coalesce(p_after, 0) order by id limit 1500)
  update public.rows r set d = r.d from t where r.id = t.id;
  select max(id) into last from (select id from public.rows where kind = p_kind and id > coalesce(p_after, 0) order by id limit 1500) s;
  return last;
end $$;

-- Undo one change from the history.
create function public.restore_change(p_id bigint) returns void language plpgsql security definer set search_path = '' as $$
declare ch public.changes; b uuid;
begin
  if not public.is_admin() then raise exception 'Only admins can restore'; end if;
  select * into ch from public.changes where id = p_id;
  if ch.action = 'update' then
    update public.rows set d = ch.old->'d', o = ch.old->'o' where id = ch.row_id;
    if not found then raise exception 'That row no longer exists'; end if;
  elsif ch.action = 'delete' then
    select batch into b from public.batches where batch = (ch.old->>'batch')::uuid and active;
    if b is null then select batch into b from public.batches where kind = ch.kind and active order by uploaded_at desc limit 1; end if;
    if b is null then raise exception 'No live data of this kind to restore into'; end if;
    insert into public.rows(batch, kind, d, o) values (b, ch.kind, ch.old->'d', ch.old->'o');
  elsif ch.action = 'insert' then
    delete from public.rows where id = ch.row_id;
  end if;
end $$;

-- All live rows for one doctor code, sheet and formula columns together.
create function public.doctor_rows2(p_code text) returns table(kind text, d jsonb) language sql stable security invoker set search_path = '' as $$
  select r.kind, r.d || r.c from public.rows r join public.batches b on b.batch = r.batch and b.active
  where r.code = upper(trim(p_code)) order by r.id;
$$;
create function public.doctor_list2() returns table(code text, name text) language sql stable security invoker set search_path = '' as $$
  select r.code, max(r.d->>'Doctor Name') from public.rows r join public.batches b on b.batch = r.batch and b.active and b.kind = 'CHK'
  group by r.code order by r.code;
$$;
-- Search one table: rows whose text contains q.
create function public.search_rows(p_kind text, p_q text) returns setof public.rows language sql stable security invoker set search_path = '' as $$
  select r.* from public.rows r join public.batches b on b.batch = r.batch and b.active
  where r.kind = p_kind and (coalesce(p_q, '') = '' or (r.d || r.c)::text ilike '%' || p_q || '%' or r.code = upper(trim(p_q)))
  order by r.id limit 200;
$$;

revoke execute on function public.activate_batch2(uuid, boolean), public.recalc(text, bigint), public.restore_change(bigint),
  public.doctor_rows2(text), public.doctor_list2(), public.search_rows(text, text) from public, anon;
grant execute on function public.activate_batch2(uuid, boolean), public.recalc(text, bigint), public.restore_change(bigint),
  public.doctor_rows2(text), public.doctor_list2(), public.search_rows(text, text) to authenticated;

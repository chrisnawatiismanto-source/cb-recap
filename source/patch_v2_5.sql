-- v2.5: CB rate and cbratepenagihan2 rows that ended 31-Dec-2026 now have no end date (stored as 9999-12-31, shown as "no end").
-- To undo: run the same updates with '9999-12-31' and '2026-12-31' swapped.
select set_config('app.bulk', 'on', false);
update public.rows r set d = jsonb_set(r.d, '{End Date}', '"9999-12-31"')
  from public.batches b where b.batch = r.batch and b.active and r.kind = 'CBRATE' and r.d->>'End Date' = '2026-12-31';
update public.rows r set d = jsonb_set(r.d, '{Validity End}', '"9999-12-31"')
  from public.batches b where b.batch = r.batch and b.active and r.kind = 'PENFEE' and r.d->>'Validity End' = '2026-12-31';
select set_config('app.bulk', 'off', false);

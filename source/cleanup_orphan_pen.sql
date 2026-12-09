-- One-off: remove the unfinished INV PENAGIHAN upload of 08-Dec-26 15:42 (never active; same sheet is live).
select set_config('app.bulk', 'on', false);
update public.batches set retired = true where kind = 'PEN' and not active and not retired;
delete from public.rows r using public.batches b where b.batch = r.batch and b.retired;
delete from public.batches where retired;
select set_config('app.bulk', 'off', false);
vacuum (analyze) public.rows;
select 'cleanup ok' as result, pg_size_pretty(pg_database_size(current_database())) db;

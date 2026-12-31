-- v2.14: an invoice without a doctor code counts under code 0, as the Excel formula does (it was left out of the saldo).
do $p$
declare def text := pg_get_functiondef('public.calc_row()'::regprocedure);
  a text := $a$coalesce(code, d->'Doctor Code', 'null'));$a$;
  b text := $b$coalesce(nullif(coalesce(code, d->'Doctor Code'), 'null'), '0'));   -- an empty doctor code counts as 0, as in Excel$b$;
begin
  if position(b in def) > 0 then return; end if;
  if position(a in def) = 0 then raise exception 'calc_row has changed; patch not applied'; end if;
  execute replace(def, a, b);
end $p$;
select 'patch_v2_14 ok' as result;

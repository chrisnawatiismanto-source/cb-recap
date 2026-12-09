-- v2.9: check membership once per query instead of once per row (the per-row check made searches time out).
alter policy "members read" on public.rows using ((select public.is_member()));
alter policy "admins add" on public.rows with check ((select public.is_admin()) and exists (select 1 from public.batches b where b.batch = rows.batch and b.kind = rows.kind));
alter policy "admins edit" on public.rows using ((select public.is_admin())) with check ((select public.is_admin()));
alter policy "admins delete" on public.rows using ((select public.is_admin()));
alter policy "admins read history" on public.changes using ((select public.is_admin()));
alter policy "members read batches" on public.batches using ((select public.is_member()));
alter policy "members read users" on public.app_users using ((select public.is_member()));
select 'patch_v2_9 ok' as result;

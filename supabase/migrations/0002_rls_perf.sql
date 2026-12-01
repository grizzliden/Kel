-- Замечания Supabase Advisors:
--  0003_auth_rls_initplan — auth.uid() вычисляется один раз на запрос, а не для каждой строки;
--  0001_unindexed_foreign_keys — индексы для внешних ключей.

do $$
declare t text;
begin
  foreach t in array array['profiles','events','tasks','errands','messages','attachments'] loop
    execute format('drop policy if exists own_rows on public.%I', t);
    execute format('create policy own_rows on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;

create index if not exists attachments_user on public.attachments (user_id);
create index if not exists attachments_event on public.attachments (event_id);
create index if not exists errands_event on public.errands (event_id);

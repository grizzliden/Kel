-- Третья область «Дом» (дизайн 2.0: Личное / Дом / Работа).
do $$
declare r record;
begin
  for r in
    select c.conrelid::regclass as tbl, c.conname
    from pg_constraint c
    where c.contype = 'c' and c.conrelid in ('public.events'::regclass, 'public.tasks'::regclass)
      and pg_get_constraintdef(c.oid) ilike '%area%'
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;
alter table public.events add constraint events_area_check check (area in ('personal', 'home', 'work'));
alter table public.tasks add constraint tasks_area_check check (area in ('personal', 'home', 'work'));

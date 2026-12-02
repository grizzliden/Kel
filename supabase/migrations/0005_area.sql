-- Личное / работа для событий и задач. Пусто = личное; смена всегда считается работой.
alter table public.events add column if not exists area text check (area in ('personal', 'work'));
alter table public.tasks add column if not exists area text check (area in ('personal', 'work'));

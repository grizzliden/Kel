-- Повторяющиеся события и задачи; личные ключи для Siri и подписки на календарь.

alter table public.events add column if not exists recurrence jsonb;
alter table public.events add column if not exists exdates jsonb not null default '[]'::jsonb;
alter table public.events add column if not exists reminded_occ timestamptz;
create index if not exists events_recurring on public.events (user_id) where recurrence is not null;

alter table public.tasks add column if not exists recurrence jsonb;

-- Личные ключи: хранится только SHA-256 хэш
create table if not exists public.api_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  scope text not null check (scope in ('assistant', 'ical')),
  token_hash text not null unique,
  prefix text not null,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists api_tokens_user on public.api_tokens (user_id);
alter table public.api_tokens enable row level security;
drop policy if exists own_rows on public.api_tokens;
create policy own_rows on public.api_tokens for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

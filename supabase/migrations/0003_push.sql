-- Push-уведомления и напоминания о событиях.

alter table public.events add column if not exists reminded_at timestamptz;
create index if not exists events_reminder_due on public.events (start_at)
  where reminded_at is null and reminder_min is not null;

-- Подписки на push (устройства пользователя)
create table if not exists public.push_subs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text not null unique,
  keys jsonb not null,
  device text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_subs_user on public.push_subs (user_id);
alter table public.push_subs enable row level security;
drop policy if exists own_rows on public.push_subs;
create policy own_rows on public.push_subs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Служебные секреты сервера (ключи VAPID). RLS включён без политик: доступ только у service role.
create table if not exists public.app_secrets (
  key text primary key,
  value text not null,
  created_at timestamptz not null default now()
);
alter table public.app_secrets enable row level security;

-- «Помощник»: схема данных. Каждая таблица защищена RLS: пользователь видит только свои строки.
-- Применять в ОТДЕЛЬНОМ проекте Supabase (не в проекте другого приложения).

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null,
  start_at timestamptz not null,
  end_at timestamptz not null,
  all_day boolean not null default false,
  location text,
  kind text not null default 'event' check (kind in ('event','shift','appointment')),
  status text not null default 'confirmed' check (status in ('confirmed','pending','cancelled')),
  reminder_min int,
  notes text,
  source text not null default 'manual',
  errand_id uuid,
  attachment_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_at >= start_at)
);
create index if not exists events_user_time on public.events (user_id, start_at);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null default 'task' check (kind in ('task','note')),
  title text not null,
  notes text,
  due_at timestamptz,
  done boolean not null default false,
  checklist jsonb not null default '[]'::jsonb,
  location text,
  source text not null default 'manual',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tasks_user on public.tasks (user_id, done, due_at);

create table if not exists public.errands (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  type text not null,
  title text not null,
  status text not null,
  mode text not null default 'test' check (mode in ('live','test')),
  params jsonb not null default '{}'::jsonb,
  result jsonb not null default '{}'::jsonb,
  summary text,
  sources jsonb not null default '[]'::jsonb,
  event_id uuid references public.events(id) on delete set null,
  question text,
  options jsonb not null default '[]'::jsonb,
  handoff_url text,
  next_check_at timestamptz,
  follow_up_at timestamptz,
  log jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists errands_user on public.errands (user_id, updated_at desc);
create index if not exists errands_due on public.errands (next_check_at) where next_check_at is not null;

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists messages_user on public.messages (user_id, created_at desc);

create table if not exists public.attachments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  event_id uuid references public.events(id) on delete set null,
  mime text not null,
  data_base64 text not null,
  extracted jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (length(data_base64) < 6000000)
);

-- RLS
do $$
declare t text;
begin
  foreach t in array array['profiles','events','tasks','errands','messages','attachments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists own_rows on public.%I', t);
    execute format('create policy own_rows on public.%I for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;

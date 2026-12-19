-- Рецепты пользователя.
create table if not exists public.recipes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (length(title) <= 200),
  servings int check (servings between 1 and 100),
  time_min int check (time_min between 1 and 2880),
  ingredients jsonb not null default '[]'::jsonb,
  steps jsonb not null default '[]'::jsonb,
  tags text[] not null default '{}',
  notes text,
  source_url text,
  favorite boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists recipes_user on public.recipes (user_id, updated_at desc);
alter table public.recipes enable row level security;
drop policy if exists own_rows on public.recipes;
create policy own_rows on public.recipes for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

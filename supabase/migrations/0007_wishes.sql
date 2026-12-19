-- «Хочу»: фильмы, сериалы, рестораны, места, музыка.
create table if not exists public.wishes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  category text not null check (category in ('movie', 'series', 'restaurant', 'place', 'music', 'other')),
  title text not null check (length(title) <= 200),
  subtitle text,
  details jsonb not null default '{}'::jsonb,
  status text not null default 'want' check (status in ('want', 'done')),
  my_rating int check (my_rating between 1 and 5),
  notes text,
  source text not null default 'manual',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists wishes_user on public.wishes (user_id, category, status);
alter table public.wishes enable row level security;
drop policy if exists own_rows on public.wishes;
create policy own_rows on public.wishes for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

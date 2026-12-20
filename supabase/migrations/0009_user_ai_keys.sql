-- Свои ключи ИИ у каждого пользователя (Claude, OpenAI). Хранятся зашифрованными сервером (AES-256-GCM, KEYS_SECRET).
-- Доступ только у сервера (service role): RLS включён, политик нет — из браузера таблица не читается и не пишется.
create table if not exists public.user_ai_keys (
  user_id uuid primary key references auth.users(id) on delete cascade,
  anthropic_enc text check (length(anthropic_enc) <= 1000),
  openai_enc text check (length(openai_enc) <= 1000),
  updated_at timestamptz not null default now()
);
alter table public.user_ai_keys enable row level security;
revoke all on public.user_ai_keys from anon, authenticated;

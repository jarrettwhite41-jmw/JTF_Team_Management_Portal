alter table if exists public.master_game_list
  add column if not exists shadow_names text[] not null default '{}'::text[];

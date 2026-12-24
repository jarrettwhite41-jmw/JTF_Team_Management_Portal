create table if not exists public.agent_action_logs (
  log_id uuid primary key default gen_random_uuid(),
  source text not null,
  action text not null,
  status text not null check (status in ('success', 'error', 'skipped')),
  actor_email text null,
  summary text null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_agent_action_logs_created_at
  on public.agent_action_logs (created_at desc);

create index if not exists idx_agent_action_logs_source_action
  on public.agent_action_logs (source, action, created_at desc);

alter table public.agent_action_logs enable row level security;

drop policy if exists "team admin read agent_action_logs" on public.agent_action_logs;
create policy "team admin read agent_action_logs"
on public.agent_action_logs
for select
to authenticated
using (public.is_team_admin());

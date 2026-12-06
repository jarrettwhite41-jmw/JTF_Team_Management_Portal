create table if not exists public.director_setlist_templates (
  template_id uuid primary key default gen_random_uuid(),
  director_personnel_id integer not null references public.personnel(personnel_id) on delete cascade,
  title text not null,
  notes text null,
  pieces jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_director_setlist_templates_director
  on public.director_setlist_templates (director_personnel_id, updated_at desc);

alter table public.director_setlist_templates enable row level security;

drop policy if exists "director setlist templates team admin manage" on public.director_setlist_templates;
create policy "director setlist templates team admin manage"
on public.director_setlist_templates
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());

drop policy if exists "director setlist templates manage own" on public.director_setlist_templates;
create policy "director setlist templates manage own"
on public.director_setlist_templates
for all
to authenticated
using (
  public.has_active_portal_access('director'::text)
  and director_personnel_id = private_jtf.current_personnel_id('director'::text)
)
with check (
  public.has_active_portal_access('director'::text)
  and director_personnel_id = private_jtf.current_personnel_id('director'::text)
);

grant select, insert, update, delete on public.director_setlist_templates to authenticated;

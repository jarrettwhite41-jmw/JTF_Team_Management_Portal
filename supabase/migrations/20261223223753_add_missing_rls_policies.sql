-- Add explicit team admin RLS policies for the remaining 6 RLS-enabled tables without policies.

drop policy if exists "team admin manage alumni" on public.alumni;
create policy "team admin manage alumni"
on public.alumni
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());

drop policy if exists "team admin manage cast_member_view" on public.cast_member_view;
create policy "team admin manage cast_member_view"
on public.cast_member_view
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());

drop policy if exists "team admin manage eventbrite_auto_match_blocks" on public.eventbrite_auto_match_blocks;
create policy "team admin manage eventbrite_auto_match_blocks"
on public.eventbrite_auto_match_blocks
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());

drop policy if exists "team admin manage eventbrite_confirmed_links" on public.eventbrite_confirmed_links;
create policy "team admin manage eventbrite_confirmed_links"
on public.eventbrite_confirmed_links
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());

drop policy if exists "team admin manage square_item_allocations" on public.square_item_allocations;
create policy "team admin manage square_item_allocations"
on public.square_item_allocations
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());

drop policy if exists "team admin manage square_unassigned_items" on public.square_unassigned_items;
create policy "team admin manage square_unassigned_items"
on public.square_unassigned_items
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());

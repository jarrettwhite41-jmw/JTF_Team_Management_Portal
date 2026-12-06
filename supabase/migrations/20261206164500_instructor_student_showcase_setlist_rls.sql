drop policy if exists "instructors manage linked student showcase setlist" on public.show_game_notes;

create policy "instructors manage linked student showcase setlist"
on public.show_game_notes
for all
to authenticated
using (
  visibility_scope = 'setlist'
  and exists (
    select 1
    from public.show_information si
    where si.show_id = show_game_notes.show_id
      and si.class_offering_id is not null
      and (
        private_jtf.instructor_teaches_offering(si.class_offering_id)
        or private_jtf.has_portal_role('instructor'::text, array['admin'::text, 'manager'::text])
      )
  )
)
with check (
  visibility_scope = 'setlist'
  and exists (
    select 1
    from public.show_information si
    where si.show_id = show_game_notes.show_id
      and si.class_offering_id is not null
      and (
        private_jtf.instructor_teaches_offering(si.class_offering_id)
        or private_jtf.has_portal_role('instructor'::text, array['admin'::text, 'manager'::text])
      )
  )
);

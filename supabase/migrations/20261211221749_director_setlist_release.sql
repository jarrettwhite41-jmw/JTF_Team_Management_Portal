alter table public.show_game_notes
  drop constraint show_game_notes_visibility_scope_check;

alter table public.show_game_notes
  add constraint show_game_notes_visibility_scope_check
  check (visibility_scope in ('cast', 'internal', 'setlist', 'setlist_draft'));

-- Existing published setlists remain visible and become the initial director drafts.
insert into public.show_game_notes
  (show_id, game_order, game_label, visibility_scope, note_text, created_by_user_id, updated_by_user_id)
select show_id, game_order, game_label, 'setlist_draft', note_text, created_by_user_id, updated_by_user_id
from public.show_game_notes
where visibility_scope = 'setlist';

create function public.save_director_setlist(
  p_show_id integer,
  p_rows jsonb,
  p_release boolean default false
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if auth.uid() is null or not exists (
    select 1
    from public.portal_user_access pua
    join public.directors d on d.personnel_id = pua.personnel_id
    join public.show_information si on si.director_id = d.director_id
    where pua.auth_user_id = auth.uid()
      and pua.portal_name = 'director'
      and pua.is_active = true
      and si.show_id = p_show_id
  ) then
    raise exception 'Not authorized to manage this show setlist' using errcode = '42501';
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or p_release is null then
    raise exception 'Invalid setlist';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(1247049286, p_show_id);

  delete from public.show_game_notes
  where show_id = p_show_id and visibility_scope = 'setlist_draft';

  insert into public.show_game_notes
    (show_id, game_order, game_label, visibility_scope, note_text, created_by_user_id, updated_by_user_id)
  select p_show_id, item.game_order, item.game_label, 'setlist_draft', item.note_text, auth.uid(), auth.uid()
  from pg_catalog.jsonb_to_recordset(p_rows) as item(game_order integer, game_label text, note_text text);

  if p_release then
    delete from public.show_game_notes
    where show_id = p_show_id and visibility_scope = 'setlist';

    insert into public.show_game_notes
      (show_id, game_order, game_label, visibility_scope, note_text, created_by_user_id, updated_by_user_id)
    select show_id, game_order, game_label, 'setlist', note_text, auth.uid(), auth.uid()
    from public.show_game_notes
    where show_id = p_show_id and visibility_scope = 'setlist_draft';
  end if;
end;
$$;

revoke all on function public.save_director_setlist(integer, jsonb, boolean) from public, anon;
grant execute on function public.save_director_setlist(integer, jsonb, boolean) to authenticated;
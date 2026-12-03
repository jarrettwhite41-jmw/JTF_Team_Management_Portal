-- Add 'student_show' program category and optional class_offering_id link on show_information

alter table if exists public.show_information
  add column if not exists class_offering_id integer references public.class_offerings(offering_id) on delete set null;

alter table if exists public.show_information
  drop constraint if exists show_information_program_category_check;

alter table if exists public.show_information
  add constraint show_information_program_category_check
  check (program_category in ('standard', 'jtf_presents', 'student_show'));

create index if not exists idx_show_information_class_offering_id
  on public.show_information (class_offering_id)
  where class_offering_id is not null;

-- phase245 (2026-12-22, Sandra): Notion history import, part 1 -- fields and rules.
-- Brings the old Notion L&D Project Tracker into Tempo at project level only.
--   created_in         'Tempo' (default) or 'Notion' -> "Created In" column / filter / group
--   history_only       true = finished before Tempo: no tasks, no hours, read-only record
--   supported_by       names of the people who supported the project in Notion
--   notion_url         link back to the Notion page
--   notion_task_count  tasks it had in Notion (a cancelled project counts as "handled" only when > 0)
-- History rows use NEGATIVE project_number (-1 = N-001) so they never use up a P- number.
-- Adding the columns is safe while live: every existing project stays 'Tempo' / not history.
-- Data = phase245b (kept out of the public repo: it has staff names).

alter table public.projects add column if not exists created_in text not null default 'Tempo';
alter table public.projects add column if not exists history_only boolean not null default false;
alter table public.projects add column if not exists supported_by text[];
alter table public.projects add column if not exists notion_url text;
alter table public.projects add column if not exists notion_task_count integer;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'projects_created_in_check') then
    alter table public.projects add constraint projects_created_in_check check (created_in in ('Tempo', 'Notion'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'projects_history_number_check') then
    alter table public.projects add constraint projects_history_number_check check (history_only = (project_number < 0));
  end if;
end $$;
create unique index if not exists projects_notion_url_key on public.projects(notion_url) where notion_url is not null;

-- History rows are a record: only Full Access can correct them, and they can't be reopened.
create or replace function public.trg_notion_history_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.history_only is distinct from old.history_only and public.my_person_id() is not null then
    raise exception 'This marker is set by the Notion import and can''t be changed.';
  end if;
  if old.history_only then
    if public.my_person_id() is not null and public.my_access_level() is distinct from 'full' then
      raise exception 'This project was imported from Notion as history. Only Full Access can correct it.';
    end if;
    if new.wbs_status is distinct from 'closed' or new.status not in ('Completed', 'Cancelled') then
      raise exception 'This project was imported from Notion as history, so it can''t be reopened. Create a new project instead.';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists zz_notion_history_guard on public.projects;
create trigger zz_notion_history_guard before update on public.projects
  for each row execute function public.trg_notion_history_guard();

-- Paused imports were never planned in Tempo (still Draft underneath).
-- Resume -> normal Draft, ready to plan. Cancel -> closed for good.
create or replace function public.trg_notion_paused_decision() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'Paused' and new.status is distinct from 'Paused'
     and new.created_in = 'Notion' and coalesce(old.wbs_status, 'draft') = 'draft' then
    new.schedule_review_required := false;           -- no Tempo schedule to review yet
    if new.status = 'Cancelled' then
      new.wbs_status := 'closed';
    else
      new.status := 'Not Started';
    end if;
    new.stage := public.project_stage_of(new.status, new.wbs_status, new.id);
  end if;
  return new;
end;
$$;
drop trigger if exists zz_notion_paused_decision on public.projects;
create trigger zz_notion_paused_decision before update of status on public.projects
  for each row execute function public.trg_notion_paused_decision();

-- The Scoping task is added when a paused import is resumed, not at import.
create or replace function public.trg_notion_resume_scoping() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.ensure_scoping_task(new.id);
  return null;
end;
$$;
drop trigger if exists zz_notion_resume_scoping on public.projects;
create trigger zz_notion_resume_scoping after update of status on public.projects
  for each row when (old.status = 'Paused' and new.status = 'Not Started' and new.created_in = 'Notion')
  execute function public.trg_notion_resume_scoping();

-- A paused import has to be resumed before Start Project can be requested.
create or replace function public.trg_notion_start_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from projects p where p.id = new.project_id and p.created_in = 'Notion'
             and p.status = 'Paused' and coalesce(p.wbs_status, 'draft') = 'draft') then
    raise exception 'This project is still paused. Resume it first from Projects & Tasks (Stage column), then request Start Project.';
  end if;
  return new;
end;
$$;
drop trigger if exists zz_notion_start_guard on public.project_baseline_requests;
create trigger zz_notion_start_guard before insert on public.project_baseline_requests
  for each row execute function public.trg_notion_start_guard();

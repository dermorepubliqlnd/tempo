-- phase240 (2026-12-04, Sandra): Re-baseline (V2, V3 ...) for started projects.
--
-- Why: a started project's due dates only move through extensions, and the
-- baseline was "locked once by design" (re-baselining was removed 27 Aug,
-- commit 91ccc4f). Sandra (4 Dec): when scope, priority or resourcing really
-- changes, the owner needs to re-plan the REMAINING work as a new baseline
-- version, while V1 (what was committed) stays on record.
-- Brief: briefs/Tempo_Rebaseline_V2_Brief.md (OneDrive Tempo folder).
--
-- Rules (Sandra, 4 Dec 2026):
--   * Who requests: the project owner, or the owner's supervisor when the
--     owner is on leave / unavailable. Normal started projects only (not
--     Draft, not Closed / Cancelled, not ongoing containers).
--   * Who approves: the same people as Start Project (Project Start right,
--     people.can_approve_rebaseline, routed up the owner's line). The 3rd
--     baseline and later (V3+) go to the top Project Start holder in the line
--     (Sandra). Nobody approves their own request (except the top of the line).
--   * Task locks: Done and Cancelled tasks never change. In Progress tasks
--     keep their start date and logged hours; their due date and estimated
--     hours (never below hours logged) may change, the assignee only if no
--     hours are logged. Not Started tasks may change start, due, hours and
--     assignee. No backdating (new dates are today or later), a task can't
--     start before a task it depends on is due, no pending extension
--     requests on the project, one pending re-baseline at a time.
--   * On approval: the changes are applied, a new project_plan_versions row
--     and a new ACTIVE project_baselines row (V n+1) are captured, the old
--     baseline stays (inactive, read-only), the open plan revision is closed,
--     tasks.original_due_date / projects.original_due_date / end_date move to
--     the new plan (so "Shifted" / "Days extended" / Overview variance are
--     measured against the current baseline). committed_due_date /
--     committed_end_date (V1, phase175) are NOT touched: they stay the
--     original commitment. Every task change is kept in
--     project_rebaseline_task_changes (incl. was_overdue, for Timeliness).
--   * A project note is added ("Re-baselined to V2 ...") so the weekly
--     report talk track picks it up.
--
-- PREVIEW-GATED: request_rebaseline / decide_rebaseline_request only work
-- from the preview app (x-tempo-channel: preview) until release.
-- At release run phase240b_rebaseline_AT_RELEASE.sql (opens it on live).
-- Additive only: new tables, new functions. No existing function changed.
-- Re-runnable.

-- 1. Tables -------------------------------------------------------------------

create table if not exists public.project_rebaseline_requests (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  requested_by uuid not null references public.people(id),
  requested_at timestamptz not null default now(),
  from_version integer not null,
  to_version integer not null,
  reason_category text not null check (reason_category in
    ('scope_change', 'business_priority', 'resource_change', 'external_delay', 'other')),
  justification text not null check (length(btrim(justification)) between 10 and 2000),
  previous_end date,
  proposed_end date,
  changes jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  routed_to uuid references public.people(id),
  decided_by uuid references public.people(id),
  decided_at timestamptz,
  decision_notes text,
  resulting_baseline_id uuid references public.project_baselines(id)
);
create unique index if not exists project_rebaseline_requests_one_pending
  on public.project_rebaseline_requests(project_id) where status = 'pending';
create index if not exists project_rebaseline_requests_project_idx
  on public.project_rebaseline_requests(project_id);

create table if not exists public.project_rebaseline_task_changes (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.project_rebaseline_requests(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  task_id uuid not null,
  task_name text not null,
  task_status text not null,
  logged_hours numeric not null default 0,
  prev_start date,
  new_start date,
  prev_due date,
  new_due date,
  prev_hours numeric,
  new_hours numeric,
  prev_assignee_id uuid,
  new_assignee_id uuid,
  was_overdue boolean not null default false,
  applied_at timestamptz not null default now()
);
create index if not exists project_rebaseline_task_changes_task_idx
  on public.project_rebaseline_task_changes(task_id);
create index if not exists project_rebaseline_task_changes_project_idx
  on public.project_rebaseline_task_changes(project_id);

alter table public.project_rebaseline_requests enable row level security;
alter table public.project_rebaseline_task_changes enable row level security;

-- Read: anyone who can see the project (same as Start / Close requests).
-- Write: only through the RPCs below (security definer), so no write policies.
drop policy if exists project_rebaseline_requests_select on public.project_rebaseline_requests;
create policy project_rebaseline_requests_select on public.project_rebaseline_requests
  for select to authenticated using (public.can_see_project(project_id));
drop policy if exists project_rebaseline_task_changes_select on public.project_rebaseline_task_changes;
create policy project_rebaseline_task_changes_select on public.project_rebaseline_task_changes
  for select to authenticated using (public.can_see_project(project_id));
grant select on public.project_rebaseline_requests, public.project_rebaseline_task_changes to authenticated;

-- 2. Helpers ------------------------------------------------------------------

-- Preview gate (phase157/169 pattern). phase240b replaces this with "true".
create or replace function public.r2_rebaseline_enabled() returns boolean
language sql stable as $$
  select coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-tempo-channel', '') = 'preview'
$$;
grant execute on function public.r2_rebaseline_enabled() to authenticated;

create or replace function public.r2_today_manila() returns date
language sql stable as $$ select (now() at time zone 'Asia/Manila')::date $$;

-- Hours logged on a task (anything not rejected / still running / archived).
create or replace function public.r2_task_logged_hours(p_task_id uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(te.duration_minutes), 0) / 60.0
    from time_entries te
   where te.task_id = p_task_id
     and not coalesce(te.is_archived, false)
     and te.status not in ('rejected', 'running')
$$;
grant execute on function public.r2_task_logged_hours(uuid) to authenticated;

-- Owner, or the owner's supervisor (the owner may be on leave).
create or replace function public.r2_can_request_rebaseline(p_project_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from projects p left join people o on o.id = p.owner_id
     where p.id = p_project_id
       and (p.owner_id = public.my_person_id() or o.reports_to = public.my_person_id())
  )
$$;
grant execute on function public.r2_can_request_rebaseline(uuid) to authenticated;

-- Last Project Start holder walking up from p_person (the top of the line).
create or replace function public.r2_top_start_approver(p_person uuid) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare
  v_p uuid := p_person;
  v_top uuid;
  v_i int := 0;
begin
  while v_p is not null and v_i < 25 loop
    if exists (select 1 from people pe where pe.id = v_p and pe.is_active and coalesce(pe.can_approve_rebaseline, false)) then
      v_top := v_p;
    end if;
    v_p := public.nearest_active_manager(v_p);
    v_i := v_i + 1;
  end loop;
  return v_top;
end;
$$;

-- Who decides a re-baseline: Start Project routing from the owner; V3+ the
-- top holder. If that lands on the requester, route from the requester
-- instead (no self-approval), unless the requester is the top of the line.
create or replace function public.r2_rebaseline_approver(p_project_id uuid, p_requester uuid, p_to_version int)
returns uuid
language plpgsql stable security definer set search_path = public as $$
declare
  v_owner uuid;
  v_a uuid;
begin
  select owner_id into v_owner from projects where id = p_project_id;
  if p_to_version >= 3 then
    v_a := public.r2_top_start_approver(coalesce(v_owner, p_requester));
  else
    v_a := public.project_request_approver('start', coalesce(v_owner, p_requester));
    if v_a = p_requester then
      v_a := coalesce(public.project_request_approver('start', p_requester), v_a);
    end if;
  end if;
  -- Nobody above holds the right (e.g. the owner is the top of the line):
  -- the top holder in the requester's own line, else the requester if they
  -- are the top of the line (same as top-of-line auto-approvals).
  if v_a is null then
    v_a := public.r2_top_start_approver(p_requester);
  end if;
  if v_a is null and public.nearest_active_manager(p_requester) is null then
    v_a := p_requester;
  end if;
  return v_a;
end;
$$;
grant execute on function public.r2_rebaseline_approver(uuid, uuid, int) to authenticated;

-- 3. Validation (raises with a plain-language message) -------------------------
-- p_changes: [{task_id, start, due, estimated_hours, assignee_id}], one per task.
-- Missing start / estimated_hours / assignee_id = keep the current value.
create or replace function public.r2_rebaseline_check(p_project_id uuid, p_changes jsonb) returns void
language plpgsql stable security definer set search_path = public as $$
declare
  v_p record;
  c jsonb;
  t record;
  v_today date := public.r2_today_manila();
  v_start date;
  v_due date;
  v_hours numeric;
  v_assignee uuid;
  v_logged numeric;
  v_n int := 0;
  d record;
begin
  select * into v_p from projects where id = p_project_id;
  if v_p.id is null then raise exception 'Project not found.'; end if;
  if coalesce(v_p.is_operational, false) then
    raise exception 'Ongoing projects have no baseline to re-plan. Edit the tasks directly.';
  end if;
  if coalesce(v_p.wbs_status, 'draft') = 'draft' then
    raise exception 'This project hasn''t started yet. Edit the plan directly while it is a Draft.';
  end if;
  if v_p.wbs_status = 'closed' or v_p.status in ('Cancelled', 'Completed') then
    raise exception 'This project is closed or cancelled, so it can''t be re-baselined.';
  end if;
  if exists (select 1 from project_closure_requests r where r.project_id = p_project_id and r.status = 'pending') then
    raise exception 'A Close Project request is waiting for a decision. Decide it first.';
  end if;
  if exists (select 1 from extension_requests e left join tasks tt on tt.id = e.task_id
              where e.status = 'Pending' and (e.project_id = p_project_id or tt.project_id = p_project_id)) then
    raise exception 'This project has extension requests waiting for a decision. Decide or withdraw them first.';
  end if;
  if jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) = 0 then
    raise exception 'Change at least one task''s dates, hours or assignee.';
  end if;
  if (select count(*) from jsonb_array_elements(p_changes) x) <>
     (select count(distinct x->>'task_id') from jsonb_array_elements(p_changes) x) then
    raise exception 'Each task can appear only once in a re-baseline.';
  end if;

  for c in select * from jsonb_array_elements(p_changes) loop
    select * into t from tasks where id = (c->>'task_id')::uuid;
    if t.id is null or t.project_id <> p_project_id then
      raise exception 'A task in this re-baseline isn''t part of the project.';
    end if;
    if coalesce(t.is_archived, false) then
      raise exception '"%" is deleted and can''t be re-planned.', t.name;
    end if;
    if coalesce(t.is_scoping, false) then
      raise exception '"%" is the Scoping task, which sits outside the plan.', t.name;
    end if;
    if exists (select 1 from tasks ch where ch.parent_task_id = t.id and not coalesce(ch.is_archived, false)) then
      raise exception '"%" is a parent task. Its dates follow its sub-tasks; change those instead.', t.name;
    end if;
    if t.status in ('Done', 'Cancelled') then
      raise exception '"%" is %. Finished work stays as it is.', t.name, t.status;
    end if;

    v_start := coalesce(nullif(c->>'start', '')::date, t.start_date::date);
    v_due := nullif(c->>'due', '')::date;
    v_hours := coalesce(nullif(c->>'estimated_hours', '')::numeric, t.estimated_hours);
    v_assignee := coalesce(nullif(c->>'assignee_id', '')::uuid, t.assignee_id);
    v_logged := public.r2_task_logged_hours(t.id);

    if v_due is null then raise exception '"%" needs a due date.', t.name; end if;
    if v_due is distinct from t.current_due_date::date and v_due < v_today then
      raise exception '"%": the new due date (%) is in the past. Pick today or later.', t.name, to_char(v_due, 'MM/DD/YYYY');
    end if;
    if t.status = 'In Progress' and v_start is distinct from t.start_date::date then
      raise exception '"%" is In Progress, so its start date stays %.', t.name, coalesce(to_char(t.start_date::date, 'MM/DD/YYYY'), '(blank)');
    end if;
    if t.status <> 'In Progress' and v_start is distinct from t.start_date::date and v_start < v_today then
      raise exception '"%": the new start date (%) is in the past. Pick today or later.', t.name, to_char(v_start, 'MM/DD/YYYY');
    end if;
    if v_start is not null and v_start > v_due then
      raise exception '"%": the start date (%) is after the due date (%).', t.name, to_char(v_start, 'MM/DD/YYYY'), to_char(v_due, 'MM/DD/YYYY');
    end if;
    if v_hours is not null and v_hours < 0 then
      raise exception '"%": estimated hours can''t be negative.', t.name;
    end if;
    if v_hours is distinct from t.estimated_hours and coalesce(v_hours, 0) < v_logged then
      raise exception '"%": estimated hours (%) can''t be below the % hours already logged.', t.name, v_hours, round(v_logged, 2);
    end if;
    if v_assignee is distinct from t.assignee_id then
      if v_logged > 0 then
        raise exception '"%" already has hours logged, so its assignee stays the same.', t.name;
      end if;
      if v_assignee is null or not exists (select 1 from people pe where pe.id = v_assignee and pe.is_active) then
        raise exception '"%": pick an active person as the assignee.', t.name;
      end if;
    end if;

    if v_start is distinct from t.start_date::date or v_due is distinct from t.current_due_date::date
       or v_hours is distinct from t.estimated_hours or v_assignee is distinct from t.assignee_id then
      v_n := v_n + 1;
    end if;
  end loop;

  if v_n = 0 then
    raise exception 'Nothing changed. Change at least one task''s dates, hours or assignee.';
  end if;

  -- Dependencies, on the plan as it would be after the change: an open task
  -- can't start before a task it depends on is due.
  for d in
    with chg as (
      select (x->>'task_id')::uuid id, nullif(x->>'start', '')::date s, nullif(x->>'due', '')::date e
        from jsonb_array_elements(p_changes) x
    ), plan as (
      select tk.id, tk.name, tk.status,
             coalesce(chg.s, tk.start_date::date) s,
             coalesce(chg.e, tk.current_due_date::date) e,
             (chg.id is not null) changed
        from tasks tk left join chg on chg.id = tk.id
       where tk.project_id = p_project_id and not coalesce(tk.is_archived, false) and not coalesce(tk.is_scoping, false)
    )
    select a.name a_name, a.s a_start, b.name b_name, b.e b_due
      from task_dependencies td
      join plan a on a.id = td.task_id
      join plan b on b.id = td.depends_on_task_id
     where a.status not in ('Done', 'Cancelled') and b.status <> 'Cancelled'
       and (a.changed or b.changed)
       and a.s is not null and b.e is not null and a.s < b.e
     limit 1
  loop
    raise exception '"%" can''t start (%) before "%" is due (%). Move it later, or move the earlier task first.',
      d.a_name, to_char(d.a_start, 'MM/DD/YYYY'), d.b_name, to_char(d.b_due, 'MM/DD/YYYY');
  end loop;
end;
$$;
grant execute on function public.r2_rebaseline_check(uuid, jsonb) to authenticated;

-- 4. Request ------------------------------------------------------------------
create or replace function public.request_rebaseline(
  p_project_id uuid, p_reason_category text, p_justification text, p_changes jsonb
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := public.my_person_id();
  v_from int;
  v_id uuid;
  v_prev_end date;
  v_new_end date;
begin
  if not public.r2_rebaseline_enabled() then
    raise exception 'Re-baseline isn''t available yet.';
  end if;
  if v_me is null then raise exception 'Sign in again to continue.'; end if;
  if not public.r2_can_request_rebaseline(p_project_id) then
    raise exception 'Only the project owner, or the owner''s supervisor, can request a re-baseline.';
  end if;
  if exists (select 1 from project_rebaseline_requests r where r.project_id = p_project_id and r.status = 'pending') then
    raise exception 'A re-baseline request is already waiting for a decision on this project.';
  end if;
  if p_reason_category is null or p_reason_category not in ('scope_change', 'business_priority', 'resource_change', 'external_delay', 'other') then
    raise exception 'Pick a reason for the re-baseline.';
  end if;
  if length(btrim(coalesce(p_justification, ''))) < 10 then
    raise exception 'Explain why the plan needs a new baseline (at least 10 characters).';
  end if;

  perform public.r2_rebaseline_check(p_project_id, p_changes);

  select coalesce(max(version_number), 1) into v_from from project_baselines where project_id = p_project_id;
  select coalesce(original_due_date, end_date)::date into v_prev_end from projects where id = p_project_id;
  with chg as (
    select (x->>'task_id')::uuid id, nullif(x->>'due', '')::date e from jsonb_array_elements(p_changes) x
  )
  select max(coalesce(chg.e, tk.current_due_date::date)) into v_new_end
    from tasks tk left join chg on chg.id = tk.id
   where tk.project_id = p_project_id and not coalesce(tk.is_archived, false) and not coalesce(tk.is_scoping, false)
     and tk.status <> 'Cancelled';

  insert into project_rebaseline_requests (project_id, requested_by, from_version, to_version, reason_category,
    justification, previous_end, proposed_end, changes, routed_to)
  values (p_project_id, v_me, v_from, v_from + 1, p_reason_category, btrim(p_justification), v_prev_end, v_new_end,
    p_changes, public.r2_rebaseline_approver(p_project_id, v_me, v_from + 1))
  returning id into v_id;
  return v_id;
end;
$$;
grant execute on function public.request_rebaseline(uuid, text, text, jsonb) to authenticated;

create or replace function public.withdraw_rebaseline_request(p_request_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update project_rebaseline_requests
     set status = 'withdrawn', decided_by = public.my_person_id(), decided_at = now()
   where id = p_request_id and status = 'pending' and requested_by = public.my_person_id();
  if not found then raise exception 'Only the person who sent a pending request can withdraw it.'; end if;
end;
$$;
grant execute on function public.withdraw_rebaseline_request(uuid) to authenticated;

create or replace function public.can_decide_rebaseline(p_request_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from project_rebaseline_requests r
     where r.id = p_request_id and r.status = 'pending'
       and public.my_person_id() is not null
       and (
         public.my_person_id() = coalesce(r.routed_to, public.r2_rebaseline_approver(r.project_id, r.requested_by, r.to_version))
       )
       and (r.requested_by <> public.my_person_id() or public.nearest_active_manager(r.requested_by) is null)
  )
$$;
grant execute on function public.can_decide_rebaseline(uuid) to authenticated;

-- 5. Decide (and apply) -----------------------------------------------------------
create or replace function public.decide_rebaseline_request(p_request_id uuid, p_approve boolean, p_notes text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  r record;
  c jsonb;
  t record;
  v_me uuid := public.my_person_id();
  v_today date := public.r2_today_manila();
  v_old_bl record;
  v_rev_id uuid;
  v_pv_id uuid;
  v_pv_no int;
  v_bl_id uuid;
  v_start date;
  v_due date;
  v_hours numeric;
  v_assignee uuid;
  v_end date;
  v_pstart date;
  v_total numeric;
  v_count int;
  v_label text;
begin
  if not public.r2_rebaseline_enabled() then
    raise exception 'Re-baseline isn''t available yet.';
  end if;
  select * into r from project_rebaseline_requests where id = p_request_id for update;
  if r.id is null then raise exception 'Request not found.'; end if;
  if r.status <> 'pending' then raise exception 'This request was already decided.'; end if;
  if not public.can_decide_rebaseline(p_request_id) then
    raise exception 'This request is routed to %.',
      coalesce((select name from people where id = r.routed_to), 'another approver');
  end if;

  if not p_approve then
    if length(btrim(coalesce(p_notes, ''))) = 0 then
      raise exception 'Give a reason for declining.';
    end if;
    update project_rebaseline_requests
       set status = 'rejected', decided_by = v_me, decided_at = now(), decision_notes = btrim(p_notes)
     where id = p_request_id;
    return p_request_id;
  end if;

  -- The plan may have moved since the request was sent: check it again.
  perform public.r2_rebaseline_check(r.project_id, r.changes);

  -- Approved paths for the locked columns (same flags as the extension and
  -- WBS-save RPCs). Local to this transaction.
  perform set_config('app.bypass_due_date_lock', 'on', true);
  perform set_config('app.bypass_start_date_lock', 'on', true);
  perform set_config('app.bypass_timelines_lock_governance', 'on', true);

  for c in select * from jsonb_array_elements(r.changes) loop
    select * into t from tasks where id = (c->>'task_id')::uuid;
    v_start := coalesce(nullif(c->>'start', '')::date, t.start_date::date);
    v_due := nullif(c->>'due', '')::date;
    v_hours := coalesce(nullif(c->>'estimated_hours', '')::numeric, t.estimated_hours);
    v_assignee := coalesce(nullif(c->>'assignee_id', '')::uuid, t.assignee_id);
    if v_start is not distinct from t.start_date::date and v_due is not distinct from t.current_due_date::date
       and v_hours is not distinct from t.estimated_hours and v_assignee is not distinct from t.assignee_id then
      continue;
    end if;

    insert into project_rebaseline_task_changes (request_id, project_id, task_id, task_name, task_status, logged_hours,
      prev_start, new_start, prev_due, new_due, prev_hours, new_hours, prev_assignee_id, new_assignee_id, was_overdue)
    values (r.id, r.project_id, t.id, t.name, t.status, public.r2_task_logged_hours(t.id),
      t.start_date::date, v_start, t.current_due_date::date, v_due, t.estimated_hours, v_hours, t.assignee_id, v_assignee,
      t.current_due_date is not null and t.current_due_date::date < v_today);

    if t.status = 'Not Started' and v_start is distinct from t.start_date::date then
      update tasks set start_date = v_start, start_date_standard = v_start where id = t.id;
    end if;
    update tasks
       set current_due_date = v_due,
           estimated_hours = v_hours,
           assignee_id = v_assignee
     where id = t.id;
  end loop;

  -- The new plan is the baseline for every open task from here on.
  update tasks set original_due_date = current_due_date
   where project_id = r.project_id and not coalesce(is_archived, false) and not coalesce(is_scoping, false)
     and status not in ('Done', 'Cancelled') and current_due_date is not null
     and original_due_date is distinct from current_due_date;

  select max(current_due_date)::date, min(start_date)::date into v_end, v_pstart
    from tasks where project_id = r.project_id and not coalesce(is_archived, false) and not coalesce(is_scoping, false)
     and status <> 'Cancelled';
  select coalesce(sum(estimated_hours) filter (where parent_task_id is null), 0), count(*)
    into v_total, v_count
    from tasks where project_id = r.project_id and not coalesce(is_archived, false) and not coalesce(is_scoping, false);

  update projects
     set end_date = coalesce(v_end, end_date),
         original_due_date = coalesce(v_end, original_due_date),
         wbs_status = 'baseline_locked'
   where id = r.project_id;

  -- Close the open plan revision (edits since the last baseline).
  update project_revisions set status = 'applied', applied_by = v_me, applied_at = now()
   where project_id = r.project_id and status = 'in_progress'
  returning id into v_rev_id;

  -- New plan version + baseline snapshot of the plan as it is now.
  select * into v_old_bl from project_baselines where project_id = r.project_id and is_active order by version_number desc limit 1;
  select coalesce(max(version_number), 0) + 1 into v_pv_no from project_plan_versions where project_id = r.project_id;
  insert into project_plan_versions (project_id, version_number, created_by, source, revision_id, mode, total_est_hours, task_count, start_date, end_date)
  values (r.project_id, v_pv_no, v_me, 'revision_applied', v_rev_id, coalesce(v_old_bl.mode, 'manual'), v_total, v_count,
    coalesce(v_old_bl.start_date, v_pstart), v_end)
  returning id into v_pv_id;
  if v_rev_id is not null then
    update project_revisions set resulting_plan_version_id = v_pv_id where id = v_rev_id;
  end if;

  insert into project_plan_version_tasks (plan_version_id, task_id, parent_task_id, name, estimated_hours, assignee_name, effort,
    depends_on, start_date_full, end_date_full, start_date_standard, end_date_standard)
  select v_pv_id, tk.id, tk.parent_task_id, tk.name, tk.estimated_hours, pe.name, tk.effort,
         coalesce((select jsonb_agg(td.depends_on_task_id) from task_dependencies td where td.task_id = tk.id), '[]'::jsonb),
         coalesce(tk.start_date_full, tk.start_date)::date, tk.current_due_date::date,
         coalesce(tk.start_date_standard, tk.start_date)::date, tk.current_due_date::date
    from tasks tk left join people pe on pe.id = tk.assignee_id
   where tk.project_id = r.project_id and not coalesce(tk.is_archived, false) and not coalesce(tk.is_scoping, false);

  update project_baselines set is_active = false where project_id = r.project_id and is_active;
  insert into project_baselines (project_id, captured_by, version_number, is_active, reason, mode, total_est_hours, task_count,
    start_date, end_date, approved_by)
  values (r.project_id, v_me, r.to_version, true,
    initcap(replace(r.reason_category, '_', ' ')) || ': ' || r.justification,
    coalesce(v_old_bl.mode, 'manual'), v_total, v_count, coalesce(v_old_bl.start_date, v_pstart), v_end, v_me)
  returning id into v_bl_id;
  insert into project_baseline_tasks (baseline_id, task_id, parent_task_id, name, estimated_hours, assignee_name, effort,
    depends_on, start_date_full, end_date_full, start_date_standard, end_date_standard)
  select v_bl_id, task_id, parent_task_id, name, estimated_hours, assignee_name, effort,
         depends_on, start_date_full, end_date_full, start_date_standard, end_date_standard
    from project_plan_version_tasks where plan_version_id = v_pv_id;

  update project_rebaseline_requests
     set status = 'approved', decided_by = v_me, decided_at = now(),
         decision_notes = nullif(btrim(coalesce(p_notes, '')), ''), resulting_baseline_id = v_bl_id
   where id = p_request_id;

  v_label := case r.reason_category
    when 'scope_change' then 'scope change' when 'business_priority' then 'business priority'
    when 'resource_change' then 'resource change' when 'external_delay' then 'external / SME delay' else 'other' end;
  insert into project_notes (project_id, author_id, body)
  values (r.project_id, v_me,
    'Re-baselined to V' || r.to_version || ' (' || v_label || '). End date '
    || coalesce(to_char(r.previous_end, 'MM/DD/YYYY'), '—') || ' → ' || coalesce(to_char(v_end, 'MM/DD/YYYY'), '—')
    || '. ' || r.justification);

  return v_bl_id;
end;
$$;
grant execute on function public.decide_rebaseline_request(uuid, boolean, text) to authenticated;

-- Rollback (only if nothing was approved yet):
--   drop function if exists public.decide_rebaseline_request(uuid, boolean, text);
--   drop function if exists public.request_rebaseline(uuid, text, text, jsonb);
--   drop function if exists public.withdraw_rebaseline_request(uuid);
--   drop function if exists public.can_decide_rebaseline(uuid);
--   drop function if exists public.r2_rebaseline_check(uuid, jsonb);
--   drop function if exists public.r2_rebaseline_approver(uuid, uuid, int);
--   drop function if exists public.r2_top_start_approver(uuid);
--   drop function if exists public.r2_can_request_rebaseline(uuid);
--   drop function if exists public.r2_task_logged_hours(uuid);
--   drop function if exists public.r2_rebaseline_enabled();
--   drop table if exists public.project_rebaseline_task_changes;
--   drop table if exists public.project_rebaseline_requests;

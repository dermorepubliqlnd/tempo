-- phase242 (2026-12-04, Sandra): Project ownership transfer workflow + a
-- complete ownership record.
--
-- Why: IDs own a project through Design, then it passes to a developer.
-- Today only Full Access can change projects.owner_id (Projects & Tasks Owner
-- cell / bulk edit). project_owner_history (policies.sql) silently records the
-- date ranges, but not who changed it, why, or a handover note, and nobody can
-- see it. Sandra (4 Dec): keep a thread of who owned the project from when to
-- when, with an approval process.
--
-- Rules (Sandra, 4 Dec 2026):
--   * Request: the current owner; if the owner is unavailable, the owner's
--     supervisor (or anyone above) or Full Access. Not on Closed / Cancelled
--     projects, not while a Start / Close / Re-baseline request is pending, one
--     open transfer per project.
--   * Approve: the current owner's supervisor (routed with leave / delegation,
--     effective_approver), or anyone above them (skip level), or Full Access.
--     A request sent by someone who could approve it counts as approved.
--   * Accept: the new owner must accept (or decline with a reason).
--   * Handover date: today or later. Applied the moment it's accepted if the
--     date has come, otherwise by the daily job at 00:05 Manila.
--   * Full Access correction: change the owner directly with a reason, effective
--     from the start of the current owner's period up to today (recorded
--     transfers are never rewritten); logged as a correction.
--   * Every change lands in project_owner_history with who / why / note /
--     approved / accepted, plus a project note (Audit Trail + weekly report).
--   * Once a project has started, direct owner_id edits are blocked outside
--     these paths (Drafts keep the WBS Owner field). Preview-gated until
--     release, so live Full Access edits keep working until then.
--
-- PREVIEW-GATED via r2_owner_transfer_enabled(); release = phase242b.
-- Additive: new table, new columns, new functions, one new trigger, one cron job.

-- 1. Record columns on the existing history ----------------------------------
alter table public.project_owner_history
  add column if not exists source text,               -- transfer | correction | (null = before phase242)
  add column if not exists transfer_id uuid,
  add column if not exists changed_by uuid references public.people(id),
  add column if not exists approved_by uuid references public.people(id),
  add column if not exists accepted_at timestamptz,
  add column if not exists reason_category text,
  add column if not exists handover_note text,
  add column if not exists recorded_at timestamptz default now();

-- 2. Transfer requests ------------------------------------------------------------
create table if not exists public.project_owner_transfers (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  from_owner uuid references public.people(id),
  to_owner uuid not null references public.people(id),
  requested_by uuid not null references public.people(id),
  requested_at timestamptz not null default now(),
  handover_date date not null,
  reason_category text not null check (reason_category in
    ('phase_handover', 'workload', 'leave', 'role_change', 'other')),
  handover_note text not null check (length(btrim(handover_note)) between 10 and 4000),
  status text not null default 'pending_approval' check (status in
    ('pending_approval', 'pending_acceptance', 'scheduled', 'completed', 'rejected', 'declined', 'withdrawn', 'cancelled')),
  routed_to uuid references public.people(id),
  approved_by uuid references public.people(id),
  approved_at timestamptz,
  decision_notes text,
  accepted_at timestamptz,
  declined_reason text,
  applied_at timestamptz
);
create unique index if not exists project_owner_transfers_one_open
  on public.project_owner_transfers(project_id) where status in ('pending_approval', 'pending_acceptance', 'scheduled');
create index if not exists project_owner_transfers_project_idx on public.project_owner_transfers(project_id);

alter table public.project_owner_transfers enable row level security;
drop policy if exists project_owner_transfers_select on public.project_owner_transfers;
create policy project_owner_transfers_select on public.project_owner_transfers
  for select to authenticated using (public.can_see_project(project_id));
grant select on public.project_owner_transfers to authenticated;

-- 3. Helpers --------------------------------------------------------------------------
create or replace function public.r2_owner_transfer_enabled() returns boolean
language sql stable as $$
  select coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-tempo-channel', '') = 'preview'
$$;
grant execute on function public.r2_owner_transfer_enabled() to authenticated;

create or replace function public.r2_owner_reason_label(p text) returns text
language sql immutable as $$
  select case p when 'phase_handover' then 'phase handover' when 'workload' then 'workload rebalancing'
    when 'leave' then 'leave / absence' when 'role_change' then 'role change' when 'correction' then 'correction' else 'other' end
$$;

-- Can approve a transfer away from p_owner: anyone above the owner, or Full Access.
create or replace function public.r2_can_approve_owner_transfer(p_owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_access_level() = 'full'
      or (p_owner is not null and p_owner <> public.my_person_id() and public.is_approver_for(p_owner))
$$;
grant execute on function public.r2_can_approve_owner_transfer(uuid) to authenticated;

-- Applies an accepted transfer (or a correction) to the project and the record.
create or replace function public.r2_apply_owner_change(p_project_id uuid, p_new_owner uuid, p_from date,
  p_source text, p_transfer_id uuid, p_changed_by uuid, p_approved_by uuid, p_accepted_at timestamptz,
  p_reason text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_old uuid;
  v_hist uuid;
begin
  select owner_id into v_old from projects where id = p_project_id;
  perform set_config('app.owner_transfer', 'on', true);
  update projects set owner_id = p_new_owner where id = p_project_id;
  perform set_config('app.owner_transfer', 'off', true);

  -- The history trigger (record_project_owner_change) dates rows with the
  -- server's UTC date; set the real effective dates explicitly.
  select id into v_hist from project_owner_history
   where project_id = p_project_id and person_id = p_new_owner and effective_to is null
   order by effective_from desc limit 1;
  if v_hist is null then
    insert into project_owner_history (project_id, person_id, effective_from)
    values (p_project_id, p_new_owner, p_from) returning id into v_hist;
  end if;
  -- Periods that would start after the new start are superseded (corrections only).
  delete from project_owner_history
   where project_id = p_project_id and id <> v_hist and effective_from > p_from;
  -- The period just before ends the day before the handover (no gap, no overlap).
  update project_owner_history
     set effective_to = greatest(effective_from, p_from - 1)
   where id = (select id from project_owner_history
                where project_id = p_project_id and id <> v_hist and effective_from <= p_from
                order by effective_from desc, effective_to desc nulls first limit 1);
  -- Anything else still overlapping is cut at the same day (corrections only).
  update project_owner_history
     set effective_to = greatest(effective_from, p_from - 1)
   where project_id = p_project_id and id <> v_hist and (effective_to is null or effective_to >= p_from);
  update project_owner_history
     set effective_from = p_from, source = p_source, transfer_id = p_transfer_id, changed_by = p_changed_by,
         approved_by = p_approved_by, accepted_at = p_accepted_at, reason_category = p_reason,
         handover_note = p_note, recorded_at = now()
   where id = v_hist;

  insert into project_notes (project_id, author_id, body)
  values (p_project_id, coalesce(p_changed_by, p_new_owner),
    case when p_source = 'correction' then 'Owner corrected' else 'Ownership transferred' end
    || ': ' || coalesce((select name from people where id = v_old), '—') || ' → '
    || (select name from people where id = p_new_owner) || ', effective ' || to_char(p_from, 'MM/DD/YYYY')
    || ' (' || public.r2_owner_reason_label(p_reason) || '). ' || coalesce(p_note, ''));
end;
$$;

-- 4. Guard: owner_id changes only through the paths above (preview-gated) ------------
create or replace function public.trg_r2_owner_change_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.owner_id is not distinct from old.owner_id then return new; end if;
  if coalesce(current_setting('app.owner_transfer', true), '') = 'on' then return new; end if;
  if public.my_person_id() is null then return new; end if;               -- system jobs
  if coalesce(old.wbs_status, 'draft') = 'draft' then return new; end if;  -- Draft (not started): owner set on the WBS
  if not public.r2_owner_transfer_enabled() then return new; end if;     -- live keeps the old behaviour until release
  raise exception 'Change the owner with WBS › Request › Transfer Ownership. Full Access can correct it from the project Overview › Ownership.';
end;
$$;
drop trigger if exists a_r2_owner_change_guard on public.projects;
create trigger a_r2_owner_change_guard before update of owner_id on public.projects
  for each row execute function public.trg_r2_owner_change_guard();

-- 5. Request ------------------------------------------------------------------------
create or replace function public.request_owner_transfer(p_project_id uuid, p_to_owner uuid, p_handover_date date,
  p_reason_category text, p_handover_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := public.my_person_id();
  p record;
  v_id uuid;
  v_routed uuid;
  v_auto boolean;
  v_today date := (now() at time zone 'Asia/Manila')::date;
begin
  if not public.r2_owner_transfer_enabled() then raise exception 'Ownership transfer isn''t available yet.'; end if;
  if v_me is null then raise exception 'Sign in again to continue.'; end if;
  select * into p from projects where id = p_project_id;
  if p.id is null then raise exception 'Project not found.'; end if;
  if not (p.owner_id = v_me or public.r2_can_approve_owner_transfer(p.owner_id)) then
    raise exception 'Only the project owner, someone above them, or Full Access can request an ownership transfer.';
  end if;
  if p.wbs_status = 'closed' or p.status in ('Cancelled', 'Completed') then
    raise exception 'This project is closed or cancelled, so its owner can''t change.';
  end if;
  if exists (select 1 from project_baseline_requests r where r.project_id = p_project_id and r.status = 'pending')
     or exists (select 1 from project_closure_requests r where r.project_id = p_project_id and r.status = 'pending')
     or exists (select 1 from project_rebaseline_requests r where r.project_id = p_project_id and r.status = 'pending') then
    raise exception 'A Start Project, Close Project or Re-baseline request is waiting for a decision. Decide or withdraw it first.';
  end if;
  if exists (select 1 from project_owner_transfers t where t.project_id = p_project_id
             and t.status in ('pending_approval', 'pending_acceptance', 'scheduled')) then
    raise exception 'An ownership transfer is already in progress on this project.';
  end if;
  if p_to_owner is null or not exists (select 1 from people pe where pe.id = p_to_owner and pe.is_active) then
    raise exception 'Pick an active person as the new owner.';
  end if;
  if p_to_owner = p.owner_id then raise exception 'That person already owns the project.'; end if;
  if p_handover_date is null or p_handover_date < v_today then
    raise exception 'The handover date must be today or later.';
  end if;
  if p_reason_category is null or p_reason_category not in ('phase_handover', 'workload', 'leave', 'role_change', 'other') then
    raise exception 'Pick a reason for the transfer.';
  end if;
  if length(btrim(coalesce(p_handover_note, ''))) < 10 then
    raise exception 'Add a handover note (at least 10 characters): what''s done, what''s open, where the files are.';
  end if;

  v_auto := p.owner_id is distinct from v_me and public.r2_can_approve_owner_transfer(p.owner_id);
  v_routed := case when v_auto then v_me else coalesce(public.effective_approver(p.owner_id), public.nearest_active_manager(p.owner_id)) end;

  insert into project_owner_transfers (project_id, from_owner, to_owner, requested_by, handover_date, reason_category,
    handover_note, status, routed_to, approved_by, approved_at)
  values (p_project_id, p.owner_id, p_to_owner, v_me, p_handover_date, p_reason_category, btrim(p_handover_note),
    case when v_auto then 'pending_acceptance' else 'pending_approval' end, v_routed,
    case when v_auto then v_me end, case when v_auto then now() end)
  returning id into v_id;
  return v_id;
end;
$$;
grant execute on function public.request_owner_transfer(uuid, uuid, date, text, text) to authenticated;

-- 6. Approve / decline (supervisor, skip level, Full Access) ------------------------
create or replace function public.decide_owner_transfer(p_transfer_id uuid, p_approve boolean, p_notes text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare t record; v_me uuid := public.my_person_id();
begin
  if not public.r2_owner_transfer_enabled() then raise exception 'Ownership transfer isn''t available yet.'; end if;
  select * into t from project_owner_transfers where id = p_transfer_id for update;
  if t.id is null then raise exception 'Request not found.'; end if;
  if t.status <> 'pending_approval' then raise exception 'This request was already decided.'; end if;
  if not public.r2_can_approve_owner_transfer(t.from_owner) or v_me = t.requested_by then
    raise exception 'This request is for %''s supervisor (or someone above them) to decide.',
      coalesce((select name from people where id = t.from_owner), 'the owner');
  end if;
  if not p_approve then
    if length(btrim(coalesce(p_notes, ''))) = 0 then raise exception 'Give a reason for declining.'; end if;
    update project_owner_transfers set status = 'rejected', approved_by = v_me, approved_at = now(), decision_notes = btrim(p_notes)
     where id = p_transfer_id;
    return;
  end if;
  update project_owner_transfers set status = 'pending_acceptance', approved_by = v_me, approved_at = now(),
    decision_notes = nullif(btrim(coalesce(p_notes, '')), '')
   where id = p_transfer_id;
end;
$$;
grant execute on function public.decide_owner_transfer(uuid, boolean, text) to authenticated;

-- 7. New owner accepts / declines ------------------------------------------------------
create or replace function public.respond_owner_transfer(p_transfer_id uuid, p_accept boolean, p_note text default null)
returns text
language plpgsql security definer set search_path = public as $$
declare t record; v_me uuid := public.my_person_id(); v_today date := (now() at time zone 'Asia/Manila')::date;
begin
  if not public.r2_owner_transfer_enabled() then raise exception 'Ownership transfer isn''t available yet.'; end if;
  select * into t from project_owner_transfers where id = p_transfer_id for update;
  if t.id is null then raise exception 'Request not found.'; end if;
  if t.to_owner is distinct from v_me then raise exception 'Only the new owner can accept or decline this handover.'; end if;
  if t.status <> 'pending_acceptance' then raise exception 'This handover isn''t waiting for you.'; end if;
  if not p_accept then
    if length(btrim(coalesce(p_note, ''))) = 0 then raise exception 'Say why you''re declining.'; end if;
    update project_owner_transfers set status = 'declined', declined_reason = btrim(p_note) where id = p_transfer_id;
    return 'declined';
  end if;
  update project_owner_transfers set accepted_at = now(), status = 'scheduled' where id = p_transfer_id;
  if t.handover_date <= v_today then
    perform public.r2_run_owner_transfer(p_transfer_id);
    return 'completed';
  end if;
  return 'scheduled';
end;
$$;
grant execute on function public.respond_owner_transfer(uuid, boolean, text) to authenticated;

-- Applies one scheduled transfer (checks the project hasn't moved on).
create or replace function public.r2_run_owner_transfer(p_transfer_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t record; p record;
begin
  select * into t from project_owner_transfers where id = p_transfer_id and status = 'scheduled' for update;
  if t.id is null then return; end if;
  select * into p from projects where id = t.project_id;
  if p.owner_id is distinct from t.from_owner or p.wbs_status = 'closed' or p.status in ('Cancelled', 'Completed') then
    update project_owner_transfers set status = 'cancelled',
      decision_notes = coalesce(decision_notes || ' · ', '') || 'Cancelled: the project changed before the handover date.'
     where id = t.id;
    return;
  end if;
  perform public.r2_apply_owner_change(t.project_id, t.to_owner, t.handover_date, 'transfer', t.id,
    t.requested_by, t.approved_by, t.accepted_at, t.reason_category, t.handover_note);
  update project_owner_transfers set status = 'completed', applied_at = now() where id = t.id;
end;
$$;

-- Daily job: scheduled handovers whose date has come.
create or replace function public.run_scheduled_owner_transfers() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select id from project_owner_transfers
            where status = 'scheduled' and handover_date <= (now() at time zone 'Asia/Manila')::date loop
    perform public.r2_run_owner_transfer(r.id);
    n := n + 1;
  end loop;
  return n;
end;
$$;

create or replace function public.withdraw_owner_transfer(p_transfer_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t record; v_me uuid := public.my_person_id();
begin
  select * into t from project_owner_transfers where id = p_transfer_id for update;
  if t.id is null or t.status not in ('pending_approval', 'pending_acceptance', 'scheduled') then
    raise exception 'This transfer is no longer open.';
  end if;
  if not (v_me = t.requested_by or v_me = t.from_owner or public.my_access_level() = 'full') then
    raise exception 'Only the person who sent it, the current owner or Full Access can withdraw it.';
  end if;
  update project_owner_transfers set status = 'withdrawn' where id = p_transfer_id;
end;
$$;
grant execute on function public.withdraw_owner_transfer(uuid) to authenticated;

-- 8. Full Access correction -------------------------------------------------------------
create or replace function public.correct_project_owner(p_project_id uuid, p_new_owner uuid, p_effective date, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare p record; v_me uuid := public.my_person_id(); v_floor date;
begin
  if not public.r2_owner_transfer_enabled() then raise exception 'Ownership transfer isn''t available yet.'; end if;
  if public.my_access_level() is distinct from 'full' then raise exception 'Only Full Access can correct a project''s owner.'; end if;
  select * into p from projects where id = p_project_id;
  if p.id is null then raise exception 'Project not found.'; end if;
  if p_new_owner is null or not exists (select 1 from people pe where pe.id = p_new_owner) then
    raise exception 'Pick the correct owner.';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'Give a reason for the correction (at least 10 characters).'; end if;
  -- Corrections fix the CURRENT period only, so recorded transfers are never rewritten.
  select max(effective_from) into v_floor from project_owner_history where project_id = p_project_id;
  v_floor := greatest(coalesce(v_floor, (p.created_at at time zone 'Asia/Manila')::date),
                      coalesce((p.created_at at time zone 'Asia/Manila')::date, v_floor));
  if p_effective is null or p_effective > (now() at time zone 'Asia/Manila')::date or p_effective < v_floor then
    raise exception 'The effective date must be between % (start of the current owner''s period) and today.',
      to_char(v_floor, 'MM/DD/YYYY');
  end if;
  update project_owner_transfers set status = 'cancelled',
    decision_notes = coalesce(decision_notes || ' · ', '') || 'Cancelled by an owner correction.'
   where project_id = p_project_id and status in ('pending_approval', 'pending_acceptance', 'scheduled');
  perform public.r2_apply_owner_change(p_project_id, p_new_owner, p_effective, 'correction', null,
    v_me, v_me, null, 'correction', btrim(p_reason));
end;
$$;
grant execute on function public.correct_project_owner(uuid, uuid, date, text) to authenticated;

-- 9. Daily job at 00:05 Manila (16:05 UTC) -------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('owner-transfers-daily') where exists (select 1 from cron.job where jobname = 'owner-transfers-daily');
    perform cron.schedule('owner-transfers-daily', '5 16 * * *', 'select public.run_scheduled_owner_transfers()');
  end if;
end $$;

-- Rollback (if nothing was transferred yet):
--   select cron.unschedule('owner-transfers-daily');
--   drop trigger if exists a_r2_owner_change_guard on public.projects;
--   drop function if exists public.correct_project_owner(uuid, uuid, date, text), public.withdraw_owner_transfer(uuid),
--     public.run_scheduled_owner_transfers(), public.r2_run_owner_transfer(uuid), public.respond_owner_transfer(uuid, boolean, text),
--     public.decide_owner_transfer(uuid, boolean, text), public.request_owner_transfer(uuid, uuid, date, text, text),
--     public.trg_r2_owner_change_guard(), public.r2_apply_owner_change(uuid, uuid, date, text, uuid, uuid, uuid, timestamptz, text, text),
--     public.r2_can_approve_owner_transfer(uuid), public.r2_owner_reason_label(text), public.r2_owner_transfer_enabled();
--   drop table if exists public.project_owner_transfers;
--   (the new project_owner_history columns can stay; they are nullable)

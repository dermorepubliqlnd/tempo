-- phase241 (2026-12-04, Sandra): Knowledge Base for Re-baseline (V2+) and the
-- WBS "Request" button (released 4 Dec 2026, phase240 + main 9d4219a).
--   * KB-0018 Due Dates & Extensions: re-baseline row, new section, Committed note
--   * KB-0004 Approval Rights: re-baseline approval + action rows
--   * KB-0022 WBS: "Request ▾" replaces "Request Project Closure"
--   * KB-0006 Project Stages: due dates also move by re-baseline; Close via Request
--   * KB-0014 Projects: Terms: Days Extended / Committed End / Baseline Approved By
--   * New "December 4 Release" (What's new), pinned; KB-0039 unpinned (stays published)
-- Each edit must find its text exactly once, or the whole file stops (nothing saved).
begin;

create or replace function pg_temp.kb_swap(p_no int, p_old text, p_new text) returns void
language plpgsql as $$
declare c text; n int;
begin
  select content into c from public.kb_entries where article_number = p_no;
  n := (length(c) - length(replace(c, p_old, ''))) / greatest(length(p_old), 1);
  if n <> 1 then
    raise exception 'phase241: KB-% text found % times (expected 1): %', p_no, n, left(p_old, 60);
  end if;
  update public.kb_entries set content = replace(c, p_old, p_new), updated_at = now() where article_number = p_no;
end $$;

-- KB-0018 ---------------------------------------------------------------------
select pg_temp.kb_swap(18,
  $o$From then on it changes **only through an approved extension**,$o$,
  $n$From then on it changes **only through an approved extension or re-baseline**,$n$);
select pg_temp.kb_swap(18,
  $o$| Rejected extension | {danger:No} |$o$,
  $n$| Approved **Re-baseline** | {success:Yes}: the re-planned tasks take their new dates, and the new plan becomes the baseline |
| Rejected extension or re-baseline | {danger:No} |$n$);
select pg_temp.kb_swap(18,
  $o$### Committed Due and vs Committed$o$,
  $n$### Re-baseline: when the plan itself has to change
Use an extension when a task or the project simply needs more time. Use a **re-baseline** when scope, priority or resourcing has changed and the current plan no longer reflects reality, for example a new module added mid-project.

**Who:** the **project owner**, or the owner's **supervisor** if the owner is on leave or unavailable. Started projects only (not Draft, Closed or Ongoing projects).

**How:** on the **WBS** page, click **Request** › **Re-baseline**. You see every open task:
- **Done** and **Cancelled** tasks stay exactly as they are.
- **In Progress** tasks keep their Start date and logged hours. You can move the Due date and change Estimated hours (never below the hours already logged). The assignee can change only if no hours are logged.
- **Not Started** tasks can change Start, Due, Estimated hours and assignee.
- New dates are today or later, and a task can't start before a task it depends on is due. Tasks that are already overdue stay late on record.

Pick a reason (Scope change, Business priority, Resource change, External / SME delay or Other), explain why, and click **Send for approval**. Decide or withdraw any pending extension requests first.

**Approval:** it goes to the same approver as **Start Project**, in **Approval Center**. The 3rd baseline (V3) and later go to the top approver. The plan doesn't change until it's approved. While it waits, the WBS shows **Re-baseline V2 requested · Awaiting …** and you can **Withdraw** it.

**Once approved:** the new plan becomes **Baseline V2** (then V3, and so on). Variance, Days Extended and "Shifted" are measured against it from then on. The earlier baselines and every finished task stay on record, a note is added to the project, and the change shows in the Audit Trail. The **Committed** dates (V1) never move, so the original commitment is always visible.

### Committed Due and vs Committed$n$);
select pg_temp.kb_swap(18,
  $o$Extensions, shifts and re-planning never change it.$o$,
  $n$Extensions, shifts, re-planning and re-baselines never change it.$n$);

-- KB-0004 ---------------------------------------------------------------------
select pg_temp.kb_swap(4,
  $o$| **Close Project request** | The project owner | {success:Yes}, routed to the first one up who holds the right or Full Access | {success:Yes} | {accent:Project Close} (or Full Access) |$o$,
  $n$| **Close Project request** | The project owner | {success:Yes}, routed to the first one up who holds the right or Full Access | {success:Yes} | {accent:Project Close} (or Full Access) |
| **Re-baseline request** | The project owner | {success:Yes}, routed like Start Project; the 3rd baseline (V3) and later go to the top approver | {danger:No} unless they also hold the right | {accent:Project Start} |$n$);
select pg_temp.kb_swap(4,
  $o$| Plan the project (WBS, tasks, dates) | {neutral:—} | {neutral:—} | {success:Yes} | {success:Yes} |$o$,
  $n$| Plan the project (WBS, tasks, dates) | {neutral:—} | {neutral:—} | {success:Yes} | {success:Yes} |
| Request a re-baseline (WBS › Request) | {neutral:—} | {success:Yes} (the owner's supervisor) | {success:Yes} | {neutral:—} |$n$);

-- KB-0022 ---------------------------------------------------------------------
select pg_temp.kb_swap(22,
  $o$**Request Project Closure** (sends a Close Project request; the Stage shows Closing until it's decided, then Closed)$o$,
  $n$**Request ▾** (**Re-baseline** sends a new baseline for approval; **Close Project** sends a Close Project request, and the Stage shows Closing until it's decided, then Closed)$n$);
select pg_temp.kb_swap(22,
  $o$appear only after you click Request Project Closure.$o$,
  $n$appear only after you choose **Request** › **Close Project**.$n$);

-- KB-0006 ---------------------------------------------------------------------
select pg_temp.kb_swap(6,
  $o$(they then move only through extensions or a late-finish shift);$o$,
  $n$(they then move only through extensions, a late-finish shift or an approved re-baseline);$n$);
select pg_temp.kb_swap(6,
  $o$- Before **Close Project** (WBS page)$o$,
  $n$- Before **Close Project** (WBS page, **Request** › **Close Project**)$n$);

-- KB-0014 ---------------------------------------------------------------------
select pg_temp.kb_swap(14,
  $o$Moves only when an extension is approved. |$o$,
  $n$Moves when an extension is approved; starts again from the new plan after an approved re-baseline. |$n$);
select pg_temp.kb_swap(14,
  $o$| **Committed End** | The project end date when Start Project was approved. Never moves.$o$,
  $n$| **Committed End** | The project end date when Start Project was approved. Never moves, not even after a re-baseline.$n$);
select pg_temp.kb_swap(14,
  $o$| **Baseline Approved By / On** | Who locked the baseline, and when. Blank while in Draft. |$o$,
  $n$| **Baseline Approved By / On** | Who approved the current baseline (Start Project, or the latest re-baseline), and when. Blank while in Draft. |$n$);

-- What's new ------------------------------------------------------------------
insert into public.kb_entries (category_id, title, content, sort_order, is_active, is_pinned, created_by, updated_by)
select k.category_id, 'December 4 Release', $kb$**When a project's plan really has to change, you can now re-baseline it.** The owner re-plans the remaining work, an approver signs it off, and it becomes the new baseline (V2). What was first committed (V1) stays on record.

## What changed, and what you do

@@ One Request button || On the **WBS** page, **Request Project Closure** is now **Request ▾**, with **Re-baseline** and **Close Project**. You only see the options you can use. || Save your changes first. **Request** stays grey while you have unsaved changes.
@@ Re-baseline the remaining work || Choose **Request** › **Re-baseline**. Move dates, hours and assignees on the open tasks. Done and Cancelled tasks stay as they are, and In Progress tasks keep their Start date and logged hours. || Pick a reason, say why, and click **Send for approval**.
@@ Approval, like Start Project || The request goes to the same approver as **Start Project**, in **Approval Center**. The 3rd baseline (V3) and later go to the top approver. || Approvers: check the before → after list, then **Approve** or **Decline** with a reason.
@@ V2 becomes the baseline || Once approved, variance and Days Extended are measured against the new baseline. The project Overview also shows the initial commitment (V1). || Nothing to do. The Committed dates never move.

## Good to know

- **Extension or re-baseline?** A task that simply needs more time still uses an **extension**. Re-baseline is for real changes in scope, priority or resourcing.
- **Who can request:** the project owner, or the owner's supervisor if the owner is on leave or unavailable.
- **Overdue tasks stay late on record**, even after they're moved in a re-baseline.

## Want the detail?

- [[Due Dates & Extensions After Project Start]]
- [[Approval Rights & Permissions Matrix]]
$kb$, 0, true, true, k.created_by, k.created_by
from public.kb_entries k where k.article_number = 39;

-- No updated_at bump: unpinning isn't a content change.
update public.kb_entries set is_pinned = false where article_number = 39;

commit;

select article_number, title, is_active, is_pinned, updated_at::date
from public.kb_entries
where article_number in (4, 6, 14, 18, 22, 39) or title = 'December 4 Release'
order by article_number;

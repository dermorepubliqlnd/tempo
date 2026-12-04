-- phase243 (2026-12-04, Sandra): Knowledge Base for Project ownership transfer
-- and the Project Information locks after Start (released 4 Dec 2026, phase242).
--   * KB-0040 December 4 Release: intro + three cards + good-to-know line (same release day)
--   * KB-0004 Approval Rights: ownership transfer approval + action rows
--   * KB-0022 WBS: Request › Transfer Ownership; Project Information after Start
--   * KB-0014 Projects: Terms: Owner
-- Each edit must find its text exactly once, or the whole file stops (nothing saved).
begin;

create or replace function pg_temp.kb_swap(p_no int, p_old text, p_new text) returns void
language plpgsql as $$
declare c text; n int;
begin
  select content into c from public.kb_entries where article_number = p_no;
  n := (length(c) - length(replace(c, p_old, ''))) / greatest(length(p_old), 1);
  if n <> 1 then
    raise exception 'phase243: KB-% text found % times (expected 1): %', p_no, n, left(p_old, 60);
  end if;
  update public.kb_entries set content = replace(c, p_old, p_new), updated_at = now() where article_number = p_no;
end $$;

-- KB-0040 ---------------------------------------------------------------------
select pg_temp.kb_swap(40,
  $o$What was first committed (V1) stays on record.$o$,
  $n$What was first committed (V1) stays on record. **Projects can also be handed to a new owner**, with approval, and every owner stays on record.$n$);
select pg_temp.kb_swap(40,
  $o$

## Good to know$o$,
  $n$
@@ Hand a project to a new owner || Choose **Request** › **Transfer Ownership**. Pick the new owner, the handover date (today or later), a reason, and write a handover note: what's done, what's open, where the files are. || The owner's supervisor (or anyone above, or Full Access) approves, then the new owner **accepts** it in **Approval Center**.
@@ Every owner on record || **Project Overview › Ownership** shows who owned the project from when to when, why, and the handover note. Full Access can **Correct owner** for a wrong record; it's logged. || Open a past owner's row to read their handover note.
@@ Fewer edits after Start || Once a project has started, **Project Information** only lets you change Name, Priority, Category, Source, Project Type, Planning Type, Complexity and Description. Owner and Start Date are locked. || Owner: **Transfer Ownership**. Dates: an extension or a re-baseline.

## Good to know$n$);
select pg_temp.kb_swap(40,
  $o$- **Overdue tasks stay late on record**, even after they're moved in a re-baseline.$o$,
  $n$- **Overdue tasks stay late on record**, even after they're moved in a re-baseline.
- **Owner not available?** Their supervisor (or anyone above them) or Full Access can send the transfer instead. The new owner still accepts it.
- **On the handover date** the new owner gets the WBS and owner requests. Task assignees, dates and logged hours don't change.$n$);
select pg_temp.kb_swap(40,
  $o$- [[Approval Rights & Permissions Matrix]]$o$,
  $n$- [[Approval Rights & Permissions Matrix]]
- [[WBS: Building & Editing Tasks]]$n$);

-- KB-0004 ---------------------------------------------------------------------
select pg_temp.kb_swap(4,
  $o$| **Re-baseline request** | The project owner | {success:Yes}, routed like Start Project; the 3rd baseline (V3) and later go to the top approver | {danger:No} unless they also hold the right | {accent:Project Start} |$o$,
  $n$| **Re-baseline request** | The project owner | {success:Yes}, routed like Start Project; the 3rd baseline (V3) and later go to the top approver | {danger:No} unless they also hold the right | {accent:Project Start} |
| **Ownership transfer** (then the new owner accepts) | The current project owner | {success:Yes} (anyone above them can too) | {success:Yes} | {neutral:—} |$n$);
select pg_temp.kb_swap(4,
  $o$| Request a re-baseline (WBS › Request) | {neutral:—} | {success:Yes} (the owner's supervisor) | {success:Yes} | {neutral:—} |$o$,
  $n$| Request a re-baseline (WBS › Request) | {neutral:—} | {success:Yes} (the owner's supervisor) | {success:Yes} | {neutral:—} |
| Request an ownership transfer (WBS › Request) | {neutral:—} | {success:Yes} (if the owner is unavailable) | {success:Yes} | {success:Yes} |
| Accept or decline a handover | {success:Yes} (the new owner) | {neutral:—} | {neutral:—} | {neutral:—} |
| Correct a project's owner (logged, with a reason) | {neutral:—} | {neutral:—} | {neutral:—} | {success:Yes} |$n$);

-- KB-0022 ---------------------------------------------------------------------
select pg_temp.kb_swap(22,
  $o$(**Re-baseline** sends a new baseline for approval;$o$,
  $n$(**Re-baseline** sends a new baseline for approval; **Transfer Ownership** hands the project to a new owner;$n$);
select pg_temp.kb_swap(22,
  $o$- A new project needs **Project Name, Owner and Start Date** before its first save. The rest of the WBS appears after that.$o$,
  $n$- A new project needs **Project Name, Owner and Start Date** before its first save. The rest of the WBS appears after that.
- **Once the project has started**, only **Project Name, Priority, Category, Source, Project Type, Planning Type, Complexity and Description** can be changed here. **Owner**, **Start Date** and **Ongoing container** are locked: change the owner with **Request** › **Transfer Ownership**, and dates through an extension or a re-baseline.$n$);

-- KB-0014 ---------------------------------------------------------------------
select pg_temp.kb_swap(14,
  $o$| **Owner** | The person accountable for the whole project. Different from a task's Assignee. |$o$,
  $n$| **Owner** | The person accountable for the whole project. Different from a task's Assignee. Once a project has started it changes only through **Transfer Ownership** (WBS › Request) or a Full Access correction. Every owner and their dates show in **Overview › Ownership**. |$n$);

commit;

select article_number, title, is_pinned, updated_at::date from public.kb_entries where article_number in (4, 14, 22, 40) order by 1;

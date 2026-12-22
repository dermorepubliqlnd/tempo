-- phase248 (2026-12-22, Sandra: "push with KB release"): Knowledge Base for the
-- 22 Dec 2026 releases (Notion history, Timeliness, Team Workload, Approval Center).
--   * New "December 22 Release" (What's new), pinned; KB-0040 unpinned (stays published)
--   * KB-0014 Projects: Terms: Created In and Supported By rows
-- Runs as one transaction: if anything doesn't match, nothing is saved.
begin;

do $do$
declare c text; n int;
  v_old text := $o$Every owner and their dates show in **Overview › Ownership**. |$o$;
  v_new text := $n$Every owner and their dates show in **Overview › Ownership**. |
| **Created In** | Where the project started: Tempo, or the old Notion tracker. IDs that start with **N-** are projects that were finished or cancelled in Notion before Tempo. They're read-only records. |
| **Supported By** | People who helped on a project from the old Notion tracker, besides the owner. |$n$;
begin
  select content into c from public.kb_entries where article_number = 14;
  n := (length(c) - length(replace(c, v_old, ''))) / length(v_old);
  if n is distinct from 1 then raise exception 'phase248: KB-0014 text found % times (expected 1)', n; end if;
  update public.kb_entries set content = replace(c, v_old, v_new), updated_at = now() where article_number = 14;
end $do$;

insert into public.kb_entries (category_id, title, content, sort_order, is_active, is_pinned, created_by, updated_by)
select k.category_id, 'December 22 Release', $kb$**Our project history from Notion is now in Tempo, and you can see how on time your work is.** Approvals are easier to find too, and there's a new Team Workload report for people with access to Reports.

## What changed, and what you do

@@ Projects from Notion || Projects finished or cancelled in the old Notion tracker are now in **Projects & Tasks**, with IDs that start with **N-**. They're read-only, so nothing is waiting on you. || Open one to see its owner, who supported it, its dates and a link to the original in Notion.
@@ Unfinished Notion projects || Projects that weren't finished in Notion came in as {neutral:Paused}, with regular **P-** IDs. || Owners: **Resume** the project when work starts again. If it was never planned in Tempo, it goes to Draft first so you can plan it.
@@ See your on-time rate || **Productivity** › **Timeliness** shows finished tasks as Early, On time or Late, with extensions and work sent back. The target is **90% on time**. You see yourself and anyone who reports to you. || Select your name to see the tasks behind the number.
@@ Approvals in one place || In **Approval Center**, **Re-baseline requests** and **Ownership transfers** now have their own cards and sections. They also count in **Awaiting My Approval** on My Dashboard. || Approvers: select a card to see only that type of request.
@@ Team Workload report || **Reports** › **Team Workload** shows what each person carries by month or quarter: projects, planned and logged hours, and what changed the load. Only people with access to Reports can see it. || Choose **Export** for a one-page PowerPoint or an Excel file with the details.

## Good to know

- **Need more time?** Request an extension before the due date. With **Current due date** selected, Timeliness uses the approved date, so a task finished by then counts as on time.
- **Fewer than 5 finished tasks** is too few to judge, so the rate shows in grey.
- **Keep planning and logging your hours.** Team Workload compares the two. Work that's logged but never planned shows as work not planned in Tempo, not as free time.
- **Hours from Notion are for reference only.** They don't count in productivity, utilization or timeliness.
- **Totals may differ from earlier reports.** The Team Dashboard now includes Notion projects and shows a note when they're in the period.

## Want the detail?

- [[Projects: Terms & Columns]]
- [[Due Dates & Extensions After Project Start]]
- [[Approval Rights & Permissions Matrix]]
$kb$, 0, true, true, k.created_by, k.created_by
from public.kb_entries k where k.article_number = 40;

-- No updated_at bump: unpinning isn't a content change.
update public.kb_entries set is_pinned = false where article_number = 40;

commit;

select 'QQ' q, article_number, title, is_active, is_pinned, updated_at::date, length(content) len
from public.kb_entries where article_number in (14, 40) or title = 'December 22 Release' order by 2;

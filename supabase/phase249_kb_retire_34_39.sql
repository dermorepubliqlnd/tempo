-- phase249 (2026-12-22, Sandra: "ok"): retire two older release articles,
-- KB-0034 October 28 Release and KB-0039 November 11 Release (kept on record,
-- tagged RETIRED like phase244). Before retiring:
--   * KB-0038 My Dashboard: explains the green check button (only KB-0039 did)
--   * "Want the detail?" links to the two retired articles are removed
-- One transaction: if anything doesn't match, nothing is saved.
begin;

do $do$
declare n int; left_over text;
  v_old text := $o$Each row has the timer and a **Request extension** (calendar) button.$o$;
  v_new text := $n$Each row has the timer, a green **✓** button and a **Request extension** (calendar) button.

**✓ finishes the task from here**, with the same pop-up and rules as Projects & Tasks. Hover over it to see your next step: **Mark Done**, **Ready for Review**, **Resubmit**, **Pass QA** or **Approve**. On review and sign-off tasks, the pop-up also has **For Revision**. You need time logged first; you can use **Log time** in the pop-up. A grey ✓ means the task is waiting on earlier work.
$n$;
  v_links text := $r$- \[\[(October 28|November 11) Release\]\][ ]*(\n|$)$r$;
begin
  -- keep the current text of every article this changes
  insert into public.kb_entry_versions (entry_id, title, content, edited_by)
  select id, title, content, updated_by from public.kb_entries
  where article_number = 38 or (is_active and article_number not in (34, 39) and content ~ v_links);

  select (length(content) - length(replace(content, v_old, ''))) / length(v_old) into n
  from public.kb_entries where article_number = 38;
  if n is distinct from 1 then raise exception 'phase249: KB-0038 text found % times (expected 1)', n; end if;
  update public.kb_entries set content = replace(content, v_old, v_new), updated_at = now() where article_number = 38;

  -- no updated_at bump: removing a link isn't a content change
  update public.kb_entries set content = regexp_replace(content, v_links, '', 'g')
  where is_active and article_number not in (34, 39) and content ~ v_links;

  update public.kb_entries k
     set is_active = false, is_pinned = false, retired_at = now(), retired_note = v.note
    from (values
      (34, 'Old release note. Covered in KB-0007 Completing & Validating Tasks, KB-0038 My Dashboard and KB-0023 Projects & Tasks: Tabs and Views.'),
      (39, 'Old release note. Covered in KB-0038 My Dashboard and KB-0007 Completing & Validating Tasks.')
    ) as v(no, note)
   where k.article_number = v.no and k.is_active;
  get diagnostics n = row_count;
  if n <> 2 then raise exception 'phase249: retired % articles (expected 2)', n; end if;

  select string_agg('KB-' || article_number, ', ') into left_over from public.kb_entries
  where is_active and (content like '%[[October 28 Release]]%' or content like '%[[November 11 Release]]%');
  if left_over is not null then raise exception 'phase249: still linking to a retired article: %', left_over; end if;
end $do$;

commit;

select article_number, title, is_active, retired_at::date, updated_at::date,
  (select count(*) from public.kb_entries where is_active and not coalesce(is_archived, false)) active_articles
from public.kb_entries where article_number in (7, 34, 38, 39) order by 1;

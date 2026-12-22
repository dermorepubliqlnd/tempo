# CLAUDE.md — Tempo

Read this first in every Tempo session. It explains how Tempo is built, the rules currently live, how releases work, and what's parked. **Keep it current** (see "Maintaining this file" at the bottom).

Last updated: 22 Dec 2026 (**KB-0041 December 22 Release published, phase248 run; KB-0034 + KB-0039 retired, phase249 run.** **Reports > Team Workload LIVE + Approval Center Dec 4 update LIVE**, no SQL, see section 7; `src` on main and tempo-preview now matches. Notion history import LIVE, main 030c708, tempo-preview f87a30a; phase245 + 245b run; see section 7. Also LIVE: Productivity > Timeliness view and Notion history health / progress / hours, main c11ae3b; phase246 + 247 run). Earlier 4 Dec 2026 (KB RETIRED tag LIVE, main cf34d9a, phase244. Ownership transfer + Project Information locks LIVE, main commit 2eff958; phase242 + 242b + 243 run. Also: Re-baseline V2+ and the WBS Request button LIVE, main commit 9d4219a; phase240 + phase240b run; KB-0040 + KB updates, phase241). Earlier 24 Nov 2026 (Team/All Time export LIVE, main commit 77bc967; My Work Your Turn LIVE, main commit 6c153db; no SQL. App code on `main` and `tempo-preview` now matches, but the branch histories differ (releases were file copies, not merges); don't merge blindly). Earlier 20 Nov (phase239 run: P-0007's 3 locked Done tasks set to "No Deliverable/Activity Only" so Gemmabelle can request closure. Note: phase237/238 were run from another session and are in the repo's `supabase/` folder but not in local `sql/`. Earlier, phase236 run: System Configuration Output Count backfilled to 1 on P-0030's 2 Done tasks so Nikki can request closure; phase199's trigger never back-filled older tasks, and Done locks Output Count in the app. Backlog: let owner/Full Access fill a missing Output Count on Done tasks). Earlier 11 Nov (phase235 LIVE: new tasks allowed up to the Target End; phase234 LIVE: container assignees can save task dates from the task list). Earlier 11 Nov: My Work Complete action LIVE, main = tempo-preview; no SQL; see section 7 item 7. New GitHub key received 11 Nov (not stored anywhere). Previous: 10 Nov (weekly report pptx fix LIVE, commit 5d975ca). Before that: 30 Oct (KB clean-up LIVE: 34 → 19 articles; phase232 + phase232b). Before that: 27 Oct (completion rules, My Dashboard refresh, Tasks views, utilization fix, KB-0034 + KB sweep; phase231).

---

## 1. Working with Sandra

- Sandra Barlao, L&D Director, is the product owner and approves every release. She is not a developer: explain in plain language, lead with the outcome, keep it short.
- **Never deploy to live, push to `main`, or run SQL that changes live data without her explicit "go".**
- Before changing anything, inspect how it works now. Don't assume. Flag conflicts with existing guardrails instead of overriding them.
- Prefer the smallest, safest change. Reuse existing functions, triggers and fields over parallel mechanisms.
- Releases are on **Fridays**.

## 2. Where everything lives

| Layer | Location | Notes |
|---|---|---|
| Live app | https://dermorepubliqlnd.github.io/tempo/ | Built from `main` |
| Preview app | https://dermorepubliqlnd.github.io/tempo/preview/ | Built from `tempo-preview`. **Uses the SAME live database.** Sends header `x-tempo-channel: preview` |
| Source code | github.com/dermorepubliqlnd/tempo | Package name is still `capaciq` |
| Backend | Supabase project `cwbpynyiknmktnvtoggs` (Free plan, ap-southeast-1) | Postgres + Auth + Edge Functions + pg_cron |
| This folder | OneDrive `L&D Apps/Tempo` | SQL phase files, briefs, guides, test steps (see section 8) |

Full detail: `TEMPO_SYSTEM_MAP.md` (written 13 Oct 2026; stack, deploy flow, routes, cron jobs, Edge Functions).

**Stack:** React 18 + React Router (HashRouter) + Vite + TypeScript, static build on GitHub Pages. `@supabase/supabase-js`, `pptxgenjs` + `jszip`, `lucide-react`. **No CDN script tags** (the corporate Edge network blocks them).

**Deploy:** push to `main` runs `deploy.yml`, which builds `/tempo/` and `/tempo/preview/`. Push to `tempo-preview` re-triggers it.

## 3. Database change conventions

- Changes are **hand-run SQL files**: `sql/phaseNN_short_name.sql`. Supabase tracks no migrations, so these files are the only record. **Latest: phase249 (22 Dec, KB-0034 / KB-0039 retired); phase248 (22 Dec, KB-0041); phase245 + 245b, 246 (Notion hours) and 247 (undated Notion projects) all run 22 Dec; phase244 run 4 Dec (KB retired tag); phase240–243 run the same day. Next: phase250.**
- Each file starts with a comment header: `-- phaseNN (YYYY-MM-DD, Sandra): what and why`.
- Suffixes:
  - `_DRAFT`: Knowledge Base article kept hidden (`is_active = false`) until release
  - `_AT_RELEASE` / `_RELEASE_<date>`: run only on release day, together with the matching `main` code
  - `_dryrun_tests`: runs in one transaction and rolls back; nothing saved
- Additive and safe-while-live by default. New behaviour is usually limited to **new-flow projects** (see below).
- **Preview-only gating:** a rule can check the `x-tempo-channel: preview` header so it only applies on preview. Remove the check at release and note "RELEASED <date>" in the file.
- Because preview shares the live database, test with UAT/test projects only. No uncontrolled writes to real records.
- Knowledge Base articles live in `kb_entries`. Each release has a "What's new" article (Oct 23 release = KB-0033; Oct 28 release, task completion rules = KB-0034, phase229). Writing standard: `briefs/Knowledge_Base_Framework.md` (target ≈ 18–19 articles; merge or retire before adding).
- Titles are unique per KB topic (`kb_entries_category_title_key`), so a draft of an existing article needs a different title (" (draft)").
- KB numbers come from a sequence that never rolls back: dry runs that insert articles use up numbers (KB-0035 to 0037 were used up this way on 30 Oct). Draft copies of existing articles use 900 + the article number to avoid this.
- Running SQL from the browser: on the Supabase dashboard tab, Claude reads the file into the page with a file input and posts it to the dashboard's own query endpoint (no SQL editor typing).

## 4. Key concepts (glossary)

| Term | Meaning |
|---|---|
| **New-flow project** | `projects.lifecycle_version = 2`, created on/after 13 Oct 2026. Most new rules apply only to these. Older projects (e.g. P-0117, P-0127) keep the old behaviour |
| **Ongoing container** | `projects.is_operational = true` (e.g. P-0079 Training Delivery H2 2026, P-0095). Looser task-adding rules |
| **Project Stage** | Draft → Awaiting Start → Active → Closing → Closed, plus Paused / Cancelled. Changes only via Start/Pause/Resume/Cancel/Close requests (trigger `a_project_lifecycle`) |
| **Phase** | Analysis & Scoping · Design · Development · Implementation · Evaluation & Closure (`tasks.wbs_phase`). Phases can be skipped/restored; changes logged in Audit Trail |
| **Phase lock** | While Analysis & Scoping is in the project, no task can be added to later phases until every scoping task (incl. Scope Sign-Off) is Done (phase221) |
| **Work Type** | Drives hand-off buttons. **Quality Assurance** = review step (Pass QA / For Revision). **Sign-Off** = final approval (Approve / For Revision) |
| **Check task** | A QA or Sign-Off task, or work that an open QA/Sign-Off task depends on. Function: `public.r2_is_check_task(task_id)` |
| **Module** | Design → Review → Sign-off → Build → Review → Sign-off chain, added via `r2_add_module`. Reviewer = maker's supervisor, else project owner |
| **Templates** | `task_templates`: Analysis & Scoping, delivery (Implementation), evaluation. Applied with `r2_apply_template`. "Litmos" is called **DermoU** |
| **Dates** | `committed_due_date` / `committed_end_date` = the V1 commitment, never moves. `original_due_date` = the current baseline (set at Start Project, moved only by an approved re-baseline, phase240). `current_due_date` moves via approved `extension_requests`, a late-finish shift or a re-baseline |
| **Roles** | `app_roles`: one role per person; sets sidebar pages, views and approval rights. Access levels include Full Access and Limited |

## 5. Business rules currently live

### Task completion and validation (new-flow projects)

- When a task becomes **Done**, the DB sets `actual_completion_date` = today (Manila), plus `submitted_on` / `submitted_by`. Nobody types a date; the pop-up shows "Set on submission". Trigger: `trg_r2_auto_complete` (phase215).
- **Validation:**
  - Check tasks (QA/Sign-Off steps, and work they check) → **automatic**: `validated_completion_date`, `validated_by`, `auto_validated = true`
  - Tasks with **no review after them** (e.g. Discovery Call, or an L&D task whose dependent is another non-review task) → **manual validation** in the Approval Center (phase222)
- **Completion rules (phase228, live 27 Oct 2026, ALL projects, Done from then on; no backfill).** Trigger `zzzzz_completion_rules` (`trg_completion_rules`) runs last on status → Done, for a person's action only (skips system jobs, parent tasks, closed projects, tasks with no due date, and new-flow review-chain tasks, which keep the rules above). Draft projects: system date only, no classification.
  - Early (before due) → today; **manual validation** (Approval Center)
  - On the due date → today; On Time, auto-validated at once
  - Grace window (after due, up to the next business day, holidays skipped via `next_working_day`): the app asks "Was this task completed by its due date?" and sends `completion_grace_answer`. Yes → `actual_completion_date` = due date (so the phase226 shift doesn't move dependents), `completion_timing = 'grace_on_time'`. No → today, Late
  - Later → today; Late, auto-validated at once
  - Logged late (phase198 `late_log_kind = 'logged_late'`: created after its due date) → due date, On Time, auto-validated; the phase198 >3-working-day confirmation still applies
  - Classification in `tasks.completion_timing` (early / on_time / grace_on_time / late / logged_late); cleared when the task leaves Done. Real click time stays in `submitted_on`; the original completion event stays in `task_review_events`
  - The app never sends a typed date: the Complete task pop-up shows banners (mock-ups 1–4) and the Reported Completion column is display-only
  - Auto-validated tasks lock at once, so reopening goes through `reopen_task` (Full Access / Status column), the same as late completions before
  - `auto-validations-daily` cron is unchanged and only picks up unvalidated tasks (completions from before 27 Oct still flow through it). Early completions never match it
- Before 27 Oct, older projects had the completion date entered by hand, then validated manually. Those records are unchanged.

### For Revision and resubmission

- `r2_return_task` sets the work task back to In Progress, clears completion and validation fields, adds 1 to `revision_count`, logs `returned` in `task_review_events`.
- The returning review/sign-off step **stays In Progress** (phase212).
- From a Sign-Off, work goes back to the **doer**. Review steps in between stay Done; the loop is approver ↔ doer (phase214).
- Resubmission sets a new completion date and logs `completed`. Use the latest `completed` event.

### Time-log guardrails (new-flow projects)

- Doer resubmitting needs time logged after the task came back (phase222).
- Reviewer/approver needs review time logged before Pass QA / Approve / For Revision. After a resubmission, only time logged since then counts (phase225, phase227).

### Reopen guardrails (phase191)

- Once a later step built on a task is Done, nobody can move the task off Done. The only way back is For Revision.
- A finished hand-off can only be reopened by Full Access, the project owner, or someone above the assignee. Not the assignee.

### Scheduling

- **Re-baseline** (phase240, live 4 Dec 2026): owner (or owner's supervisor) re-plans the remaining open work via WBS **Request ▾ › Re-baseline**; Start Project approvers decide (V3+ → top approver). Approval creates Baseline V n+1; V1 commitment (`committed_*`) never moves. Details: section 7.
- **Ownership transfer** (phase242, live 4 Dec 2026): WBS **Request ▾ › Transfer Ownership** → owner's supervisor / skip level / Full Access approves → new owner accepts → applied on the handover date (cron 00:05 Manila). Full Access can correct the owner (logged). After Start, Project Information locks Owner, Start Date, Ongoing container. Record: Overview › Ownership (`project_owner_history`). Details: section 7.
- **Late-finish shift** (phase226): a task Done after its `current_due_date` moves its dependents to the next working day after the actual finish, keeping their working-day length. Logged in `task_schedule_shifts`; shown as "Shifted". Started projects only.
- **Logged late** (phase198): a task whose due date is before the day it was created. Done within 3 working days of due → no approval; older → owner/manager/Full Access confirms.
- **Note:** the phase198 working-day helper counts **Mon–Fri only, no holidays**. Holidays are managed on the Time Off & Holidays page. Check before reusing for any business-day rule.

### Permissions (phase190/190b/197)

- Normal projects: only the owner, owner's direct supervisor or Full Access can add tasks or change a task's plan. Assignees keep execution updates (status, completion, outputs, notes).
- Ongoing containers: anyone can add a task for themselves (or their manager on their behalf); the assignee can edit their own task's dates until the due date passes. **phase234 (live 11 Nov):** the task-list date saves `wbs_save_task_start` / `wbs_save_task_schedule` now also accept `r2_container_date_edit_ok` (they only checked `can_manage_wbs`, so Fritzie got "You don't have permission" setting dates on her P-0079 sessions).
- **phase235 (live 11 Nov):** on timeline-locked normal projects a new task is accepted if its due date is on or before the **Target End** (`r2_project_target_end` = later of `end_date` and the latest non-archived, non-cancelled task due date; same as `forecastEndOf` on screen). Later than that → still blocked ("request a timeline extension"). Before phase235 the check used `projects.end_date`, which approved task extensions never move (only a re-baseline does), so Kristina couldn't add tasks to P-0039 / P-0066. `end_date` and `committed_end_date` are untouched.
- **Requested by Sandra 11 Nov (not built yet):** rename the labels everywhere: Committed End → **Initial Project End**, Target End → **Adjusted Project End** (screens, weekly report, KB, DB error message).

### Utilization history of deleted work (phase230)

- `deleted_person_day_hours` keeps the planned hours of deleted tasks on past days so utilization history survives (`archive_task_utilization`).
- **Manual permanent delete** from the Archive (`purge_archive_items`) no longer keeps that history: it means "it never happened" (test data, mistakes). The 90-day auto-expiry (`purge_expired_archive`) still keeps it.
- 27 Oct clean-up: removed 7–23 Oct rows for Sandra, Nikki, Joseph and Princess (UAT test projects, ≈645h), which caused "Utilization This Week 1438%". Fritzie, Gemmabelle and Khim rows kept.

### Weekly report (pptx) fix (live 10 Nov 2026, commit 5d975ca)

- Bug: when a role's **Next week** planned utilization was over 100% (red bar on Team Utilization), `patchChartXml` in `src/lib/weeklyReport/deck.ts` also inserted the red `<c:dPt>` before the chart-level `<c:dLbls>` after the last series. PowerPoint rejected the file ("found a problem with content", Repair does nothing). Hit the 26–30 Oct and 2–6 Nov reports.
- Fix: only patch `<c:dLbls>` inside a `<c:ser>`. Patch copy: `briefs/fix_weekly_report_red_bar_2026-11-04.patch`.
- Debug tip: unzip the pptx and validate `ppt/charts/*.xml` against `dml-chart.xsd` (pptx skill schemas). The usual pptxgenjs `axId`/`varyColors` order errors are harmless; any other error is the suspect.

### Time and approvals

- Auto-approval: entry under 2h, within 2 working days, within the 5h weekly allowance. Top of the reporting line is auto-approved.
- Timers stop automatically at 10pm and after idle time.
- Non-project time can be moved to a project task via correction (phase202).

## 6. App pages

My Dashboard `/` · Team (Executive) Dashboard · Projects & Tasks · Project Overview · WBS Planning `/projects/:id/wbs` · Audit Trail · Time Tracking · Approval Center · Utilization · Productivity `/hours-overview` · Time Off & Holidays · Knowledge Base · Archive · Feedback · User Management `/admin` · Reports (L&D Weekly Report pptx) · Site Settings.

**My Dashboard (refresh live 27 Oct, see section 7 item 6 and `briefs/Tempo_Dashboard_Refresh_Brief.md`):** KPI row (My Active Projects · Tasks Needing Action · Overdue Tasks · Pending Requests · Utilization This Week · Logged Hours This Week) · Awaiting My Approval · Needs My Attention · **My Work** (tabs Needs Action [Overdue + Next 7 business days] · Next 2 Weeks · Later · Waiting) | Recent Updates over My Projects · Utilization · Logged Hours · Effort vs Estimate · My Requests · Deliverable Progress. The window is today plus business days until 7 are covered (today counts; weekends and holidays skipped) via `nextBusinessDaysWindow` / `isDueBetween` in `lib/metrics.ts`, sorted by due date; Done tasks (incl. awaiting validation) are excluded. Utilization / Hours Logged / Missing hours stay weekly. **Since 11 Nov:** each My Work row has a green ✓ Complete button that opens the same Complete task pop-up / Request Revision as Projects & Tasks (shared `TaskCompletionFlow` + `lib/taskCompletion.ts`; any change to completion behaviour goes there, not into a page).

**Projects & Tasks, task list (27 Oct):**
- A sub-task that matches the filters while its parent doesn't shows the parent above it as a greyed **PARENT** context row: name and ID only, no actions, not counted, not selectable. Per-view switch **Show parent tasks** (`showParentContext`, default on). List view only.
- Collapse is applied **after** filtering (`allTaskTree` → `collapseAfterFilter`), so a collapsed parent that isn't listed can't hide the user's own sub-tasks.
- Read-only Status pills (review-chain, parent, cancelled, non-editable) use `.inline-select-static` so they line up with editable ones.
- Task statuses are only Not Started / In Progress / Done / Cancelled. "For Revision" and "Resubmitted" are tags, not statuses. So My Open Tasks = Me + Not Started + In Progress covers every open task. Tasks with no assignee (12 on 27 Oct) are in nobody's My Open Tasks; owners see them in "Tasks in My Projects".

**Project end dates (27 Oct):** every screen shows the **Target End** = `forecastEndOf()` in `Projects.tsx` (the later of `end_date` and the latest live task due date, i.e. the plan after approved extensions and shifts). The commitment stays in `committed_end_date` (fallback `original_due_date`, then `end_date`). My Dashboard "My Projects" columns: ID · Project · Health · Progress · Committed End · Target End · +/- (working days, `workingDayDelta`, same as the weekly report). Team Dashboard date range also uses the Target End.

## 7. Parked for next release (Friday 30 Oct 2026)

Details: `briefs/Tempo_Release_Oct30_Backlog.md` and `briefs/Tempo_Task_Completion_Rules_Brief.md` (with UI mockups 1–4).

1. ~~Task completion rules~~ **released 27 Oct 2026 (phase228)**, see section 5. Announced as the **October 28 Release** (KB-0034, phase229), which also covers that tasks after a late one may shift.
2. ~~My Dashboard "Next 7 business days"~~ **released 27 Oct** (see section 6).
3. ~~Bug: Utilization This Week 1438%~~ **fixed 27 Oct (phase230)**, see section 5.
6. **Released 27 Oct (Sandra's go, ahead of Friday): My Dashboard refresh** (`briefs/Tempo_Dashboard_Refresh_Brief.md`, commits fd0362b + b332a24). Fixed-height cards with internal scrolling (`.dash-kpis/.dash-main/.dash-side/.dash-row3/.dash-row2/.dash-fixed/.dash-scroll` in `index.css`); My Work tabs Needs Action · Next 2 Weeks · Later · **Waiting** (can't start yet: grey Waiting pill, no timer, "waiting on" + expected date; plus "With a reviewer"); right column = **Recent Updates** (last 7 days about my work: sent back for revision, due date shifted, assigned to me, requests decided; approved time logs skipped) over My Projects (Target End, +/-). What's Next card removed (merged into the Waiting tab); Effort vs Estimate; My Requests tabs; Deliverable Progress; "Waiting for you" folded into a Needs My Attention pill; "Mine to approve" → "Awaiting My Approval" in Approval Center. Terminology change log is in the brief.
7. **Released 11 Nov 2026 (Sandra's go, ahead of Friday): My Work "Complete" action.** Sandra chose "cover everything" (incl. QA / Sign-Off with For Revision). Built as a code-only change, no SQL. The completion flow moved out of `Projects.tsx` into shared code that both pages use: `src/lib/taskCompletion.ts` (hand-off rules, completion banner, parent status) and `src/components/TaskCompletionFlow.tsx` (Complete task pop-up, Request Revision, Log time inside both, `DoneToast`). My Work rows (mode `work`) get a green ✓ button next to the timer; it is greyed out while the task waits on earlier work; tooltip = Mark Done / Ready for Review / Resubmit / Pass QA / Approve. The flow loads fresh time entries and review events for the task when it opens; it also counts time still waiting for approval, so the pop-up's "waiting for approval" message now actually shows. Known small difference: on My Work, the parent's rolled-up Status is saved directly (Projects & Tasks goes through `updateTask`). **Pushed to `tempo-preview` 11 Nov 2026** (commits 95f7751 code + dfc0e91 CLAUDE.md sync; patch copy `briefs/my_work_complete_action_2026-11-11.patch`). Merged to `main` and LIVE 11 Nov 2026 (Sandra: "Please apply to live now"). "What's new" = **KB-0039 November 11 Release** (phase233, run 11 Nov with Sandra's go): pinned; KB-0034 unpinned but still published. KB now 20 articles (one over target): consider retiring KB-0034 later. Follow-up: KB-0038 My Dashboard / KB-0007 Completing & Validating Tasks could mention the ✓ button.
5. **Still open (no release date):**
   - **LIVE 22 Dec 2026 (`main` c11ae3b, file copy): Notion history health, progress and hours.** Patch copy `briefs/timeliness_and_notion_health_2026-12-22.patch`. History projects get Completed on time / late from their Notion dates (73 on time, 18 late, 6 without dates stay "Completed") and 100% progress (`progressOfProject`). `projects.notion_hours` (phase246, run 22 Dec) shows Notion hours in Logged hrs with a "Notion" label; reference only, never a time entry.
   - **LIVE 22 Dec 2026 (Sandra: "push approval center update and the team workload to live"): Reports > Team Workload** (code only, no SQL; file copy of `tempo-preview` 19685a1). Second tab on Reports (`?report=workload`), so visible to people with Reports access only. Files: `src/lib/teamWorkload.ts` (all rules, documented at the top), `src/components/TeamWorkloadReport.tsx`, `src/lib/workloadDeck.ts` (one-slide PowerPoint on the weekly template), `src/lib/xlsx.ts` (small multi-sheet Excel writer), `src/lib/timeliness.ts` (on-time rules now shared with `TimelinessView.tsx`; change them there). Monthly / Quarterly from Sep 2026 (`time_tracking_start_date`). Planned hours = the shared allocation engine, committed work (checked equal to Utilization for all 9 people, Dec 2026); on time = Timeliness, target 90%. "Has room" needs planned AND logged share below 60%; low plan + 60% or more logged reads "work not planned in Tempo". One-day set-up owners are ignored for owned / taken over. Projects Handled to Date = finished + cancelled owned by period end, incl. Notion history. Same push fixes a side effect of the Notion import: the engine now skips `history_only` projects, so 7 of them no longer add 0.25h/day PM time to Aug 2026 in Utilization / Productivity. Patch copy `briefs/team_workload_2026-12-22.patch`.
   - **LIVE 22 Dec 2026 (same go): Approval Center sections for Re-baseline and Ownership transfer requests** (preview commit c2447d3, 4 Dec). Both now have their own summary card and collapsible section like the other request types, and count in "Awaiting My Approval" on My Dashboard.
   - **LIVE 22 Dec 2026 (Sandra: "We can have this go live now"): Notion history import.** Brief: `briefs/Tempo_Notion_History_Brief.md` (counts, to-dos, undo). SQL `phase245_notion_history.sql` (fields + rules), `phase245b_..._DATA_AT_RELEASE.sql` and `phase245_..._dryrun_tests.sql` (both hold staff names: **never commit, public repo**). Live = `main` 030c708, same files on `tempo-preview` f87a30a. 112 finished projects = read-only history (`history_only`, NEGATIVE `project_number` shown as N-001…; use `projectCode()` in `src/lib/notionHistory.ts`), 4 came in Paused (P-0159 to P-0162, Draft underneath; Resume → Draft), P-0163 Operational Coach Certification - Pilot came in started + Paused with its 29 Notion tasks (3 open, no hours yet), 7 existing ones tagged. New `projects` columns: `created_in`, `history_only`, `supported_by`, `notion_url`, `notion_task_count`. "Handled" = completed + cancelled with `notion_task_count > 0` (107); show it in the future Team Workload summary. History counts in the Executive Dashboard, with a "Data note" under Portfolio Overview when Notion projects are in the period (Sandra's decision). **phase247 (run 22 Dec, Sandra):** the 10 history projects with no dates in Notion (N-001, 002, 004, 006, 013, 014, 033, 035, 060, 099) use their Notion created date as Created and Project Due, with a note in the description; no completion date, so Health stays "Completed". N-036 keeps a blank due date (it has a real completion date, so a created-date due would wrongly read late); P-0159 is dated when it resumes.
   - **KB for the 22 Dec releases: DONE (phase248, run 22 Dec, Sandra: "push with KB release").** New **KB-0041 December 22 Release** (Notion history, Timeliness, Approval Center sections, Team Workload), pinned; KB-0040 unpinned (still published). KB-0014 has Created In and Supported By. **phase249 (run 22 Dec, Sandra: "ok"):** KB-0034 and KB-0039 retired (tagged RETIRED); KB-0038 now explains the ✓ button; links to both removed. KB now **20 active articles**. Optional later: a Team Workload section in KB-0016, Timeliness in KB-0003, Your Turn in KB-0038.
   - Job aid / Project Lifecycle guide (`guides/`, `public/guides/project-lifecycle.html`): add the Include/Skip scoping prompt, "Shifted" dates, completion rules, Review time before For Revision, My Tasks grouping.
   - ~~KB clean-up~~ **LIVE 30 Oct 2026 (Sandra's go; phase232 + phase232b).** KB is now **19 articles**: 2, 3, 4, 5 Logging & Correcting Time, 6 Project Stages: Draft to Closed, 7 Completing & Validating Tasks, 10, 11, 14, 15, 16, 18, 22, 23, 25, 26, 32, 34, **38 My Dashboard** (new). Retired (`is_active = false`, still in History): 1, 8, 9, 12, 13, 17, 19, 20, 21, 24, 27, 28, 29, 30, 31, 33. Pinned: 4, 7, 10, 14, 38, 39 (since 11 Nov; was 34). Added 11 Nov: 39 November 11 Release. Draft copies KB-0903…0932 are in the Archive (auto-purge in 90 days). Plan: `briefs/Tempo_KB_Cleanup_Plan.md`. Next "What's new" article: pin it and unpin KB-0034. Small follow-up: KB-0010's first line contains a `[[link]]`, which shows as raw text in the card snippet on KB Home; reword that line.
   - **4 Dec 2026 (Sandra): KB retired articles tagged RETIRED, not DRAFT (phase244 run; code LIVE too: `main` commit cf34d9a, file copy of `tempo-preview` 5551ccb, `KnowledgeBase.tsx`; app code on main and tempo-preview matches again).** `kb_entries.retired_at` + `retired_note` ("Covered in KB-00xx …"). All 15 unpublished, non-archived articles (1, 8, 9, 12, 13, 17, 19, 20, 21, 24, 28, 29, 30, 31, 33) were retired in the 30 Oct clean-up; reviewed 4 Dec, every topic is covered by a published article, so none republished. Preview (Full Access) shows a grey RETIRED tag + "Retired Oct 30, 2026. Kept for history only…" banner; real drafts still show DRAFT. Live never lists unpublished articles, so the tag only shows on preview. 900-series draft copies stay in the Archive (auto-purge).
   - Backlog (Sandra, 30 Oct): KB "Was this helpful? Yes / No" + optional comment, and article view counts. Today pins are global (Full Access); users can't star or rate. Needs a new table + app code.
   - UAT checklist (Docs artifact f1e83ef3-…, node 7807d35b-ad28): add everything released after 23 Oct. UAT round-2 results (sections B, D, E) never came back.
   - `TEMPO_SYSTEM_MAP.md` is from 13 Oct; refresh after the Oct 30 release.
   - Repo copy of CLAUDE.md synced 11 Nov 2026 (with the My Work Complete release).
   - **GitHub access key for Claude's pushes expires 20 Nov 2026.** Sandra creates a new fine-grained token (repo `tempo`, Contents read/write) and pastes it in chat. Deploys themselves don't use it. Never write the key into any file: the repo is public.
   - **LIVE 24 Nov 2026 (Sandra's go): My Work "Your Turn".** Live = `main` commit 6c153db (only `MyDashboard.tsx` copied from preview commit 31e9004; main's file was identical to its base). After this, `main` and `tempo-preview` have the same app code; they differ only in CLAUDE.md and the phase237/238 SQL records. KB-0038 My Dashboard update still to do. Code only, no SQL, `MyDashboard.tsx` (`yourTurn` map). Needs Action gets a first group **Your Turn**, any due date: (a) sent back For Revision, or (b) the task had Depends-on links, all now Done/Cancelled with at least one Done (QA/Sign-Off hand-offs AND ordinary next steps; Sandra chose "all" for consistency). Tasks with no earlier steps stay date-based (guardrail against flooding). New-flow projects only, paused projects skipped. Sorted oldest hand-off first; row tag "Ready for your sign-off / review · Ready to start / Handed to you · Sent back to you · from <name> · <date>" (date = predecessor `submitted_on`, else completion date). Each task in one place only (removed from Overdue / Next 7 / Next 2 Weeks / Later). KPI Tasks Needing Action = due in 7 business days + Your Turn tasks not overdue. Needs My Attention pill unchanged. Awaiting Sandra's test + go for `main`; then a KB update (KB-0038 My Dashboard).
   - **LIVE 22 Dec 2026 (Sandra: "push to live"; `main` c11ae3b): Productivity > Timeliness view** (first built 20 Nov; code only, no SQL). Changes since: target **90%** (Sandra 22 Dec), amber 75-89; re-baselined tasks scored against V2 with a "Late before re-baseline" mark (`was_overdue`); Notion work finished before 3 Sep 2026 left out; an extension approved after completion counts as on time ("late" stamp gives way to the dates). Original notes: New `src/components/TimelinessView.tsx` + third button in `HoursOverview.tsx` (`?view=timeliness` opens it). One row per person: Done · Early / On time / Late bar · On-time % · Extensions (approved) · Avg working days late · First-pass (never returned) · Overdue now; click a row for the task list; CSV export. Toggle **Current due date** (uses DB `completion_timing` from 27 Oct, else completion date vs `current_due_date`) vs **Original due date** (`committed_due_date`, else `original_due_date`; knock-on shifts count). Logged-late tasks shown grey, left out of the %. Leaf tasks in started projects only; "Hide test projects" (UAT/Test in name) on by default; default range 27 Oct → today. Full Access sees everyone; others see themselves + people below them (`selfAndTeamBelow`). The <5-task grey-out is still a placeholder (constant at the top of the file). Mockup `briefs/Timeliness_View_Mockup.html`, patch `briefs/productivity_timeliness_view_2026-11-20.patch`. Not built yet: My Dashboard "my own timeliness" card; KB update.
   - **LIVE 24 Nov 2026 (Sandra's go): Time Tracking export on Team Time / All Time.** Preview commit 3b2e16d; live = `main` commit 77bc967 (only `TimeTracking.tsx` copied over, NOT a branch merge, so Your Turn and the other preview-only commits stay off live). Pushed via the GitHub API from the browser because the workspace shell would not start; the Actions build was the compile check. No KB article yet (could go into the next "What's new" or KB-0005 Logging & Correcting Time). The My Time "Export to Excel" menu (Detailed · Daily summary, approved/confirmed only, follows the date range + filters) now also shows on Team Time (only people with someone under them, `hasTeam`) and All Time (Full Access, `isFullAccessPage`); `canExportScope` re-checks this. Outside My Time each row starts with **Person**, the daily summary groups per person, rows sorted person → date; files `team_time_*` / `all_time_*`. Patch: `briefs/time_tracking_team_all_export_2026-11-24.patch` (against `tempo-preview` as of 24 Nov). New GitHub key received 24 Nov (not stored anywhere).
   - **LIVE 4 Dec 2026 (Sandra: "apply to live"): Re-baseline (V2+) + one "Request" button on the WBS.** Brief: `briefs/Tempo_Rebaseline_V2_Brief.md`. Live = `main` commit 9d4219a (file copy of `tempo-preview` ffa7295, NOT a merge). SQL `phase240_rebaseline.sql` + `phase240b_rebaseline_AT_RELEASE.sql` RUN on live 4 Dec (rolled-back dry run on P-0066 passed: routed to Sandra, V2 active, V1 kept, committed dates untouched). WBS header: **Request ▾** (Re-baseline · Close Project; replaces the separate Request Project Closure button) + pending tag "Re-baseline Vn requested · Awaiting X" with Withdraw + declined note. `src/lib/rebaseline.ts` (`REBASELINE_ENABLED = true`), `components/RebaselineModal.tsx`, `components/RebaselineApprovalsPanel.tsx` (Approval Center top panel + My Dashboard summary card), Overview "Baseline V2 End" + V1 commitment line, weekly report baselines filtered `is_active`. Tables `project_rebaseline_requests` / `project_rebaseline_task_changes`; RPCs `request_rebaseline`, `decide_rebaseline_request`, `withdraw_rebaseline_request`, `r2_rebaseline_check`, `r2_rebaseline_approver`, `can_decide_rebaseline`. Rules: requester = owner or owner's supervisor; approver = Start Project routing from the owner (`project_request_approver('start', owner)`), V3+ = top Project Start holder (`r2_top_start_approver`), top-of-line owner approves their own; Done/Cancelled locked; In Progress keeps start + logged hours, hours never below logged, assignee only if no hours; no backdating; no start before a predecessor's due; no pending extensions or closure; scoping tasks excluded. On approval: new `project_plan_versions` + active `project_baselines` V n+1 (old kept inactive), open revision applied, tasks/projects `original_due_date` + projects `end_date` move to the new plan, `committed_*` (V1) untouched, project note added (weekly report talk track). KB done 4 Dec (phase241): KB-0018 new "Re-baseline" section + table row, KB-0004 approval + action rows, KB-0022 / KB-0006 "Request ▾" wording, KB-0014 Days Extended / Committed End / Baseline Approved By; new **KB-0040 December 4 Release** pinned, KB-0039 unpinned (published). KB now 21 active articles (over the ~19 target: consider retiring KB-0034 / KB-0039). Timeliness view (not on repo) should use `project_rebaseline_task_changes.was_overdue` to keep V1 lateness.
   - **LIVE 4 Dec 2026 (Sandra: "apply to live now"): Project ownership transfer + Project Information locks after Start.** Live = `main` commit 2eff958 (file copy of `tempo-preview` 5b4127f, NOT a merge). SQL phase242 + phase242b RUN on live 4 Dec (rolled-back dry run on P-0066 passed: routed to Joseph, Nikki accepted, history continuous, cron `owner-transfers-daily` scheduled). KB: phase243 (KB-0040 three new cards + good-to-know, KB-0004 approval + action rows, KB-0022 Request option + Project Information after Start, KB-0014 Owner). Original preview notes: Brief: `briefs/Tempo_Ownership_Transfer_Brief.md`. Code: `tempo-preview` commit 9536e13 (`lib/ownerTransfer.ts` `OWNER_TRANSFER_ENABLED = IS_PREVIEW`, `components/OwnerTransferModal.tsx`, `OwnerTransfersPanel.tsx` (Approval Center: approvals + "Projects handed over to you"; My Dashboard summary card), `OwnershipCard.tsx` (Overview, history + Full Access "Correct owner"); WBS Request › Transfer Ownership + status tag + Withdraw; WBS Owner field + Projects bulk Owner picker locked once a project is saved). SQL `sql/phase242_owner_transfer.sql` + `phase242b_owner_transfer_AT_RELEASE.sql` (run 4 Dec); `OWNER_TRANSFER_ENABLED = true`. Rules (Sandra 4 Dec): request = owner, or anyone above / Full Access if owner unavailable; approve = owner's supervisor, skip level or Full Access (request by an approver = auto-approved); new owner must accept; handover date today or later (cron `owner-transfers-daily` 16:05 UTC applies scheduled ones); Full Access `correct_project_owner` with reason, limited to the current owner's period; guard trigger `a_r2_owner_change_guard` blocks other owner_id edits. Record = `project_owner_history` + new columns (source, transfer_id, changed_by, approved_by, accepted_at, reason_category, handover_note) + project note. Local tests: 14 scenarios passed. Also on preview (commit defaa97, Sandra 4 Dec): once a project has started, WBS Project Information locks Owner, Start Date and Ongoing container (`projectStarted`); only Name, Priority, Category, Source, Project Type, Planning Type, Complexity and Description stay editable; phase242 guard lets Drafts change owner on the WBS. Note: on 4 Dec the preview deploy did not auto-trigger after a push; ran "Build and deploy" manually (`gh workflow run 314211692 --ref main`). KB done (phase243).
   - Backlog (20 Nov): Output Count locks at Done, so a Done task with a missing count dead-ends Close Project (P-0030). Proposed: owner/Full Access may fill a *missing* count on Done tasks; filled counts stay locked. Also: System Configuration = always 1 (phase199 trigger); phase236 backfilled the only old gaps. phase239 (20 Nov) fixed P-0007 by hand (blank Output Type counts as a deliverable). Sandra chose "just P-0007 for now". On 20 Nov, other open projects still had Done tasks with no Output Count that will block closure: P-0003 (3), P-0004 (5), P-0048 (2), P-0095 (3).
   - Backlog: "First submitted" report column, revision notes history, 3 older tasks with mismatched Output Types, follow up the 12 unassigned open tasks.
   - Parked by Sandra (decided not to build): review clock pause during For Revision (planned durations already include revision rounds; doers request extensions); automatic "wait for Scope Sign-Off" on Design tasks (link manually when needed).
4. **Released 27 Oct:** Tasks system views: "Coming Up (Waiting on Others)" removed and merged into **My Open Tasks**, which shows all my open tasks again (Next action column shows Ready / Waiting on…). The R1 `action_needed` filter is retired on My Open Tasks, My Tasks by Project and My Task Calendar (`TASK_SYSTEM_RETIRED_DEFAULTS`).

## 8. Folder layout

| Folder / file | Contents |
|---|---|
| `CLAUDE.md`, `TEMPO_SYSTEM_MAP.md` | This file and the full system map |
| `sql/` | All phase SQL files (phase183 onward) + `uat_setup_oct15.sql`. **Save new phase files here** and also commit each one to the repo's `supabase/` folder (synced up to phase230 on 27 Oct 2026; phase231–233 not yet committed: commit them with the next push to `main`). **Public repo:** in test/dry-run scripts use a placeholder like `<test-user-id>` instead of real user IDs. GitGuardian flagged `request.jwt.claims` + Sandra's user ID on 27 Oct (incident #39151564): a false positive, no secret, but avoid it going forward |
| `briefs/` | Upcoming release briefs, backlog, mockups, governance brief. **Save new briefs here** |
| `guides/` | User-facing guides (Workflow Job Aid, Project Lifecycle Guide) |
| `test-steps/` | Past release test steps |
| `branding/` | App icons and favicon |
| `_archive/patches/` | Code patches from Oct 13–20, likely already in GitHub. Delete once confirmed |

Cleaned up 23 Oct 2026: deleted the old July code snapshot (`capaciq-repo`), the superseded never-applied `phase207_add_module_review_options.sql`, and two report sample PDFs. Current code is on GitHub.

## 9. Maintaining this file

At the end of any session that changes Tempo, update this file:
- Bump "Last updated" and the latest phase number.
- Add new live rules to section 5 (with phase number); move released items out of section 7.
- Add newly parked items to section 7.

Keep a copy in the root of the GitHub repo as well, so coding sessions working from the repo load it too.

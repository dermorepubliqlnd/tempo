-- phase244 (2026-12-04, Sandra): tag retired KB articles as RETIRED, not DRAFT.
-- The 15 unpublished articles (is_active = false, not in the Archive) were all
-- retired in the 30 Oct KB clean-up (phase232/232b; briefs/Tempo_KB_Cleanup_Plan.md)
-- and their content now lives in current articles. Sandra (4 Dec): republish only
-- what's really needed; tag the rest properly. Reviewed 4 Dec: every topic is
-- covered by a published article, so none is republished.
-- Additive: two nullable columns; no content or updated_at change.
begin;

alter table public.kb_entries
  add column if not exists retired_at timestamptz,
  add column if not exists retired_note text;

update public.kb_entries k
   set retired_at = '2026-10-30 12:00:00+08', retired_note = v.note
  from (values
    (1,  'Covered in KB-0014 Projects: Terms & Columns (Health, Progress and Hours Variance formulas). This version used the old Status model.'),
    (8,  'Covered in KB-0006 Project Stages: Draft to Closed (Pause and Resume).'),
    (9,  'Covered in KB-0003 Daily Activity & Per Task Views.'),
    (12, 'Covered in KB-0005 Logging & Correcting Time.'),
    (13, 'Covered in KB-0022 WBS: Building & Editing Tasks. This version used retired WBS status names.'),
    (17, 'Covered in KB-0004 Approval Rights & Permissions Matrix (routing, delegation, override).'),
    (19, 'Covered in KB-0023 Projects & Tasks: Tabs and Views (Project Overview). This version described the old header.'),
    (20, 'Covered in KB-0004 Approval Rights & Permissions Matrix (signing in and automatic sign-out).'),
    (21, 'Old release note. Its changes are in the how-to articles.'),
    (24, 'Covered in KB-0023 Projects & Tasks: Tabs and Views (Notes).'),
    (28, 'Covered in KB-0026 Ongoing Projects & Training Sessions. This version had an out-of-date validation step.'),
    (29, 'Covered in KB-0006 Project Stages: Draft to Closed (Draft projects). This version described the retired scoping-time task.'),
    (30, 'Old release note. Several statements are out of date; the changes are in the how-to articles.'),
    (31, 'Covered in KB-0026 Ongoing Projects & Training Sessions (choosing a Project Type).'),
    (33, 'Old release note. Its content moved to KB-0006, KB-0007 and KB-0022.')
  ) as v(n, note)
 where k.article_number = v.n and not k.is_active;

commit;

select article_number, title, is_active, retired_at::date, left(retired_note, 60) note
from public.kb_entries where retired_at is not null order by article_number;

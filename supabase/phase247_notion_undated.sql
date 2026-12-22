-- phase247 (2026-12-22, Sandra): Notion history projects that had no dates at all.
-- Created and Project Due = the day the project was added to Notion ("match the project created date ...
-- can also tag them as project due"). Marked in the description so it isn't read as a real deadline.
-- No completion date is set, so Health stays "Completed" (never on time / late), and the dashboards
-- place the 5 completed ones in the month they were added.
-- Not touched: N-036 (has real start and completion dates) and P-0159 (paused, dated when it resumes).
begin;
set local lock_timeout = '5s';
do $$
declare v int;
begin
  perform set_config('app.bypass_timelines_lock_governance', 'on', true);
  update public.projects p
     set end_date = d.day, created_at = d.day::timestamp at time zone 'Asia/Manila',
         description = 'Notion had no dates for this project. The due date shown is the day it was added to Notion, not a real deadline.'
  from (values (-1, date '2025-06-19'), (-2, date '2025-06-19'), (-4, date '2025-06-19'), (-6, date '2025-06-19'),
               (-13, date '2025-07-01'), (-14, date '2025-07-01'), (-33, date '2025-11-06'), (-35, date '2025-11-06'),
               (-60, date '2026-03-04'), (-99, date '2026-06-16')) d(n, day)
  where p.project_number = d.n and p.history_only and p.start_date is null and p.end_date is null and p.actual_close_date is null;
  get diagnostics v = row_count;
  if v <> 10 then raise exception 'Expected 10 projects, matched %', v; end if;
end $$;
commit;

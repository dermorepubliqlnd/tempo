-- phase246 (2026-12-22, Sandra): hours logged in the old Notion tracker, shown for reference only.
-- projects.notion_hours is NOT a time entry: productivity, utilization and timeliness never read it.
-- Only 11 Notion projects had any hours. 8 are filled here (6 history, 2 paused). The other 3
-- (P-0002, P-0003, P-0019) are tracked in Tempo with their own time logs, so they're left alone.
-- Safe while live. RUN on live 2026-12-22 (Sandra: "push to live").
begin;
set local lock_timeout = '5s';
alter table public.projects add column if not exists notion_hours numeric;

do $$
declare v int;
begin
  update public.projects p set notion_hours = h.hrs
  from (values
    ('36f5ee6fa0a280afb094e81b2563fc0f', 30),
    ('3765ee6fa0a280648707d8c59b4b5452', 23),
    ('3275ee6fa0a28074aaf7d59a307d0dee', 9),
    ('36f5ee6fa0a280d2b737d8300f47e1e0', 6),
    ('3525ee6fa0a2808d99cac3da403e696f', 3),
    ('36f5ee6fa0a2805bb8caf946f435d060', 2.5),
    ('3485ee6fa0a28046b8cee8049eeb3f3d', 4.5),
    ('2955ee6fa0a280a9b1b6cc192cbc6d18', 3.75)
  ) h(page, hrs)
  where p.created_in = 'Notion' and p.notion_url like '%' || h.page;
  get diagnostics v = row_count;
  if v <> 8 then raise exception 'Expected 8 projects, matched %', v; end if;
end $$;
commit;

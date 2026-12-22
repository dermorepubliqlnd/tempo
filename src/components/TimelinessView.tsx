// 2026-11-20 (Sandra): Productivity > Timeliness. One row per team member:
// tasks completed in the period, split Early / On time / Late, On-time %,
// extension requests, average working days late, first-pass rate and open
// overdue tasks. Code only (no SQL): reads fields that already exist.
//
// Rules (see CLAUDE.md "Task completion and validation" + the mockup in
// briefs/Timeliness_View_Mockup.html):
// - Counted: leaf tasks (no sub-tasks), not archived, status Done, in a
//   started project (Draft work isn't committed), completion date in range.
// - Completion date = validated, else actual, else submitted (same order as
//   the Timing column, lib/taskTiming.ts actualCompletionDateOf).
// - "Current due date" baseline: the database's completion_timing when set
//   (phase228, from 27 Oct 2026: includes the grace-window answer); older
//   tasks fall back to completion date vs current_due_date (Timing column).
// - "Original due date" baseline: completion date vs committed_due_date
//   (due date in force at Start Project, phase175), else original_due_date.
//   Knock-on shifts from an earlier late task count here too.
// - Logged late (created after its due date) is shown but left out of the %.
// - Extensions = task extension requests the person raised in the period.
//   "Shifted" dates (moved by an earlier task) are not extensions.
// - Re-baselined tasks (phase240, Sandra Dec 2026): judged against the new
//   baseline from approval, so "Current" uses the V2 date. A task that was
//   already overdue when it was re-planned keeps a "Late before re-baseline"
//   mark, and "Original" still measures against the V1 commitment.
// - Work finished in Notion before Tempo started is left out.
// - Visibility: Full Access sees everyone; others see themselves and the
//   people below them in the reporting line (lib/teamBelow.ts).
import { Fragment, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Download, Info } from "lucide-react";
import { supabase } from "../lib/supabaseClient";
import { fetchAllRows } from "../lib/fetchAllRows";
import { useSession } from "../lib/useSession";
import { selfAndTeamBelow } from "../lib/teamBelow";
import { isStartedProject, isOverdueTask, type MetricProject } from "../lib/metrics";
import { actualCompletionDateOf } from "../lib/taskTiming";
import { buildHolidaySet, workingDayDelta, toISO } from "../lib/workingDays";
import { formatDate } from "../lib/formatDate";
import { toCsv } from "../lib/csv";
import DateInput from "./DateInput";
import MultiSelectFilter from "./MultiSelectFilter";

const ON_TIME_TARGET = 90; // Sandra, 2026-12-22
const WATCH_FROM = 75; // amber from here up to the target, red below
const MIN_TASKS_FOR_RATE = 5;
const COMPLETION_RULES_START = "2026-10-27";
// First tasks were loaded into Tempo on this day. Earlier completions on projects
// that came from Notion are migrated history, so they are never scored.
const TEMPO_START = "2026-09-03";
const taskId = (n: number | string | null | undefined) => (n ? `T-${String(n).padStart(4, "0")}` : "");
const TEST_PROJECT_RE = /\b(uat|test)\b/i;

type Person = { id: string; name: string; is_active: boolean; job_title: string | null; reports_to: string | null };
type Project = MetricProject & { name: string; project_number?: number | null; created_in?: string | null };
type Task = {
  id: string;
  project_id: string;
  parent_task_id: string | null;
  name: string;
  task_number: number | null;
  assignee_id: string | null;
  status: string | null;
  current_due_date: string;
  original_due_date: string | null;
  committed_due_date: string | null;
  submitted_on: string | null;
  actual_completion_date: string | null;
  validated_completion_date: string | null;
  completion_timing: string | null;
  late_log_kind: string | null;
  revision_count: number | null;
  work_type_id: string | null;
};
type ExtReq = { id: string; task_id: string | null; requested_by: string | null; status: string | null; created_at: string };
type Rebaseline = { task_id: string; prev_due: string | null; new_due: string | null; was_overdue: boolean; applied_at: string };
type WorkType = { id: string; name: string };

type Bucket = "early" | "on_time" | "late" | "logged_late";
type Baseline = "current" | "original";

type Done = {
  task: Task;
  project: Project | undefined;
  doneOn: string;
  dueUsed: string;
  bucket: Bucket;
  daysLate: number;
  extCount: number;
  rebaselined: boolean;
  lateBefore: Rebaseline | null;
};

const BUCKET_LABEL: Record<Bucket, string> = { early: "Early", on_time: "On time", late: "Late", logged_late: "Logged late" };
const BUCKET_TONE: Record<Bucket, string> = { early: "success", on_time: "success", late: "danger", logged_late: "neutral" };
const BAR = { early: "#1e8a5f", on_time: "#8cc63f", late: "#c1443c", logged_late: "#c3c9d2" };

function d10(s: string | null | undefined) {
  return s ? s.slice(0, 10) : "";
}
function rateTone(r: number) {
  return r >= ON_TIME_TARGET ? "success" : r >= WATCH_FROM ? "warning" : "danger";
}
function downloadCsv(csv: string, filename: string) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function TimelinessView() {
  const { person: me } = useSession();
  const [loading, setLoading] = useState(true);
  const [people, setPeople] = useState<Person[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [exts, setExts] = useState<ExtReq[]>([]);
  const [rebases, setRebases] = useState<Rebaseline[]>([]);
  const [workTypes, setWorkTypes] = useState<WorkType[]>([]);
  const [holidays, setHolidays] = useState<string[]>([]);

  const [from, setFrom] = useState(COMPLETION_RULES_START);
  const [to, setTo] = useState(() => toISO(new Date()));
  const [baseline, setBaseline] = useState<Baseline>("current");
  const [roleFilter, setRoleFilter] = useState<string | null>(null);
  const [projectFilter, setProjectFilter] = useState<string[]>([]);
  const [workTypeFilter, setWorkTypeFilter] = useState<string[]>([]);
  const [hideTest, setHideTest] = useState(true);
  const [showInactive, setShowInactive] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      setLoading(true);
      const [{ data: pp }, { data: pr }, { data: tk }, { data: ex }, { data: wt }, { data: hol }, { data: rb }] = await Promise.all([
        supabase.from("people").select("id,name,is_active,job_title,reports_to").order("name"),
        supabase
          .from("projects")
          .select("id,name,project_number,status,wbs_status,start_date,end_date,completed_at,actual_close_date,is_operational,paused_at,resumed_at,schedule_review_required,is_archived,created_in")
          .eq("is_archived", false),
        fetchAllRows<Task>((f, t) =>
          supabase
            .from("tasks")
            .select(
              "id,project_id,parent_task_id,name,task_number,assignee_id,status,current_due_date,original_due_date,committed_due_date,submitted_on,actual_completion_date,validated_completion_date,completion_timing,late_log_kind,revision_count,work_type_id"
            )
            .eq("is_archived", false)
            .order("id")
            .range(f, t)
        ),
        fetchAllRows<ExtReq>((f, t) =>
          supabase.from("extension_requests").select("id,task_id,requested_by,status,created_at").not("task_id", "is", null).order("id").range(f, t)
        ),
        supabase.from("work_types").select("id,name").order("sort_order"),
        supabase.from("holidays").select("date"),
        fetchAllRows<Rebaseline>((f, t) =>
          supabase.from("project_rebaseline_task_changes").select("task_id,prev_due,new_due,was_overdue,applied_at").order("applied_at").order("id").range(f, t)
        ),
      ]);
      setPeople((pp as Person[]) ?? []);
      setProjects((pr as Project[]) ?? []);
      setTasks((tk as Task[]) ?? []);
      setExts((ex as ExtReq[]) ?? []);
      setRebases((rb as Rebaseline[]) ?? []);
      setWorkTypes((wt as WorkType[]) ?? []);
      setHolidays(((hol as { date: string }[]) ?? []).map((h) => h.date));
      setLoading(false);
    })();
  }, []);

  const holidaySet = useMemo(() => buildHolidaySet(holidays), [holidays]);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const parentIds = useMemo(() => new Set(tasks.map((t) => t.parent_task_id).filter((x): x is string => !!x)), [tasks]);
  const today = toISO(new Date());

  // Who the viewer may see.
  const allowedIds = useMemo(() => {
    if (!me) return new Set<string>();
    if (me.access_level === "full") return new Set(people.map((p) => p.id));
    return new Set(selfAndTeamBelow(me.id, people));
  }, [me, people]);

  const roleOptions = useMemo(
    () => Array.from(new Set(people.filter((p) => allowedIds.has(p.id)).map((p) => p.job_title).filter((r): r is string => !!r))).sort(),
    [people, allowedIds]
  );

  const taskInScope = (t: Task) => {
    const p = projectById.get(t.project_id);
    if (!p || !isStartedProject(p)) return false;
    if (parentIds.has(t.id)) return false;
    if (hideTest && TEST_PROJECT_RE.test(p.name)) return false;
    if (projectFilter.length && !projectFilter.includes(t.project_id)) return false;
    if (workTypeFilter.length && !(t.work_type_id && workTypeFilter.includes(t.work_type_id))) return false;
    return true;
  };

  const extByTask = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of exts) if (e.task_id) m.set(e.task_id, (m.get(e.task_id) ?? 0) + 1);
    return m;
  }, [exts]);

  const rebaseByTask = useMemo(() => {
    const m = new Map<string, Rebaseline[]>();
    for (const b of rebases) m.set(b.task_id, [...(m.get(b.task_id) ?? []), b]);
    return m;
  }, [rebases]);

  function classify(t: Task): Done | null {
    const doneOn = d10(actualCompletionDateOf(t));
    if (!doneOn || doneOn < from || doneOn > to) return null;
    const project = projectById.get(t.project_id);
    if (project?.created_in === "Notion" && doneOn < TEMPO_START) return null;
    const rb = rebaseByTask.get(t.id) ?? [];
    const loggedLate = t.completion_timing === "logged_late" || t.late_log_kind === "logged_late";
    const dueUsed = baseline === "current" ? d10(t.current_due_date) : d10(t.committed_due_date ?? t.original_due_date ?? t.current_due_date);
    let bucket: Bucket;
    if (loggedLate) bucket = "logged_late";
    // The stamp is set at the moment of completion. When an extension that was
    // still waiting got approved afterwards, the task met its approved date, so
    // a "late" stamp gives way to the dates.
    else if (baseline === "current" && t.completion_timing && !(t.completion_timing === "late" && dueUsed && doneOn <= dueUsed)) {
      bucket = t.completion_timing === "early" ? "early" : t.completion_timing === "late" ? "late" : "on_time";
    } else if (!dueUsed) bucket = "on_time";
    else bucket = doneOn < dueUsed ? "early" : doneOn > dueUsed ? "late" : "on_time";
    const daysLate = bucket === "late" && dueUsed ? Math.max(0, workingDayDelta(dueUsed, doneOn, holidaySet)) : 0;
    return { task: t, project, doneOn, dueUsed, bucket, daysLate, extCount: extByTask.get(t.id) ?? 0, rebaselined: rb.length > 0, lateBefore: rb.find((x) => x.was_overdue) ?? null };
  }

  const rows = useMemo(() => {
    const visible = people
      .filter((p) => allowedIds.has(p.id))
      .filter((p) => showInactive || p.is_active)
      .filter((p) => !roleFilter || p.job_title === roleFilter);
    return visible
      .map((p) => {
        const mine = tasks.filter((t) => t.assignee_id === p.id && taskInScope(t));
        const done = mine
          .filter((t) => t.status === "Done")
          .map(classify)
          .filter((x): x is Done => !!x)
          .sort((a, b) => b.doneOn.localeCompare(a.doneOn));
        const c = { early: 0, on_time: 0, late: 0, logged_late: 0 } as Record<Bucket, number>;
        done.forEach((d) => c[d.bucket]++);
        const scored = c.early + c.on_time + c.late;
        const lateDays = done.filter((d) => d.bucket === "late").map((d) => d.daysLate);
        const scoredTasks = done.filter((d) => d.bucket !== "logged_late");
        const firstPass = scoredTasks.filter((d) => !d.task.revision_count).length;
        const myExts = exts.filter((e) => {
          if (e.requested_by !== p.id) return false;
          const day = d10(e.created_at);
          if (day < from || day > to) return false;
          const t = tasks.find((x) => x.id === e.task_id);
          return !!t && taskInScope(t);
        });
        const overdue = mine.filter((t) => isOverdueTask(t, projectById.get(t.project_id), today, false));
        return {
          person: p,
          done,
          c,
          scored,
          rate: scored ? Math.round(((c.early + c.on_time) / scored) * 100) : null,
          avgLate: lateDays.length ? lateDays.reduce((a, b) => a + b, 0) / lateDays.length : null,
          firstPass: scoredTasks.length ? Math.round((firstPass / scoredTasks.length) * 100) : null,
          extReq: myExts.length,
          extAppr: myExts.filter((e) => e.status === "Approved").length,
          overdue,
          lateBefore: done.filter((d) => d.lateBefore).length,
        };
      })
      .filter((r) => r.done.length > 0 || r.overdue.length > 0 || r.extReq > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [people, allowedIds, showInactive, roleFilter, tasks, exts, from, to, baseline, projectFilter, workTypeFilter, hideTest, projectById, parentIds, holidaySet, extByTask, rebaseByTask, today]);

  const totals = useMemo(() => {
    const t = { done: 0, scored: 0, ok: 0, ext: 0, extAppr: 0, overdue: 0 };
    rows.forEach((r) => {
      t.done += r.done.length;
      t.scored += r.scored;
      t.ok += r.c.early + r.c.on_time;
      t.ext += r.extReq;
      t.extAppr += r.extAppr;
      t.overdue += r.overdue.length;
    });
    return t;
  }, [rows]);
  const teamRate = totals.scored ? Math.round((totals.ok / totals.scored) * 100) : null;

  function exportCsv() {
    const out: (string | number)[][] = [];
    rows.forEach((r) =>
      r.done.forEach((d) =>
        out.push([
          r.person.name,
          r.person.job_title ?? "",
          taskId(d.task.task_number),
          d.task.name,
          d.project?.name ?? "",
          d.dueUsed,
          d.doneOn,
          BUCKET_LABEL[d.bucket],
          d.daysLate || "",
          d.extCount,
          d.task.revision_count ?? 0,
          d.rebaselined ? "Yes" : "",
          d.lateBefore ? d10(d.lateBefore.prev_due) : "",
        ])
      )
    );
    const csv = toCsv(
      ["Team Member", "Role", "Task ID", "Task", "Project", baseline === "current" ? "Due (current)" : "Due (original)", "Completed", "Timing", "Working days late", "Extension requests", "Times returned", "Re-baselined", "Overdue before re-baseline (old due)"],
      out
    );
    downloadCsv(csv, `timeliness_${baseline}_${from}_to_${to}.csv`);
  }

  if (loading) return <p style={{ padding: 20, color: "var(--muted)" }}>Loading…</p>;

  const card: React.CSSProperties = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: "14px 16px" };
  const th: React.CSSProperties = { fontSize: 11.5, fontWeight: 600, color: "var(--muted)", textAlign: "right", padding: "10px 8px", borderBottom: "1px solid var(--border)", verticalAlign: "bottom" };
  const td: React.CSSProperties = { padding: "10px 8px", borderBottom: "1px solid var(--border)", textAlign: "right", fontVariantNumeric: "tabular-nums", fontSize: 13 };
  const segBtn = (on: boolean): React.CSSProperties => ({
    padding: "6px 12px",
    fontSize: 12,
    fontWeight: 600,
    border: "none",
    background: on ? "var(--navy)" : "var(--surface)",
    color: on ? "#fff" : "var(--text-secondary)",
    cursor: "pointer",
  });
  const muted: React.CSSProperties = { fontSize: 12, color: "var(--muted)" };

  return (
    <div>
      {/* Filters */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10, flexWrap: "wrap" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--text-secondary)" }}>
          Completed from
          <DateInput value={from} onChange={(e) => e.target.value && e.target.value <= to && setFrom(e.target.value)} style={{ fontSize: 12, padding: "3px 6px" }} />
        </label>
        <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--text-secondary)" }}>
          To
          <DateInput value={to} onChange={(e) => e.target.value && e.target.value >= from && setTo(e.target.value)} style={{ fontSize: 12, padding: "3px 6px" }} />
        </label>
        {roleOptions.length > 1 && (
          <select value={roleFilter ?? "__all__"} onChange={(e) => setRoleFilter(e.target.value === "__all__" ? null : e.target.value)} style={{ fontSize: 12, padding: "4px 6px" }}>
            <option value="__all__">All roles</option>
            {roleOptions.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        )}
        <MultiSelectFilter
          options={projects.filter((p) => isStartedProject(p)).map((p) => ({ id: p.id, name: p.name })).sort((a, b) => a.name.localeCompare(b.name))}
          selected={projectFilter}
          onChange={setProjectFilter}
          noun="projects"
          singular="Project"
        />
        <MultiSelectFilter options={workTypes.map((w) => ({ id: w.id, name: w.name }))} selected={workTypeFilter} onChange={setWorkTypeFilter} noun="work types" singular="Work Type" />
        <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--text-secondary)" }} title="Leaves out projects with UAT or Test in the name">
          <input type="checkbox" checked={hideTest} onChange={(e) => setHideTest(e.target.checked)} /> Hide test projects
        </label>
        <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--text-secondary)" }}>
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show deactivated
        </label>
        <button
          onClick={exportCsv}
          style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600, padding: "6px 12px", border: "1px solid var(--border)", borderRadius: 7, background: "var(--surface)", cursor: "pointer" }}
        >
          <Download size={13} /> Export CSV
        </button>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
        <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>Measure on time against</span>
        <div style={{ display: "inline-flex", border: "1px solid var(--border)", borderRadius: 7, overflow: "hidden" }}>
          <button style={segBtn(baseline === "current")} onClick={() => setBaseline("current")}>
            Current due date
          </button>
          <button style={segBtn(baseline === "original")} onClick={() => setBaseline("original")}>
            Original due date
          </button>
        </div>
        <span style={muted}>
          {baseline === "current"
            ? "After approved extensions, shifts and re-baselines"
            : "Due date when the project started (Committed Due); ignores extensions, shifts and re-baselines"}
        </span>
      </div>
      {from < COMPLETION_RULES_START && (
        <div style={{ fontSize: 12, color: "var(--warning-text)", background: "var(--warning-bg)", borderRadius: 7, padding: "6px 10px", marginBottom: 6 }}>
          Tasks completed before Oct 27, 2026 had their completion date entered by hand, so their timing is less reliable.
        </div>
      )}

      {/* Summary cards */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12, margin: "12px 0 16px" }}>
        <div style={card}>
          <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>Tasks Completed</div>
          <div style={{ fontSize: 26, fontWeight: 600, marginTop: 4 }}>{totals.done}</div>
          <div style={muted}>by {rows.filter((r) => r.done.length).length} team members</div>
        </div>
        <div style={card} title={`(Early + On time) ÷ completed tasks, leaving out logged-late tasks. Target ${ON_TIME_TARGET}%.`}>
          <div style={{ fontSize: 12, color: "var(--text-secondary)", display: "flex", alignItems: "center", gap: 4 }}>
            On-Time Rate <Info size={12} color="var(--muted)" />
          </div>
          <div style={{ fontSize: 26, fontWeight: 600, marginTop: 4, color: teamRate === null ? "var(--muted)" : `var(--${rateTone(teamRate)}-text)` }}>{teamRate === null ? "—" : `${teamRate}%`}</div>
          <div style={muted}>
            {totals.ok} of {totals.scored} · target {ON_TIME_TARGET}%
          </div>
        </div>
        <div style={card} title="Task extension requests raised in the period. Dates moved by an earlier task (Shifted) are not counted.">
          <div style={{ fontSize: 12, color: "var(--text-secondary)", display: "flex", alignItems: "center", gap: 4 }}>
            Extensions <Info size={12} color="var(--muted)" />
          </div>
          <div style={{ fontSize: 26, fontWeight: 600, marginTop: 4 }}>{totals.ext}</div>
          <div style={muted}>
            {totals.extAppr} approved · {totals.ext - totals.extAppr} declined or pending
          </div>
        </div>
        <div style={card} title="Open tasks past their current due date today (paused projects left out). Not limited by the date range.">
          <div style={{ fontSize: 12, color: "var(--text-secondary)", display: "flex", alignItems: "center", gap: 4 }}>
            Open Overdue Now <Info size={12} color="var(--muted)" />
          </div>
          <div style={{ fontSize: 26, fontWeight: 600, marginTop: 4, color: totals.overdue ? "var(--danger-text)" : undefined }}>{totals.overdue}</div>
          <div style={muted}>across the team</div>
        </div>
      </div>

      {/* Per person */}
      <div style={{ ...card, padding: "4px 12px 10px", overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th style={{ ...th, textAlign: "left" }}>Team Member</th>
              <th style={th}>Done</th>
              <th style={{ ...th, textAlign: "left" }}>Early · On Time · Late</th>
              <th style={th} title="(Early + On time) ÷ completed, leaving out logged-late tasks">On-Time %</th>
              <th style={th}>Extensions (Approved)</th>
              <th style={th} title="Average working days late, late tasks only">Avg Days Late</th>
              <th style={th} title="Completed tasks never sent back For Revision">First-Pass</th>
              <th style={th}>Overdue Now</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} style={{ ...td, textAlign: "left", color: "var(--muted)" }}>
                  No completed tasks in this period.
                </td>
              </tr>
            )}
            {rows.map((r) => {
              const isOpen = open === r.person.id;
              const n = r.done.length || 1;
              const w = (x: number) => `${(x / n) * 100}%`;
              return (
                <Fragment key={r.person.id}>
                  <tr onClick={() => setOpen(isOpen ? null : r.person.id)} style={{ cursor: "pointer" }} className="tl-row">
                    <td style={{ ...td, textAlign: "left" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        {isOpen ? <ChevronDown size={14} color="var(--muted)" /> : <ChevronRight size={14} color="var(--muted)" />}
                        <div>
                          <div style={{ fontWeight: 600 }}>
                            {r.person.name}
                            {!r.person.is_active && <span style={muted}> (inactive)</span>}
                          </div>
                          <div style={muted}>{r.person.job_title ?? "Team member"}</div>
                        </div>
                      </div>
                    </td>
                    <td style={td}>{r.done.length}</td>
                    <td style={{ ...td, textAlign: "left", minWidth: 160 }}>
                      {r.done.length > 0 ? (
                        <>
                          <div style={{ display: "flex", height: 9, borderRadius: 3, overflow: "hidden", background: "var(--hover-bg)" }}>
                            <div style={{ width: w(r.c.early), background: BAR.early }} />
                            <div style={{ width: w(r.c.on_time), background: BAR.on_time }} />
                            <div style={{ width: w(r.c.late), background: BAR.late }} />
                            <div style={{ width: w(r.c.logged_late), background: BAR.logged_late }} />
                          </div>
                          <div style={{ ...muted, marginTop: 3 }}>
                            {r.c.early} · {r.c.on_time} · {r.c.late}
                            {r.c.logged_late ? ` · ${r.c.logged_late} logged late` : ""}
                            {r.lateBefore ? (
                              <span title="These tasks were already overdue when their project was re-baselined. They are scored against the new date."> · {r.lateBefore} late before re-baseline</span>
                            ) : null}
                          </div>
                        </>
                      ) : (
                        <span style={muted}>—</span>
                      )}
                    </td>
                    <td style={td}>
                      {r.rate === null ? (
                        <span style={muted}>—</span>
                      ) : (
                        <span
                          className={`status-pill ${r.scored < MIN_TASKS_FOR_RATE ? "neutral" : rateTone(r.rate)}`}
                          title={r.scored < MIN_TASKS_FOR_RATE ? `Only ${r.scored} task${r.scored === 1 ? "" : "s"}: too few to judge` : undefined}
                        >
                          {r.rate}%
                        </span>
                      )}
                    </td>
                    <td style={td}>
                      {r.extReq} <span style={muted}>({r.extAppr})</span>
                    </td>
                    <td style={td}>{r.avgLate === null ? "—" : r.avgLate.toFixed(1)}</td>
                    <td style={td}>{r.firstPass === null ? "—" : `${r.firstPass}%`}</td>
                    <td style={td}>{r.overdue.length ? <span className="status-pill danger">{r.overdue.length}</span> : <span style={muted}>0</span>}</td>
                  </tr>
                  {isOpen && (
                    <tr>
                      <td colSpan={8} style={{ padding: "10px 16px", background: "var(--bg)", borderBottom: "1px solid var(--border)" }}>
                        {r.done.length === 0 ? (
                          <span style={muted}>No completed tasks in this period.</span>
                        ) : (
                          <table style={{ width: "100%", borderCollapse: "collapse" }}>
                            <thead>
                              <tr>
                                <th style={{ ...th, textAlign: "left" }}>Task</th>
                                <th style={{ ...th, textAlign: "left" }}>Project</th>
                                <th style={th}>{baseline === "current" ? "Due" : "Original Due"}</th>
                                <th style={th}>Completed</th>
                                <th style={th}>Timing</th>
                                <th style={th}>Days Late</th>
                                <th style={th}>Ext.</th>
                                <th style={th}>Returned</th>
                              </tr>
                            </thead>
                            <tbody>
                              {r.done.map((d) => (
                                <tr key={d.task.id}>
                                  <td style={{ ...td, textAlign: "left" }}>
                                    <span style={muted}>{taskId(d.task.task_number)}</span> {d.task.name}
                                    {d.rebaselined && (
                                      <span
                                        className={`status-pill ${d.lateBefore ? "warning" : "neutral"}`}
                                        style={{ marginLeft: 6, fontSize: 10 }}
                                        title={d.lateBefore ? `Was due ${formatDate(d10(d.lateBefore.prev_due))} and already overdue when the project was re-baselined.` : "Its project was re-baselined while this task was open."}
                                      >
                                        {d.lateBefore ? "Late before re-baseline" : "Re-baselined"}
                                      </span>
                                    )}
                                  </td>
                                  <td style={{ ...td, textAlign: "left" }}>{d.project?.name ?? "—"}</td>
                                  <td style={td}>{d.dueUsed ? formatDate(d.dueUsed) : "—"}</td>
                                  <td style={td}>{formatDate(d.doneOn)}</td>
                                  <td style={td}>
                                    <span className={`status-pill ${BUCKET_TONE[d.bucket]}`}>{BUCKET_LABEL[d.bucket]}</span>
                                  </td>
                                  <td style={td}>{d.daysLate || "—"}</td>
                                  <td style={td}>{d.extCount || "—"}</td>
                                  <td style={td}>{d.task.revision_count || "—"}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                        {r.overdue.length > 0 && (
                          <div style={{ marginTop: 8, fontSize: 12, color: "var(--danger-text)" }}>
                            Overdue now: {r.overdue.map((t) => `${taskId(t.task_number)} ${t.name} (due ${formatDate(d10(t.current_due_date))})`).join(" · ")}
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", padding: "10px 8px 0", ...muted }}>
          {(["early", "on_time", "late", "logged_late"] as Bucket[]).map((b) => (
            <span key={b}>
              <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 2, background: BAR[b], marginRight: 4, verticalAlign: -1 }} />
              {b === "logged_late" ? "Logged late (not counted)" : BUCKET_LABEL[b]}
            </span>
          ))}
          <span>Target {ON_TIME_TARGET}% · Amber = {WATCH_FROM} to {ON_TIME_TARGET - 1}% · Grey = fewer than {MIN_TASKS_FOR_RATE} tasks · Click a row to see the tasks</span>
        </div>
      </div>
      <style>{`.tl-row:hover td{background:var(--hover-bg)}`}</style>
    </div>
  );
}

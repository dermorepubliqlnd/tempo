// 2026-12-22 (Sandra): Reports > Team Workload. What each person carries in a
// month or quarter, against their available hours, and what is driving it.
// Code only: every number comes from existing tables and shared rules.
//
// - Planned hours: the same allocation engine as Utilization (committed work
//   only, i.e. started projects), incl. the 0.25h/day project-management
//   allowance for owners. Available hours: capacity less time off and holidays.
// - Months start at the time-tracking start date (app_settings): earlier months
//   have no complete plan or hours in Tempo.
// - Owned: held the project on any day it was live in the period. A handover
//   counts for both owners. A one-day "owner" from project set-up is ignored.
// - Supported: not the owner, but planned, logged or finished work on it.
// - Handled to date: finished + cancelled projects owned by the end of the
//   period, incl. Notion history. Cancelled only counts if work had started
//   (it had tasks), and is never counted as completed.
// - On time: lib/timeliness.ts, current due date, same as Productivity > Timeliness.
// - Logged share: hours logged ÷ available hours, up to yesterday while the
//   period is open. "Has room" needs BOTH plan and logged share below 60%; a
//   low plan with a normal logged share means work that isn't planned in Tempo
//   (sessions, meetings, admin), not free time.
// - Added after start / revisions are recorded from Oct 8 / Oct 13, 2026.
import { supabase } from "./supabaseClient";
import { fetchAllRows } from "./fetchAllRows";
import {
  createAllocationEngine, dailyCapacityHours, isProjectPausedOn, projectStopDate,
  type AssigneeHistoryRow, type OwnerHistoryRow, type UtilTaskRow, type UtilProjectRow,
} from "./dailyAllocation";
import { completionDateOf, isStartedProject, type MetricProject } from "./metrics";
import { displayPct } from "./utilizationBands";
import { classifyCompletion, MIN_TASKS_FOR_RATE, TEST_PROJECT_RE, type TimelinessTask } from "./timeliness";
import { addDays, buildHolidaySet, isWorkingDay, parseLocalDate, toISO } from "./workingDays";
import { projectCode } from "./notionHistory";

export interface WPerson { id: string; name: string; daily_capacity_hours: number; is_active: boolean; job_title: string | null; tracks_time: boolean | null }
export type WProject = MetricProject & UtilProjectRow & {
  name: string; project_number: number | null; priority: string | null; is_operational: boolean | null;
  created_in: string | null; history_only: boolean | null; supported_by: string[] | null; notion_task_count: number | null; is_unsaved: boolean | null;
};
export type WTask = UtilTaskRow & TimelinessTask & {
  name: string; task_number: number | null; created_at: string; committed_due_source: string | null;
};
type OwnerRow = OwnerHistoryRow & { source: string | null };
export interface WorkloadData {
  people: WPerson[]; projects: WProject[]; tasks: WTask[];
  holidays: string[]; availability: { person_id: string; date: string; status: "off" | "half_day" }[];
  ownerHistory: OwnerRow[]; assigneeHistory: AssigneeHistoryRow[];
  deletedHours: { person_id: string; date: string; hours: number }[];
  entries: { person_id: string; task_id: string | null; started_at: string; duration_minutes: number | null }[];
  extensions: { task_id: string | null; requested_by: string | null; status: string | null; created_at: string }[];
  returns: { task_id: string; created_at: string }[];
  start: string;
}

export async function loadWorkload(): Promise<WorkloadData> {
  const must = <T,>(r: { data: unknown; error: { message: string } | null }): T => {
    if (r.error) throw new Error(r.error.message);
    return r.data as T;
  };
  const settings = must<{ historical_locking_enabled?: boolean; time_tracking_start_date?: string | null }>(
    await supabase.from("app_settings").select("historical_locking_enabled,time_tracking_start_date").eq("id", true).single()
  );
  const start = (settings.time_tracking_start_date ?? "2026-09-01").slice(0, 10);
  const all = async <T,>(q: Parameters<typeof fetchAllRows<T>>[0]) => {
    const r = (await fetchAllRows<T>(q)) as { data: T[] | null; error?: { message: string } | null };
    if (r.error) throw new Error(r.error.message);
    return r.data ?? [];
  };
  const [pe, pr, tk, hol, av, oh, ah, del, te, ex, rv] = await Promise.all([
    supabase.from("people").select("id,name,daily_capacity_hours,is_active,job_title,tracks_time").order("name"),
    supabase.from("projects").select("*").eq("is_archived", false),
    all<WTask>((f, t) => supabase.from("tasks").select("*").eq("is_archived", false).order("id").range(f, t)),
    supabase.from("holidays").select("date"),
    supabase.from("person_availability").select("person_id,date,status"),
    supabase.from("project_owner_history").select("project_id,person_id,effective_from,effective_to,source"),
    all<AssigneeHistoryRow>((f, t) => supabase.from("task_assignee_history").select("task_id,person_id,effective_from,effective_to").order("id").range(f, t)),
    supabase.from("deleted_person_day_hours").select("person_id,date,hours"),
    all<WorkloadData["entries"][number]>((f, t) =>
      supabase.from("time_entries").select("person_id,task_id,started_at,duration_minutes").in("status", ["confirmed", "approved"]).eq("is_archived", false)
        .gte("started_at", parseLocalDate(start).toISOString()).order("id").range(f, t)),
    all<WorkloadData["extensions"][number]>((f, t) => supabase.from("extension_requests").select("task_id,requested_by,status,created_at").not("task_id", "is", null).order("id").range(f, t)),
    all<WorkloadData["returns"][number]>((f, t) => supabase.from("task_review_events").select("task_id,created_at").eq("action", "returned").order("id").range(f, t)),
  ]);
  const hist = settings.historical_locking_enabled ?? false;
  const projects = must<WProject[]>(pr).filter((p) => !p.is_unsaved);
  const ids = new Set(projects.map((p) => p.id));
  return {
    people: must<WPerson[]>(pe), projects, tasks: tk.filter((t) => ids.has(t.project_id)),
    holidays: must<{ date: string }[]>(hol).map((h) => h.date.slice(0, 10)),
    availability: must<WorkloadData["availability"]>(av).map((a) => ({ ...a, date: a.date.slice(0, 10) })),
    ownerHistory: hist ? must<OwnerRow[]>(oh) : [], assigneeHistory: hist ? ah : [],
    deletedHours: must<WorkloadData["deletedHours"]>(del), entries: te, extensions: ex, returns: rv, start,
  };
}

// ------------------------------------------------------------------ periods
export interface Period { key: string; label: string; short: string; months: string[]; from: string; to: string; open: boolean; partial: boolean }
const monthEnd = (m: string) => toISO(new Date(+m.slice(0, 4), +m.slice(5, 7), 0));
export const monthShort = (m: string) => parseLocalDate(`${m}-01`).toLocaleDateString("en-US", { month: "short" });
const monthLong = (m: string) => parseLocalDate(`${m}-01`).toLocaleDateString("en-US", { month: "long", year: "numeric" });
export const localDay = (ts: string) => toISO(new Date(ts));

export function periodsFor(start: string, today: string): { months: Period[]; quarters: Period[] } {
  const months: Period[] = [];
  for (let d = parseLocalDate(`${start.slice(0, 7)}-01`); toISO(d) <= today; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    const m = toISO(d).slice(0, 7);
    months.push({ key: m, label: monthLong(m), short: monthShort(m), months: [m], from: `${m}-01`, to: monthEnd(m), open: monthEnd(m) >= today, partial: false });
  }
  const quarters: Period[] = [];
  for (const m of months) {
    const y = m.key.slice(0, 4), q = Math.floor((+m.key.slice(5, 7) - 1) / 3), key = `${y}-Q${q + 1}`;
    if (quarters.some((x) => x.key === key)) continue;
    // The whole quarter, incl. months still ahead; never months before Tempo.
    const ms = [1, 2, 3].map((i) => `${y}-${String(q * 3 + i).padStart(2, "0")}`).filter((x) => x >= start.slice(0, 7));
    const to = monthEnd(ms[ms.length - 1]);
    quarters.push({ key, label: `Q${q + 1} ${y}`, short: `Q${q + 1}`, months: ms, from: `${ms[0]}-01`, to, open: to >= today, partial: ms.length < 3 });
  }
  return { months, quarters };
}

// ------------------------------------------------------------------ model
export type ProjectRole = "Owner" | "Supporting" | "Set-up only" | "Removed work";
export interface ProjectLine { id: string; name: string; code: string; ongoing: boolean; role: ProjectRole; priority: string; planned: number; logged: number; notes: string[] }
export interface WorkloadRow {
  person: WPerson; role: string;
  owned: number; supported: number; takenOver: number;
  cap: number; planned: number; util: number; over: number;
  trend: { month: string; util: number; cap: number }[];
  logged: number; loggedProjects: number; loggedOngoing: number; loggedOther: number;
  /** % of available hours logged so far; null before any working day has passed. */
  loggedPct: number | null;
  busyUnplanned: boolean;
  done: number; scored: number; onTime: number; rate: number | null;
  addedHours: number; addedTasks: number; revisions: number; extensions: number;
  handled: number; completed: number; cancelled: number; fromNotion: number; handledSupported: number;
  lines: ProjectLine[]; drivers: string[];
}
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
export const h0 = (n: number) => Math.round(n).toLocaleString("en-US");
const r1 = (n: number) => Math.round(n * 10) / 10;

export function createWorkload(d: WorkloadData, today: string) {
  const holidays = buildHolidaySet(d.holidays);
  const started = d.projects.filter((p) => isStartedProject(p) && !p.history_only);
  const startedIds = new Set(started.map((p) => p.id));
  const projectById = new Map(d.projects.map((p) => [p.id, p]));
  const taskById = new Map(d.tasks.map((t) => [t.id, t]));
  const engine = createAllocationEngine({
    tasks: d.tasks.filter((t) => startedIds.has(t.project_id)), projects: started, holidays, availability: d.availability,
    assigneeHistory: d.assigneeHistory, ownerHistory: d.ownerHistory, todayStr: today, deletedHours: d.deletedHours,
  });
  const status = new Map(d.availability.map((a) => [`${a.person_id}|${a.date}`, a.status]));
  const capOn = (p: WPerson, day: string) => {
    if (!isWorkingDay(parseLocalDate(day), holidays)) return 0;
    const s = status.get(`${p.id}|${day}`);
    return s === "off" ? 0 : dailyCapacityHours(p, s === "half_day");
  };
  const group = <T,>(rows: T[], key: (r: T) => string) => {
    const m = new Map<string, T[]>();
    for (const r of rows) { const k = key(r); const a = m.get(k); if (a) a.push(r); else m.set(k, [r]); }
    return m;
  };
  const ownersOf = group(d.ownerHistory, (h) => h.project_id);
  const assigneesOf = group(d.assigneeHistory, (h) => h.task_id);
  const entriesOf = group(d.entries, (e) => e.person_id);

  // Owner spells per project. Without history rows, the current owner held it throughout.
  const spells = (p: WProject) => {
    const h = ownersOf.get(p.id);
    return h?.length
      ? h.map((x) => ({ person: x.person_id, from: x.effective_from.slice(0, 10), to: x.effective_to?.slice(0, 10) ?? null, source: x.source }))
      : p.owner_id ? [{ person: p.owner_id, from: "0000", to: null as string | null, source: null as string | null }] : [];
  };
  const isSetup = (s: { from: string; to: string | null }) => s.to !== null && s.to <= s.from;

  // Planned hours per person > month > project, from the shared engine. Only the
  // person's own tasks/projects are visited, which keeps a quarter instant.
  const plannedCache = new Map<string, Map<string, Map<string, number>>>();
  function plannedFor(p: WPerson) {
    const hit = plannedCache.get(p.id);
    if (hit) return hit;
    const out = new Map<string, Map<string, number>>();
    const add = (day: string, project: string, h: number) => {
      if (h <= 0 || capOn(p, day) <= 0) return;
      const m = day.slice(0, 7);
      const mm = out.get(m) ?? new Map<string, number>();
      mm.set(project, (mm.get(project) ?? 0) + h);
      out.set(m, mm);
    };
    for (const t of engine.leafTasks) {
      if (t.assignee_id !== p.id && !assigneesOf.get(t.id)?.some((h) => h.person_id === p.id)) continue;
      if (!(t.estimated_hours && t.estimated_hours > 0)) continue;
      for (const day of engine.taskDays(p.id, t)) if (day >= d.start) add(day, t.project_id, engine.taskHoursOnDate(p.id, t, day));
    }
    for (const pr of started) {
      if (!spells(pr).some((s) => s.person === p.id)) continue;
      for (const day of engine.pmDays(p.id, pr)) if (day >= d.start) add(day, pr.id, engine.pmHoursOnDate(p.id, pr, day));
    }
    for (const x of d.deletedHours) if (x.person_id === p.id && x.date.slice(0, 10) >= d.start) add(x.date.slice(0, 10), "removed", Number(x.hours));
    plannedCache.set(p.id, out);
    return out;
  }
  const capCache = new Map<string, number>();
  function capFor(p: WPerson, m: string) {
    const k = `${p.id}|${m}`;
    let v = capCache.get(k);
    if (v === undefined) {
      v = 0;
      const end = monthEnd(m);
      for (let x = parseLocalDate(`${m}-01`); toISO(x) <= end; x = addDays(x, 1)) v += capOn(p, toISO(x));
      capCache.set(k, v);
    }
    return v;
  }
  const monthPlanned = (p: WPerson, m: string) => { let s = 0; plannedFor(p).get(m)?.forEach((v) => (s += v)); return s; };
  const utilOf = (planned: number, cap: number) => (cap > 0 ? displayPct((planned / cap) * 100) : 0);

  /** Days the project was live inside the period, or null. */
  function liveWindow(p: WProject, from: string, to: string): [string, string] | null {
    const s = p.start_date?.slice(0, 10);
    if (!s || s > to) return null;
    const stop = projectStopDate(p) ?? (p.wbs_status === "closed" || p.status === "Completed" || p.status === "Cancelled" ? completionDateOf(p) : "");
    const a = s > from ? s : from, b = stop && stop < to ? stop : to;
    if (a > b) return null;
    if (isProjectPausedOn(p, a) && isProjectPausedOn(p, b)) return null;
    return [a, b];
  }

  function rowFor(person: WPerson, period: Period, allMonths: string[]): WorkloadRow {
    const { from, to } = period;
    const inP = (day: string) => day >= from && day <= to;
    const byProject = new Map<string, number>();
    const pl = plannedFor(person);
    for (const m of period.months) pl.get(m)?.forEach((v, k) => byProject.set(k, (byProject.get(k) ?? 0) + v));
    let planned = 0; byProject.forEach((v) => (planned += v));
    const cap = period.months.reduce((s, m) => s + capFor(person, m), 0);

    // Logged
    const loggedBy = new Map<string, number>();
    const yesterday = toISO(addDays(parseLocalDate(today), -1));
    const upTo = to < today ? to : yesterday;
    let loggedToDate = 0, capToDate = 0;
    for (let x = parseLocalDate(from); toISO(x) <= upTo; x = addDays(x, 1)) capToDate += capOn(person, toISO(x));
    let loggedOther = 0, loggedProjects = 0, loggedOngoing = 0;
    for (const e of entriesOf.get(person.id) ?? []) {
      if (!inP(localDay(e.started_at))) continue;
      const h = (e.duration_minutes ?? 0) / 60;
      if (localDay(e.started_at) <= upTo) loggedToDate += h;
      if (!e.task_id) { loggedOther += h; continue; }
      const pid = taskById.get(e.task_id)?.project_id;
      if (pid && projectById.get(pid)?.is_operational) loggedOngoing += h; else loggedProjects += h;
      const k = pid ?? "removed";
      loggedBy.set(k, (loggedBy.get(k) ?? 0) + h);
    }

    // On time (same scope as Timeliness: started projects, no parents, no test projects)
    const mine = engine.leafTasks.filter((t) => t.assignee_id === person.id) as WTask[];
    let done = 0, scored = 0, onTime = 0;
    const doneIn = new Set<string>();
    for (const t of mine) {
      if (t.status !== "Done") continue;
      const p = projectById.get(t.project_id)!;
      const c = classifyCompletion(t, p.created_in, "current", from, to, holidays);
      if (!c) continue;
      doneIn.add(p.id);
      if (TEST_PROJECT_RE.test(p.name)) continue;
      done++;
      if (c.bucket === "logged_late") continue;
      scored++;
      if (c.bucket !== "late") onTime++;
    }

    // Projects and roles
    const lines: ProjectLine[] = [];
    let owned = 0, supported = 0, takenOver = 0;
    for (const p of started) {
      const live = liveWindow(p, from, to);
      const sp = spells(p).slice().sort((a, b) => a.from.localeCompare(b.from));
      const own = live ? sp.filter((s) => s.person === person.id && s.from <= live[1] && (s.to === null || s.to >= live[0])) : [];
      const real = own.filter((s) => !isSetup(s));
      const ph = byProject.get(p.id) ?? 0, lh = loggedBy.get(p.id) ?? 0;
      let role: ProjectRole;
      if (real.length) role = "Owner";
      else if (own.length && !lh && !doneIn.has(p.id) && ph <= 0.5) role = "Set-up only";
      else if (ph > 0 || lh > 0 || doneIn.has(p.id)) role = "Supporting";
      else continue;
      const notes: string[] = [];
      if (role === "Owner") {
        owned++;
        const took = real.find((s) => inP(s.from) && s.source !== "correction" && sp.some((o) => o.person !== person.id && !isSetup(o) && o.from < s.from));
        if (took) { takenOver++; notes.push(`Taken over ${fmt(took.from)}`); }
        const gave = real.find((s) => s.to !== null && inP(s.to) && sp.some((o) => o.person !== person.id && o.from > s.from));
        if (gave) notes.push(`Handed over ${fmt(gave.to!)}`);
      } else if (role === "Supporting") supported++;
      else if (ph <= 0) continue;
      lines.push({ id: p.id, name: p.name, code: projectCode(p.project_number), ongoing: !!p.is_operational, role, priority: p.priority ?? "—", planned: ph, logged: lh, notes });
    }
    const rp = byProject.get("removed") ?? 0, rl = loggedBy.get("removed") ?? 0;
    // Anything the engine or time logs hold that no line above shows, so the drawer always adds up.
    const restP = planned - rp - lines.reduce((s, l) => s + l.planned, 0);
    const restL = loggedProjects + loggedOngoing - rl - lines.reduce((s, l) => s + l.logged, 0);
    if (rp + restP > 0.05 || rl + restL > 0.05) lines.push({ id: "removed", name: "Removed or archived work", code: "", ongoing: false, role: "Removed work", priority: "—", planned: rp + restP, logged: rl + restL, notes: [] });
    lines.sort((a, b) => b.planned - a.planned || b.logged - a.logged);

    // Why the load changed
    const added = mine.filter((t) => t.committed_due_source === "added" && t.status !== "Cancelled" && inP(localDay(t.created_at)) && !projectById.get(t.project_id)?.is_operational);
    const addedHours = added.reduce((s, t) => s + (t.estimated_hours ?? 0), 0);
    const revisions = d.returns.filter((r) => taskById.get(r.task_id)?.assignee_id === person.id && inP(localDay(r.created_at))).length;
    const extensions = d.extensions.filter((e) => e.requested_by === person.id && e.status === "Approved" && inP(e.created_at.slice(0, 10)) && !!e.task_id && startedIds.has(taskById.get(e.task_id)?.project_id ?? "") && !TEST_PROJECT_RE.test(projectById.get(taskById.get(e.task_id)!.project_id)?.name ?? "")).length;
    const drivers: string[] = [];
    if (takenOver) drivers.push(`${plural(takenOver, "project")} taken over`);
    if (Math.round(addedHours)) drivers.push(`${h0(addedHours)}h added after start`);
    if (revisions) drivers.push(plural(revisions, "revision"));
    if (extensions) drivers.push(plural(extensions, "extension"));

    const logged = loggedProjects + loggedOngoing + loggedOther;
    if (logged > 0 && loggedOther / logged >= 0.5) drivers.push(`${h0(loggedOther)}h non-project time`);
    const util = utilOf(planned, cap);
    const loggedPct = capToDate > 0 ? Math.round((loggedToDate / capToDate) * 100) : null;

    // Handled to date
    let handled = 0, completed = 0, cancelled = 0, fromNotion = 0, handledSupported = 0;
    for (const p of d.projects) {
      if (p.is_operational || TEST_PROJECT_RE.test(p.name)) continue;
      const canc = p.status === "Cancelled";
      if (!canc && p.wbs_status !== "closed" && p.status !== "Completed") continue;
      const end = (canc ? p.cancelled_at?.slice(0, 10) : null) ?? completionDateOf(p);
      if (end && end > to) continue;
      const hadWork = p.history_only ? (p.notion_task_count ?? 0) > 0 : !canc || (startedIds.has(p.id) && d.tasks.some((t) => t.project_id === p.id));
      if (!hadWork) continue;
      if (p.owner_id === person.id) {
        handled++;
        if (canc) cancelled++; else completed++;
        if (p.created_in === "Notion") fromNotion++;
      } else if (p.history_only ? p.supported_by?.includes(person.name) : d.tasks.some((t) => t.project_id === p.id && t.assignee_id === person.id)) handledSupported++;
    }

    const last = period.months.filter((m) => m <= today.slice(0, 7)).pop() ?? period.months[0];
    const i = allMonths.indexOf(last);
    const tm = period.months.length > 1 || period.key.includes("Q") ? period.months : allMonths.slice(Math.max(0, i - 2), i + 1);
    return {
      person, role: person.job_title ?? "Team member", owned, supported, takenOver, cap, planned, util, loggedPct, busyUnplanned: cap > 0 && util < 60 && loggedPct !== null && loggedPct >= 60, over: planned - cap,
      trend: tm.map((m) => ({ month: m, cap: capFor(person, m), util: utilOf(monthPlanned(person, m), capFor(person, m)) })),
      logged, loggedProjects, loggedOngoing, loggedOther,
      done, scored, onTime, rate: scored >= MIN_TASKS_FOR_RATE ? Math.round((onTime / scored) * 100) : null,
      addedHours: r1(addedHours), addedTasks: added.length, revisions, extensions,
      handled, completed, cancelled, fromNotion, handledSupported, lines, drivers,
    };
  }

  // Same people as Utilization: active and expected to log time.
  const people = d.people.filter((p) => p.is_active && p.tracks_time !== false);
  return { people, rowsFor: (period: Period, allMonths: string[]) => people.map((p) => rowFor(p, period, allMonths)) };
}
const fmt = (iso: string) => parseLocalDate(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

// ------------------------------------------------------------------ summary
export interface WorkloadSummary {
  takeaway: string; headline: string; projects: number; ongoing: number; planned: number; cap: number; util: number;
  over: WorkloadRow[]; room: WorkloadRow[]; spikes: WorkloadRow[]; busy: WorkloadRow[]; free: number; scored: number; onTime: number;
}
export const first = (r: WorkloadRow) => r.person.name.split(" ")[0];
export const names = (l: string[]) => (l.length <= 1 ? l.join("") : l.length === 2 ? l.join(" and ") : `${l.slice(0, -1).join(", ")}, and ${l[l.length - 1]}`);

export function summarize(rows: WorkloadRow[], period: Period): WorkloadSummary {
  const planned = rows.reduce((s, r) => s + r.planned, 0), cap = rows.reduce((s, r) => s + r.cap, 0);
  const util = cap ? displayPct((planned / cap) * 100) : 0;
  const by = (a: WorkloadRow, b: WorkloadRow) => b.util - a.util;
  const over = rows.filter((r) => r.util > 100).sort(by), busy = rows.filter((r) => r.busyUnplanned).sort((a, b) => (b.loggedPct ?? 0) - (a.loggedPct ?? 0)), room = rows.filter((r) => r.cap > 0 && r.util < 60 && !r.busyUnplanned).sort((a, b) => by(b, a));
  const spikes = period.months.length > 1 ? rows.filter((r) => r.util <= 100 && r.trend.some((t) => t.util > 100)) : [];
  const ids = new Map<string, boolean>();
  rows.forEach((r) => r.lines.forEach((l) => { if (l.role === "Owner" || l.role === "Supporting") ids.set(l.id, l.ongoing); }));
  const ongoing = [...ids.values()].filter(Boolean).length;
  const n = (l: WorkloadRow[]) => names(l.map(first));
  const spike = spikes.length ? ` ${n(spikes)} went over 100% in at least one month.` : "";
  const past = !period.open;
  const be = (l: WorkloadRow[]) => (past ? (l.length === 1 ? "was" : "were") : l.length === 1 ? "is" : "are");
  const have = (l: WorkloadRow[]) => (past ? "had" : l.length === 1 ? "has" : "have");
  const roomy = room.length ? ` ${n(room)} ${have(room)} ${past ? "room for more work" : "room to take on work"}.` : "";
  const low = busy.length ? ` ${busy.length > 3 ? `${busy.length} people` : n(busy)} ${have(busy)} little planned but logged ${busy.length === 1 ? `${busy[0].loggedPct}%` : `at least ${Math.min(...busy.map((r) => r.loggedPct ?? 0))}%`} of ${busy.length === 1 ? "the" : "their"} available hours, so much of their work ${past ? "wasn't" : "isn't"} planned in Tempo.` : "";
  const takeaway = !rows.length ? "No team members match these filters."
    : `${over.length ? `${n(over)} ${be(over)} over capacity in ${period.label}, while the team overall ${past ? "was" : "is"} at ${util}%.` : `Nobody ${past ? "was" : "is"} over capacity in ${period.label}. The team ${past ? "was" : "is"} at ${util}%.`}${roomy}${low}${spike}`;
  return {
    takeaway, headline: over.length ? `${over.length} of ${rows.length} team members ${be(over)} over capacity; team at ${util}%` : `Nobody ${past ? "was" : "is"} over planned capacity; team planned at ${util}%`,
    projects: ids.size - ongoing, ongoing, planned, cap, util, over, room, spikes, busy, free: rows.reduce((s, r) => s + Math.max(0, r.cap - r.planned), 0),
    scored: rows.reduce((s, r) => s + r.scored, 0), onTime: rows.reduce((s, r) => s + r.onTime, 0),
  };
}

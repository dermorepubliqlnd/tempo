// 2026-12-22 (Sandra): the on-time rules, shared by Productivity > Timeliness
// and Reports > Team Workload so both always show the same rate. The rules
// themselves are documented at the top of components/TimelinessView.tsx.
import { actualCompletionDateOf, type TaskTimingRow } from "./taskTiming";
import { workingDayDelta, type HolidaySet } from "./workingDays";

export const ON_TIME_TARGET = 90; // Sandra, 2026-12-22
export const WATCH_FROM = 75; // amber from here up to the target, red below
export const MIN_TASKS_FOR_RATE = 5;
export const COMPLETION_RULES_START = "2026-10-27";
// First tasks were loaded into Tempo on this day. Earlier completions on projects
// that came from Notion are migrated history, so they are never scored.
export const TEMPO_START = "2026-09-03";
export const TEST_PROJECT_RE = /\b(uat|test)\b/i;

export type Bucket = "early" | "on_time" | "late" | "logged_late";
export type Baseline = "current" | "original";

export interface TimelinessTask {
  current_due_date: string;
  original_due_date: string | null;
  committed_due_date: string | null;
  submitted_on: string | null;
  actual_completion_date: string | null;
  validated_completion_date: string | null;
  completion_timing: string | null;
  late_log_kind: string | null;
}

const d10 = (s: string | null | undefined) => (s ? s.slice(0, 10) : "");
export const rateTone = (r: number) => (r >= ON_TIME_TARGET ? "success" : r >= WATCH_FROM ? "warning" : "danger");

/** null = not counted in this period (no completion date, outside it, or done in Notion before Tempo). */
export function classifyCompletion(
  t: TimelinessTask,
  createdIn: string | null | undefined,
  baseline: Baseline,
  from: string,
  to: string,
  holidays: HolidaySet
): { doneOn: string; dueUsed: string; bucket: Bucket; daysLate: number } | null {
  const doneOn = d10(actualCompletionDateOf(t as unknown as TaskTimingRow));
  if (!doneOn || doneOn < from || doneOn > to) return null;
  if (createdIn === "Notion" && doneOn < TEMPO_START) return null;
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
  const daysLate = bucket === "late" && dueUsed ? Math.max(0, workingDayDelta(dueUsed, doneOn, holidays)) : 0;
  return { doneOn, dueUsed, bucket, daysLate };
}

// Re-baseline (V2, V3 ...) -- phase240, Sandra 2026-12-04.
// Brief: briefs/Tempo_Rebaseline_V2_Brief.md (OneDrive Tempo folder).
// The database (request_rebaseline / decide_rebaseline_request) enforces every
// rule; the screens mirror them so people see blockers before they click.
import { IS_PREVIEW, supabase } from "./supabaseClient";

// RELEASED 2026-12-04 (Sandra: "apply to live"), with phase240b on the database.
// Was IS_PREVIEW while on preview; kept as a switch in case it must be hidden again.
export const REBASELINE_ENABLED = true || IS_PREVIEW;

export const REBASELINE_REASONS: { value: string; label: string }[] = [
  { value: "scope_change", label: "Scope change" },
  { value: "business_priority", label: "Business priority" },
  { value: "resource_change", label: "Resource change" },
  { value: "external_delay", label: "External / SME delay" },
  { value: "other", label: "Other" },
];

export function rebaselineReasonLabel(v: string | null | undefined): string {
  return REBASELINE_REASONS.find((r) => r.value === v)?.label ?? "Other";
}

export interface RebaselineChange {
  task_id: string;
  start?: string | null;
  due: string;
  estimated_hours?: number | null;
  assignee_id?: string | null;
}

export interface RebaselineRequestRow {
  id: string;
  project_id: string;
  requested_by: string;
  requested_at: string;
  from_version: number;
  to_version: number;
  reason_category: string;
  justification: string;
  previous_end: string | null;
  proposed_end: string | null;
  changes: RebaselineChange[];
  status: "pending" | "approved" | "rejected" | "withdrawn";
  routed_to: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_notes: string | null;
}

export const REBASELINE_SELECT =
  "id,project_id,requested_by,requested_at,from_version,to_version,reason_category,justification,previous_end,proposed_end,changes,status,routed_to,decided_by,decided_at,decision_notes";

/** Today in Manila as YYYY-MM-DD (deadlines and "no backdating" use Manila time). */
export function todayManila(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** Logged hours per task (not rejected, not running, not archived) -- same as the database check. */
export async function loggedHoursByTask(taskIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!taskIds.length) return out;
  const { data } = await supabase
    .from("time_entries")
    .select("task_id,duration_minutes,status")
    .in("task_id", taskIds)
    .eq("is_archived", false)
    .not("status", "in", "(rejected,running)");
  for (const r of (data as { task_id: string; duration_minutes: number | null }[] | null) ?? []) {
    out.set(r.task_id, (out.get(r.task_id) ?? 0) + (r.duration_minutes ?? 0) / 60);
  }
  return out;
}

/** The database's own messages are already plain language; anything else gets a generic line. */
export function rebaselineErrorText(err: { message?: string } | null | undefined): string {
  const m = err?.message ?? "";
  if (!m) return "Something went wrong. Please try again.";
  if (/permission denied|row-level security|jwt|function .* does not exist|relation .* does not exist/i.test(m)) {
    return "Re-baseline isn't available right now. Please try again later, or tell Sandra.";
  }
  return m;
}

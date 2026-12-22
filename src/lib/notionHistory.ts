// phase245 (2026-12-22, Sandra): projects brought over from the old Notion
// L&D Project Tracker. Finished ones are history only: no tasks, no hours,
// read-only, numbered N-001... (stored as a negative project_number so they
// never use up a P- number). Unfinished ones were imported as Paused.
export interface NotionFields {
  created_in?: "Tempo" | "Notion" | null;
  history_only?: boolean | null;
  supported_by?: string[] | null;
  notion_url?: string | null;
  notion_task_count?: number | null;
}

export const CREATED_IN_OPTIONS = ["Tempo", "Notion"] as const;
export const createdInOf = (p: NotionFields): "Tempo" | "Notion" => (p.created_in === "Notion" ? "Notion" : "Tempo");

/** P-0012 for Tempo projects, N-012 for Notion history. */
export function projectCode(n: number | null | undefined): string {
  if (n == null) return "P-—";
  return n < 0 ? `N-${String(-n).padStart(3, "0")}` : `P-${String(n).padStart(4, "0")}`;
}
/** Sort key: Tempo projects first, then N-001, N-002... */
export const projectNumberSort = (n: number | null | undefined): number => (n == null ? 0 : n < 0 ? 1_000_000 - n : n);

/** Paused import that was never planned in Tempo: Resume -> Draft. */
export const isUnplannedPaused = (p: { status?: string | null; wbs_status?: string | null }): boolean =>
  p.status === "Paused" && (!p.wbs_status || p.wbs_status === "draft");

// Re-baseline requests waiting for the signed-in approver (phase240).
// Shown at the top of the Approval Center; `compact` renders a one-line link
// card for the "Awaiting My Approval" summary on My Dashboard.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, GitBranch } from "lucide-react";
import { supabase } from "../lib/supabaseClient";
import { formatDate } from "../lib/formatDate";
import { useConfirm } from "../lib/useConfirm";
import { useHolidaySet } from "../lib/useHolidaySet";
import { workingDayDelta } from "../lib/workingDays";
import {
  REBASELINE_ENABLED,
  REBASELINE_SELECT,
  rebaselineErrorText,
  rebaselineReasonLabel,
  type RebaselineRequestRow,
} from "../lib/rebaseline";

interface TaskLite {
  id: string;
  name: string;
  status: string | null;
  start_date: string | null;
  current_due_date: string | null;
  estimated_hours: number | null;
  assignee_id: string | null;
}

const d10 = (v: string | null | undefined) => (v ?? "").slice(0, 10);

export default function RebaselineApprovalsPanel({
  meId,
  compact = false,
  bare = false,
  visible = true,
  onCount,
}: {
  meId: string | null | undefined;
  compact?: boolean;
  // bare: no own heading (the Approval Center draws the section header).
  bare?: boolean;
  // visible = false: keep loading (for the count) but render nothing.
  visible?: boolean;
  onCount?: (n: number) => void;
}) {
  const holidays = useHolidaySet();
  const { confirm, alert, dialog } = useConfirm();
  const [rows, setRows] = useState<RebaselineRequestRow[]>([]);
  const [projects, setProjects] = useState<Map<string, { name: string; project_number: number; committed_end_date: string | null }>>(new Map());
  const [tasks, setTasks] = useState<Map<string, TaskLite>>(new Map());
  const [people, setPeople] = useState<Map<string, string>>(new Map());
  const [declineFor, setDeclineFor] = useState<string | null>(null);
  const [declineNote, setDeclineNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!REBASELINE_ENABLED || !meId) return;
    const { data } = await supabase
      .from("project_rebaseline_requests")
      .select(REBASELINE_SELECT)
      .eq("status", "pending")
      .eq("routed_to", meId)
      .order("requested_at");
    const list = (data as RebaselineRequestRow[] | null) ?? [];
    setRows(list);
    if (!list.length || compact) return;
    const taskIds = [...new Set(list.flatMap((r) => r.changes.map((c) => c.task_id)))];
    const [pr, tk, pe] = await Promise.all([
      supabase.from("projects").select("id,name,project_number,committed_end_date").in("id", list.map((r) => r.project_id)),
      supabase.from("tasks").select("id,name,status,start_date,current_due_date,estimated_hours,assignee_id").in("id", taskIds),
      supabase.from("people").select("id,name"),
    ]);
    setProjects(new Map(((pr.data as { id: string; name: string; project_number: number; committed_end_date: string | null }[]) ?? []).map((p) => [p.id, p])));
    setTasks(new Map(((tk.data as TaskLite[]) ?? []).map((t) => [t.id, t])));
    setPeople(new Map(((pe.data as { id: string; name: string }[]) ?? []).map((p) => [p.id, p.name])));
  }, [meId, compact]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    onCount?.(rows.length);
  }, [rows.length, onCount]);

  if (!REBASELINE_ENABLED || !rows.length || !visible) return null;

  if (compact) {
    return (
      <Link
        to="/approval-center"
        style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", borderRadius: "var(--radius)", border: "1px solid var(--border)", background: "var(--surface)", textDecoration: "none", marginTop: 10 }}
        title="Open re-baseline requests in the Approval Center"
      >
        <span className="status-pill purple" style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 34, height: 34, borderRadius: 10, flexShrink: 0 }}>
          <GitBranch size={16} />
        </span>
        <span>
          <span style={{ display: "block", fontSize: 11, fontWeight: 600, color: "var(--navy)" }}>Re-baseline requests</span>
          <span style={{ display: "block", fontSize: 20, fontWeight: 700, color: "var(--navy)", lineHeight: 1.15 }}>{rows.length}</span>
        </span>
        <ChevronRight size={15} style={{ marginLeft: "auto", color: "var(--muted)" }} />
      </Link>
    );
  }

  const name = (id: string | null | undefined) => (id ? people.get(id) ?? "—" : "—");

  async function approve(r: RebaselineRequestRow) {
    const p = projects.get(r.project_id);
    const ok = await confirm({
      title: `Approve Baseline V${r.to_version}?`,
      message: `${p ? `P-${String(p.project_number).padStart(4, "0")} ${p.name}` : "This project"} gets a new baseline. The re-planned tasks take their new dates, hours and assignees, and progress is measured against V${r.to_version} from today. The initial commitment (V1) and every finished task stay on record.`,
      confirmLabel: `Approve V${r.to_version}`,
    });
    if (!ok) return;
    setBusy(r.id);
    const { error } = await supabase.rpc("decide_rebaseline_request", { p_request_id: r.id, p_approve: true, p_notes: null });
    setBusy(null);
    if (error) {
      await alert({ title: "Couldn't approve the re-baseline", message: rebaselineErrorText(error), items: ["If the plan changed since it was sent, decline it and ask for a new request."] });
    }
    load();
  }

  async function decline(r: RebaselineRequestRow) {
    if (declineNote.trim().length === 0) return;
    setBusy(r.id);
    const { error } = await supabase.rpc("decide_rebaseline_request", { p_request_id: r.id, p_approve: false, p_notes: declineNote.trim() });
    setBusy(null);
    if (error) {
      await alert({ title: "Couldn't decline the re-baseline", message: rebaselineErrorText(error) });
      return;
    }
    setDeclineFor(null);
    setDeclineNote("");
    load();
  }

  const cell = { padding: "6px 8px", borderBottom: "1px solid var(--border)", fontSize: 12 } as const;
  const th = { ...cell, fontSize: 10.5, fontWeight: 700, color: "var(--muted)", textAlign: "left" as const };
  const move = (a: string | null | undefined, b: string | null | undefined, fmt = formatDate) =>
    d10(a) === d10(b) ? <span style={{ color: "var(--muted)" }}>{fmt(a)}</span> : <span><span style={{ color: "var(--muted)", textDecoration: "line-through" }}>{fmt(a)}</span> → <strong>{fmt(b)}</strong></span>;

  return (
    <div style={{ marginBottom: bare ? 0 : 16 }}>
      {dialog}
      {!bare && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
          <GitBranch size={15} style={{ color: "var(--accent)" }} />
          <span style={{ fontSize: 13, fontWeight: 700, color: "var(--navy)" }}>Re-baseline requests awaiting you ({rows.length})</span>
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {rows.map((r) => {
          const p = projects.get(r.project_id);
          const vsPrev = r.previous_end && r.proposed_end ? workingDayDelta(d10(r.previous_end), d10(r.proposed_end), holidays) : null;
          const vsV1 = p?.committed_end_date && r.proposed_end ? workingDayDelta(d10(p.committed_end_date), d10(r.proposed_end), holidays) : null;
          const fmtD = (n: number | null) => (n === null ? "" : `${n > 0 ? "+" : ""}${n} WD`);
          return (
            <div key={r.id} className="card" style={{ padding: 16, borderRadius: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                {p && <span style={{ fontSize: 11.5, color: "var(--muted)" }}>P-{String(p.project_number).padStart(4, "0")}</span>}
                <Link to={`/projects/${r.project_id}/wbs`} style={{ fontSize: 14, fontWeight: 700, color: "var(--navy)", textDecoration: "none" }}>{p?.name ?? "Project"}</Link>
                <span className="status-pill purple" style={{ fontSize: 10.5 }}>V{r.from_version} → V{r.to_version}</span>
                <span className="status-pill warning" style={{ fontSize: 10.5 }}>{rebaselineReasonLabel(r.reason_category)}</span>
                <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--muted)" }}>
                  {name(r.requested_by)} · {formatDate(d10(r.requested_at))}
                </span>
              </div>
              <div style={{ fontSize: 12.5, color: "var(--text)", margin: "8px 0 10px", lineHeight: 1.5 }}>{r.justification}</div>
              <div style={{ display: "flex", gap: 24, flexWrap: "wrap", fontSize: 12, marginBottom: 10 }}>
                <span><span style={{ color: "var(--muted)" }}>Initial commitment (V1): </span><strong>{formatDate(p?.committed_end_date)}</strong></span>
                <span><span style={{ color: "var(--muted)" }}>Current baseline (V{r.from_version}): </span><strong>{formatDate(r.previous_end)}</strong></span>
                <span><span style={{ color: "var(--muted)" }}>New end (V{r.to_version}): </span><strong>{formatDate(r.proposed_end)}</strong> <span style={{ color: "var(--muted)" }}>{fmtD(vsPrev)}{vsV1 !== null ? ` · ${fmtD(vsV1)} vs V1` : ""}</span></span>
              </div>
              <div style={{ border: "1px solid var(--border)", borderRadius: 8, overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead>
                    <tr>
                      <th style={th}>Task</th>
                      <th style={th}>Start</th>
                      <th style={th}>Due</th>
                      <th style={{ ...th, textAlign: "right" }}>Est. hours</th>
                      <th style={th}>Assignee</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.changes.map((c) => {
                      const t = tasks.get(c.task_id);
                      return (
                        <tr key={c.task_id}>
                          <td style={cell}>
                            <div style={{ fontWeight: 600, color: "var(--navy)" }}>{t?.name ?? "Task"}</div>
                            <div style={{ fontSize: 10.5, color: "var(--muted)" }}>{t?.status ?? ""}</div>
                          </td>
                          <td style={cell}>{move(t?.start_date, c.start ?? t?.start_date)}</td>
                          <td style={cell}>{move(t?.current_due_date, c.due)}</td>
                          <td style={{ ...cell, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                            {c.estimated_hours === undefined || c.estimated_hours === t?.estimated_hours ? <span style={{ color: "var(--muted)" }}>{t?.estimated_hours ?? "—"}</span> : <span><span style={{ color: "var(--muted)", textDecoration: "line-through" }}>{t?.estimated_hours ?? "—"}</span> → <strong>{c.estimated_hours}</strong></span>}
                          </td>
                          <td style={cell}>
                            {c.assignee_id === undefined || c.assignee_id === t?.assignee_id ? <span style={{ color: "var(--muted)" }}>{name(t?.assignee_id)}</span> : <span><span style={{ color: "var(--muted)", textDecoration: "line-through" }}>{name(t?.assignee_id)}</span> → <strong>{name(c.assignee_id)}</strong></span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {declineFor === r.id ? (
                <div style={{ marginTop: 12, display: "flex", gap: 8, alignItems: "flex-start" }}>
                  <textarea
                    autoFocus
                    value={declineNote}
                    onChange={(e) => setDeclineNote(e.target.value)}
                    rows={2}
                    placeholder="e.g. Keep V1 and request extensions for the review tasks instead."
                    style={{ flex: 1, fontSize: 12.5, padding: "6px 8px", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", fontFamily: "inherit", resize: "vertical" }}
                  />
                  <button className="btn-secondary" onClick={() => { setDeclineFor(null); setDeclineNote(""); }}>Cancel</button>
                  <button className="btn-secondary" style={{ color: "var(--danger-text)" }} disabled={busy === r.id || !declineNote.trim()} onClick={() => decline(r)}>
                    Decline
                  </button>
                </div>
              ) : (
                <div style={{ marginTop: 12, display: "flex", justifyContent: "flex-end", gap: 8 }}>
                  <button className="btn-secondary" disabled={busy === r.id} onClick={() => setDeclineFor(r.id)}>Decline…</button>
                  <button className="btn-primary" disabled={busy === r.id} onClick={() => approve(r)}>
                    {busy === r.id ? "Working…" : `Approve V${r.to_version}`}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

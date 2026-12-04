// Request Re-baseline (phase240, Sandra 2026-12-04).
// Re-plans the REMAINING work as a new baseline version. Done and Cancelled
// tasks are shown as locked; In Progress tasks keep their start date and
// logged hours. The database re-checks every rule (request_rebaseline).
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { GitBranch, Lock, AlertTriangle } from "lucide-react";
import Modal from "./Modal";
import DateInput from "./DateInput";
import { formatDate } from "../lib/formatDate";
import { supabase } from "../lib/supabaseClient";
import { useHolidaySet } from "../lib/useHolidaySet";
import { workingDayDelta } from "../lib/workingDays";
import {
  REBASELINE_REASONS,
  loggedHoursByTask,
  rebaselineErrorText,
  todayManila,
  type RebaselineChange,
} from "../lib/rebaseline";

export interface RebaselineTask {
  id: string;
  parent_task_id: string | null;
  name: string;
  status: string | null;
  start_date: string | null;
  current_due_date: string | null;
  estimated_hours: number | null;
  assignee_id: string | null;
  is_archived?: boolean | null;
}

interface Props {
  projectId: string;
  projectLabel: string;
  baselineVersion: number;
  currentBaselineEnd: string | null; // projects.original_due_date (current baseline)
  initialCommitmentEnd: string | null; // projects.committed_end_date (V1)
  tasks: RebaselineTask[];
  dependencies: { task_id: string; depends_on_task_id: string }[];
  people: { id: string; name: string; is_active?: boolean }[];
  meId: string;
  onClose: () => void;
  onSubmitted: () => void;
}

interface Draft {
  start: string;
  due: string;
  hours: string;
  assignee: string;
}

const d10 = (v: string | null | undefined) => (v ?? "").slice(0, 10);
const label: CSSProperties = { fontSize: 11, fontWeight: 600, color: "var(--navy)", marginBottom: 4 };
const field: CSSProperties = {
  width: "100%",
  fontSize: 12.5,
  padding: "6px 8px",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius-sm)",
  boxSizing: "border-box",
  background: "var(--surface)",
};
const cell: CSSProperties = { padding: "6px 6px", borderBottom: "1px solid var(--border)", fontSize: 12, verticalAlign: "middle" };
const th: CSSProperties = { ...cell, fontSize: 10.5, fontWeight: 700, color: "var(--muted)", textAlign: "left", textTransform: "uppercase", letterSpacing: 0.3 };

export default function RebaselineModal(props: Props) {
  const { projectId, projectLabel, baselineVersion, currentBaselineEnd, initialCommitmentEnd, tasks, dependencies, people, meId, onClose, onSubmitted } = props;
  const holidays = useHolidaySet();
  const today = todayManila();
  const nextVersion = baselineVersion + 1;

  const parentIds = useMemo(() => new Set(tasks.filter((t) => !t.is_archived && t.parent_task_id).map((t) => t.parent_task_id as string)), [tasks]);
  const live = useMemo(() => tasks.filter((t) => !t.is_archived && !parentIds.has(t.id)), [tasks, parentIds]);
  const open = useMemo(
    () =>
      live
        .filter((t) => t.status !== "Done" && t.status !== "Cancelled")
        .sort((a, b) => d10(a.current_due_date).localeCompare(d10(b.current_due_date)) || a.name.localeCompare(b.name)),
    [live],
  );
  const lockedCount = live.length - open.length;

  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => {
    const o: Record<string, Draft> = {};
    for (const t of open) {
      o[t.id] = { start: d10(t.start_date), due: d10(t.current_due_date), hours: t.estimated_hours == null ? "" : String(t.estimated_hours), assignee: t.assignee_id ?? "" };
    }
    return o;
  });
  const [logged, setLogged] = useState<Map<string, number>>(new Map());
  const [pendingExtensions, setPendingExtensions] = useState(0);
  const [approverName, setApproverName] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [justification, setJustification] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      const ids = open.map((t) => t.id);
      const [hrs, ext, appr] = await Promise.all([
        loggedHoursByTask(ids),
        ids.length
          ? supabase.from("extension_requests").select("id", { count: "exact", head: true }).eq("status", "Pending").in("task_id", live.map((t) => t.id))
          : Promise.resolve({ count: 0 }),
        supabase.rpc("r2_rebaseline_approver", { p_project_id: projectId, p_requester: meId, p_to_version: nextVersion }),
      ]);
      const projExt = await supabase.from("extension_requests").select("id", { count: "exact", head: true }).eq("status", "Pending").eq("project_id", projectId);
      if (!active) return;
      setLogged(hrs);
      setPendingExtensions(((ext as { count: number | null }).count ?? 0) + (projExt.count ?? 0));
      const apprId = (appr as { data: string | null }).data;
      setApproverName(apprId ? people.find((p) => p.id === apprId)?.name ?? null : null);
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const planOf = (id: string) => {
    const t = byId.get(id);
    const dr = drafts[id];
    return { start: dr ? dr.start : d10(t?.start_date), due: dr ? dr.due : d10(t?.current_due_date), status: t?.status ?? null };
  };

  // Row problems -- the same rules the database applies, shown before sending.
  const rowIssues = useMemo(() => {
    const out: Record<string, string> = {};
    for (const t of open) {
      const dr = drafts[t.id];
      if (!dr) continue;
      const lg = logged.get(t.id) ?? 0;
      const dueChanged = dr.due !== d10(t.current_due_date);
      const startChanged = dr.start !== d10(t.start_date);
      const h = dr.hours === "" ? null : Number(dr.hours);
      if (!dr.due) out[t.id] = "Needs a due date.";
      else if (dueChanged && dr.due < today) out[t.id] = "Due date is in the past.";
      else if (startChanged && dr.start && dr.start < today) out[t.id] = "Start date is in the past.";
      else if (dr.start && dr.due && dr.start > dr.due) out[t.id] = "Starts after its due date.";
      else if (h !== null && (Number.isNaN(h) || h < 0)) out[t.id] = "Hours must be 0 or more.";
      else if (h !== null && h !== (t.estimated_hours ?? null) && h < lg) out[t.id] = `Hours can't go below the ${lg.toFixed(2)}h logged.`;
      else {
        for (const d of dependencies.filter((x) => x.task_id === t.id)) {
          const pred = planOf(d.depends_on_task_id);
          if (pred.status === "Cancelled" || !pred.due || !dr.start) continue;
          if (dr.start < pred.due) {
            out[t.id] = `Starts before "${byId.get(d.depends_on_task_id)?.name ?? "an earlier task"}" is due (${formatDate(pred.due)}).`;
            break;
          }
        }
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts, logged, open, dependencies, today]);

  const changes: RebaselineChange[] = useMemo(() => {
    const out: RebaselineChange[] = [];
    for (const t of open) {
      const dr = drafts[t.id];
      if (!dr) continue;
      const h = dr.hours === "" ? null : Number(dr.hours);
      const changed =
        dr.start !== d10(t.start_date) || dr.due !== d10(t.current_due_date) || h !== (t.estimated_hours ?? null) || (dr.assignee || null) !== (t.assignee_id ?? null);
      if (!changed) continue;
      out.push({
        task_id: t.id,
        due: dr.due,
        ...(t.status !== "In Progress" && dr.start !== d10(t.start_date) ? { start: dr.start } : {}),
        ...(h !== (t.estimated_hours ?? null) ? { estimated_hours: h } : {}),
        ...((dr.assignee || null) !== (t.assignee_id ?? null) ? { assignee_id: dr.assignee || null } : {}),
      });
    }
    return out;
  }, [drafts, open]);

  const newEnd = useMemo(() => {
    let max = "";
    for (const t of live) {
      if (t.status === "Cancelled") continue;
      const due = drafts[t.id]?.due ?? d10(t.current_due_date);
      if (due > max) max = due;
    }
    return max || null;
  }, [drafts, live]);

  const blockers: string[] = [];
  if (pendingExtensions > 0) blockers.push(`${pendingExtensions} extension request${pendingExtensions === 1 ? " is" : "s are"} waiting for a decision on this project. Decide or withdraw ${pendingExtensions === 1 ? "it" : "them"} first.`);
  if (open.length === 0) blockers.push("Every task is Done or Cancelled, so there is no remaining work to re-plan.");
  const issueCount = Object.keys(rowIssues).length;
  const missing: string[] = [];
  if (changes.length === 0) missing.push("change at least one task");
  if (!reason) missing.push("pick a reason");
  if (justification.trim().length < 10) missing.push("explain why (at least 10 characters)");
  const canSend = !blockers.length && !issueCount && !missing.length && !submitting;

  const deltaVs = (from: string | null) => (from && newEnd ? workingDayDelta(from.slice(0, 10), newEnd, holidays) : null);
  const fmtDelta = (n: number | null) => (n === null ? "" : n === 0 ? "no change" : `${n > 0 ? "+" : ""}${n} working day${Math.abs(n) === 1 ? "" : "s"}`);

  async function submit() {
    if (!canSend) return;
    setSubmitting(true);
    setServerError(null);
    const { error } = await supabase.rpc("request_rebaseline", {
      p_project_id: projectId,
      p_reason_category: reason,
      p_justification: justification.trim(),
      p_changes: changes,
    });
    setSubmitting(false);
    if (error) {
      setServerError(rebaselineErrorText(error));
      return;
    }
    onSubmitted();
  }

  const set = (id: string, k: keyof Draft, v: string) => setDrafts((p) => ({ ...p, [id]: { ...p[id], [k]: v } }));
  const activePeople = people.filter((p) => p.is_active !== false);

  return (
    <Modal title={`Request re-baseline (V${nextVersion}) — ${projectLabel}`} onClose={onClose} width={980}>
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <div style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.5 }}>
          <GitBranch size={16} style={{ color: "var(--accent)", flexShrink: 0, marginTop: 2 }} />
          <div>
            Use this when scope, priority or resourcing has changed and the current plan no longer reflects reality. For a simple delay, request an extension instead.
            Re-planned dates become <strong style={{ color: "var(--navy)" }}>Baseline V{nextVersion}</strong> once approved. The initial commitment (V1) stays on record, and finished work doesn't change.
          </div>
        </div>

        {/* Summary: current baseline vs new plan vs initial commitment */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden" }}>
          {[
            ["Initial commitment (V1)", formatDate(initialCommitmentEnd), fmtDelta(deltaVs(initialCommitmentEnd)) ? `New plan: ${fmtDelta(deltaVs(initialCommitmentEnd))}` : ""],
            [`Current baseline (V${baselineVersion})`, formatDate(currentBaselineEnd), fmtDelta(deltaVs(currentBaselineEnd)) ? `New plan: ${fmtDelta(deltaVs(currentBaselineEnd))}` : ""],
            [`New end (V${nextVersion})`, formatDate(newEnd), "Latest due date in the new plan"],
          ].map(([l, v, hint], i) => (
            <div key={l} style={{ padding: "10px 12px", borderLeft: i ? "1px solid var(--border)" : "none", minWidth: 0 }}>
              <div style={{ fontSize: 10.5, color: "var(--muted)" }}>{l}</div>
              <div style={{ fontSize: 15, fontWeight: 700, color: "var(--navy)", marginTop: 2, fontVariantNumeric: "tabular-nums" }}>{v}</div>
              <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 2 }}>{hint}</div>
            </div>
          ))}
        </div>

        {blockers.length > 0 && (
          <div style={{ display: "flex", gap: 8, padding: "10px 12px", borderRadius: 8, background: "var(--warning-bg, #fff7ed)", border: "1px solid var(--warning-border, #fed7aa)", color: "var(--warning-text, #b45309)", fontSize: 12 }}>
            <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            <div>{blockers.map((b) => <div key={b}>{b}</div>)}</div>
          </div>
        )}

        {/* Remaining work */}
        <div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 6 }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: "var(--navy)" }}>Remaining work</span>
            <span style={{ fontSize: 11, color: "var(--muted)" }}>
              {open.length} open task{open.length === 1 ? "" : "s"}
              {lockedCount > 0 ? ` · ${lockedCount} Done or Cancelled task${lockedCount === 1 ? "" : "s"} stay as they are` : ""}
            </span>
          </div>
          <div style={{ border: "1px solid var(--border)", borderRadius: 10, overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 860 }}>
              <thead>
                <tr>
                  <th style={th}>Task</th>
                  <th style={th}>Status</th>
                  <th style={{ ...th, textAlign: "right" }}>Logged</th>
                  <th style={th}>Start</th>
                  <th style={th}>Due</th>
                  <th style={{ ...th, textAlign: "right" }}>Est. hours</th>
                  <th style={th}>Assignee</th>
                </tr>
              </thead>
              <tbody>
                {open.map((t) => {
                  const dr = drafts[t.id];
                  const lg = logged.get(t.id) ?? 0;
                  const inProg = t.status === "In Progress";
                  const assigneeLocked = lg > 0;
                  const changed = changes.some((c) => c.task_id === t.id);
                  const issue = rowIssues[t.id];
                  return (
                    <tr key={t.id} style={{ background: issue ? "var(--danger-bg, #fef3f2)" : changed ? "#eef4ff" : undefined }}>
                      <td style={{ ...cell, maxWidth: 260 }}>
                        <div style={{ fontWeight: 600, color: "var(--navy)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={t.name}>{t.name}</div>
                        {issue ? (
                          <div style={{ fontSize: 10.5, color: "var(--danger-text, #b42318)", marginTop: 2 }}>{issue}</div>
                        ) : d10(t.current_due_date) && d10(t.current_due_date) < today ? (
                          <div style={{ fontSize: 10.5, color: "var(--warning-text, #b45309)", marginTop: 2 }}>Overdue since {formatDate(t.current_due_date)} — stays late on record</div>
                        ) : changed ? (
                          <div style={{ fontSize: 10.5, color: "var(--accent)", marginTop: 2 }}>Was due {formatDate(t.current_due_date)}</div>
                        ) : null}
                      </td>
                      <td style={cell}>
                        <span className={`status-pill ${inProg ? "blue" : "neutral"}`} style={{ fontSize: 10.5 }}>{t.status ?? "Not Started"}</span>
                      </td>
                      <td style={{ ...cell, textAlign: "right", fontVariantNumeric: "tabular-nums", color: "var(--muted)" }}>{lg ? `${lg.toFixed(2)}h` : "—"}</td>
                      <td style={{ ...cell, width: 138 }}>
                        {inProg ? (
                          <span title="In Progress: the start date stays." style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "var(--muted)" }}>
                            <Lock size={11} /> {formatDate(t.start_date)}
                          </span>
                        ) : (
                          <DateInput value={dr.start} min={today} onChange={(e) => set(t.id, "start", e.target.value)} style={{ ...field, width: 130 }} />
                        )}
                      </td>
                      <td style={{ ...cell, width: 138 }}>
                        <DateInput value={dr.due} min={today} onChange={(e) => set(t.id, "due", e.target.value)} style={{ ...field, width: 130 }} />
                      </td>
                      <td style={{ ...cell, width: 92, textAlign: "right" }}>
                        <input
                          type="number"
                          min={Math.ceil(lg * 100) / 100}
                          step={0.25}
                          value={dr.hours}
                          onChange={(e) => set(t.id, "hours", e.target.value)}
                          style={{ ...field, width: 80, textAlign: "right", fontVariantNumeric: "tabular-nums" }}
                        />
                      </td>
                      <td style={{ ...cell, width: 180 }}>
                        {assigneeLocked ? (
                          <span title="Hours are logged on this task, so its assignee stays." style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "var(--muted)" }}>
                            <Lock size={11} /> {people.find((p) => p.id === t.assignee_id)?.name ?? "—"}
                          </span>
                        ) : (
                          <select value={dr.assignee} onChange={(e) => set(t.id, "assignee", e.target.value)} style={{ ...field, width: 170 }}>
                            {!dr.assignee && <option value="">— Select —</option>}
                            {activePeople.map((p) => (
                              <option key={p.id} value={p.id}>{p.name}</option>
                            ))}
                          </select>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {open.length === 0 && (
                  <tr>
                    <td colSpan={7} style={{ ...cell, color: "var(--muted)", textAlign: "center", padding: 16 }}>No open tasks.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 6 }}>
            Dates must be today or later. A task can't start before a task it depends on is due. New tasks can be added on the WBS after approval.
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "220px minmax(0, 1fr)", gap: 16 }}>
          <div>
            <div style={label}>Reason <span style={{ color: "var(--danger-text, #b42318)" }}>*</span></div>
            <select value={reason} onChange={(e) => setReason(e.target.value)} style={field}>
              <option value="">— Select a reason —</option>
              {REBASELINE_REASONS.map((r) => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
            </select>
          </div>
          <div>
            <div style={label}>Why does the plan need a new baseline? <span style={{ color: "var(--danger-text, #b42318)" }}>*</span></div>
            <textarea
              value={justification}
              maxLength={2000}
              onChange={(e) => setJustification(e.target.value)}
              rows={3}
              placeholder="e.g. COO added a leaders track to the training, so the storyboard and reviews move to January."
              style={{ ...field, resize: "vertical", fontFamily: "inherit" }}
            />
            <div style={{ fontSize: 10.5, color: "var(--muted)", textAlign: "right" }}>{justification.length}/2000</div>
          </div>
        </div>

        {serverError && (
          <div style={{ padding: "8px 12px", borderRadius: 8, background: "var(--danger-bg, #fef3f2)", border: "1px solid var(--danger-border, #fecdca)", color: "var(--danger-text, #b42318)", fontSize: 12 }}>
            {serverError}
          </div>
        )}

        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
            {approverName ? <>Goes to <strong style={{ color: "var(--navy)" }}>{approverName}</strong> for approval.</> : "Goes to the Start Project approver in your reporting line."}
            {nextVersion >= 3 ? " A third baseline or later goes to the top approver." : ""}
            {!canSend && !submitting && missing.length > 0 && !blockers.length && !issueCount ? ` To send: ${missing.join(", ")}.` : ""}
            {issueCount > 0 ? ` Fix the ${issueCount} highlighted task${issueCount === 1 ? "" : "s"} first.` : ""}
          </span>
          <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
            <button className="btn-secondary" onClick={onClose}>Cancel</button>
            <button className="btn-primary" disabled={!canSend} onClick={submit}>
              {submitting ? "Sending…" : `Send for approval (${changes.length} task${changes.length === 1 ? "" : "s"})`}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

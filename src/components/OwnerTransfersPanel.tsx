// Ownership transfers waiting for the signed-in person (phase242):
// approvals (owner's supervisor, anyone above, Full Access) and handovers to
// accept (the new owner). Top of the Approval Center; `compact` = summary card.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, UserCheck } from "lucide-react";
import { supabase } from "../lib/supabaseClient";
import { formatDate } from "../lib/formatDate";
import { useConfirm } from "../lib/useConfirm";
import {
  OWNER_TRANSFER_ENABLED,
  OWNER_TRANSFER_SELECT,
  ownerReasonLabel,
  ownerTransferErrorText,
  type OwnerTransferRow,
} from "../lib/ownerTransfer";

interface PersonLite { id: string; name: string; reports_to: string | null }

function isAbove(meId: string, personId: string | null, people: Map<string, PersonLite>): boolean {
  let cur = personId ? people.get(personId)?.reports_to ?? null : null;
  for (let i = 0; cur && i < 20; i++) {
    if (cur === meId) return true;
    cur = people.get(cur)?.reports_to ?? null;
  }
  return false;
}

export default function OwnerTransfersPanel({
  meId,
  isFullAccess,
  compact = false,
  bare = false,
  visible = true,
  onCount,
}: {
  meId: string | null | undefined;
  isFullAccess: boolean;
  compact?: boolean;
  bare?: boolean;
  visible?: boolean;
  onCount?: (n: number) => void;
}) {
  const { confirm, alert, dialog } = useConfirm();
  const [toApprove, setToApprove] = useState<OwnerTransferRow[]>([]);
  const [toAccept, setToAccept] = useState<OwnerTransferRow[]>([]);
  const [people, setPeople] = useState<Map<string, PersonLite>>(new Map());
  const [projects, setProjects] = useState<Map<string, { name: string; project_number: number }>>(new Map());
  const [noteFor, setNoteFor] = useState<{ id: string; kind: "decline" | "reject" } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!OWNER_TRANSFER_ENABLED || !meId) return;
    const [{ data: rows }, { data: ppl }] = await Promise.all([
      supabase.from("project_owner_transfers").select(OWNER_TRANSFER_SELECT).in("status", ["pending_approval", "pending_acceptance"]).order("requested_at"),
      supabase.from("people").select("id,name,reports_to"),
    ]);
    const pm = new Map(((ppl as PersonLite[]) ?? []).map((p) => [p.id, p]));
    const list = (rows as OwnerTransferRow[]) ?? [];
    const appr = list.filter(
      (r) => r.status === "pending_approval" && r.requested_by !== meId && (r.routed_to === meId || isFullAccess || isAbove(meId, r.from_owner, pm)),
    );
    const acc = list.filter((r) => r.status === "pending_acceptance" && r.to_owner === meId);
    setPeople(pm);
    setToApprove(appr);
    setToAccept(acc);
    const ids = [...new Set([...appr, ...acc].map((r) => r.project_id))];
    if (ids.length && !compact) {
      const { data: pr } = await supabase.from("projects").select("id,name,project_number").in("id", ids);
      setProjects(new Map(((pr as { id: string; name: string; project_number: number }[]) ?? []).map((p) => [p.id, p])));
    }
  }, [meId, isFullAccess, compact]);

  useEffect(() => {
    load();
  }, [load]);

  const total = toApprove.length + toAccept.length;
  useEffect(() => {
    onCount?.(total);
  }, [total, onCount]);
  if (!OWNER_TRANSFER_ENABLED || !total || !visible) return null;

  if (compact) {
    return (
      <Link
        to="/approval-center"
        style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", borderRadius: "var(--radius)", border: "1px solid var(--border)", background: "var(--surface)", textDecoration: "none", marginTop: 10 }}
        title="Open ownership transfers in the Approval Center"
      >
        <span className="status-pill blue" style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 34, height: 34, borderRadius: 10, flexShrink: 0 }}>
          <UserCheck size={16} />
        </span>
        <span>
          <span style={{ display: "block", fontSize: 11, fontWeight: 600, color: "var(--navy)" }}>Ownership transfers</span>
          <span style={{ display: "block", fontSize: 20, fontWeight: 700, color: "var(--navy)", lineHeight: 1.15 }}>{total}</span>
        </span>
        <ChevronRight size={15} style={{ marginLeft: "auto", color: "var(--muted)" }} />
      </Link>
    );
  }

  const name = (id: string | null | undefined) => (id ? people.get(id)?.name ?? "—" : "—");
  const proj = (id: string) => {
    const p = projects.get(id);
    return p ? `P-${String(p.project_number).padStart(4, "0")} ${p.name}` : "Project";
  };

  async function run(r: OwnerTransferRow, rpc: "decide_owner_transfer" | "respond_owner_transfer", yes: boolean, text: string | null) {
    setBusy(r.id);
    const args =
      rpc === "decide_owner_transfer"
        ? { p_transfer_id: r.id, p_approve: yes, p_notes: text }
        : { p_transfer_id: r.id, p_accept: yes, p_note: text };
    const { data, error } = await supabase.rpc(rpc, args);
    setBusy(null);
    if (error) {
      await alert({ title: "Couldn't save your decision", message: ownerTransferErrorText(error) });
      return;
    }
    if (rpc === "respond_owner_transfer" && yes) {
      await alert({
        title: data === "completed" ? "You're now the project owner" : "Handover accepted",
        message: data === "completed" ? `${proj(r.project_id)} is now yours.` : `You become the owner of ${proj(r.project_id)} on ${formatDate(r.handover_date)}.`,
      });
    }
    setNoteFor(null);
    setNote("");
    load();
  }

  const card = (r: OwnerTransferRow, mode: "approve" | "accept") => (
    <div key={r.id} className="card" style={{ padding: 16, borderRadius: 10 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <Link to={`/projects/${r.project_id}`} style={{ fontSize: 14, fontWeight: 700, color: "var(--navy)", textDecoration: "none" }}>{proj(r.project_id)}</Link>
        <span className="status-pill warning" style={{ fontSize: 10.5 }}>{ownerReasonLabel(r.reason_category)}</span>
        <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--muted)" }}>Sent by {name(r.requested_by)} · {formatDate(r.requested_at.slice(0, 10))}</span>
      </div>
      <div style={{ display: "flex", gap: 24, flexWrap: "wrap", fontSize: 12.5, margin: "10px 0" }}>
        <span><span style={{ color: "var(--muted)" }}>From </span><strong>{name(r.from_owner)}</strong><span style={{ color: "var(--muted)" }}> to </span><strong>{name(r.to_owner)}</strong></span>
        <span><span style={{ color: "var(--muted)" }}>Handover date: </span><strong>{formatDate(r.handover_date)}</strong></span>
        {r.approved_by && <span><span style={{ color: "var(--muted)" }}>Approved by: </span><strong>{name(r.approved_by)}</strong></span>}
      </div>
      <div style={{ fontSize: 12.5, lineHeight: 1.5, padding: "8px 10px", background: "var(--hover-bg)", borderRadius: 8, whiteSpace: "pre-wrap" }}>{r.handover_note}</div>
      {noteFor?.id === r.id ? (
        <div style={{ marginTop: 12, display: "flex", gap: 8, alignItems: "flex-start" }}>
          <textarea
            autoFocus
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            placeholder={noteFor.kind === "reject" ? "e.g. Keep Kristina as owner until the pilot is done." : "e.g. I'm fully booked on P-0145 until January."}
            style={{ flex: 1, fontSize: 12.5, padding: "6px 8px", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", fontFamily: "inherit", resize: "vertical" }}
          />
          <button className="btn-secondary" onClick={() => { setNoteFor(null); setNote(""); }}>Cancel</button>
          <button
            className="btn-secondary"
            style={{ color: "var(--danger-text)" }}
            disabled={busy === r.id || !note.trim()}
            onClick={() => run(r, mode === "approve" ? "decide_owner_transfer" : "respond_owner_transfer", false, note.trim())}
          >
            Decline
          </button>
        </div>
      ) : (
        <div style={{ marginTop: 12, display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button className="btn-secondary" disabled={busy === r.id} onClick={() => setNoteFor({ id: r.id, kind: mode === "approve" ? "reject" : "decline" })}>Decline…</button>
          <button
            className="btn-primary"
            disabled={busy === r.id}
            onClick={async () => {
              const ok = await confirm(
                mode === "approve"
                  ? { title: "Approve this transfer?", message: `${name(r.to_owner)} will be asked to accept it. Ownership moves on ${formatDate(r.handover_date)} once accepted.`, confirmLabel: "Approve" }
                  : { title: "Accept the handover?", message: `You become the owner of ${proj(r.project_id)} on ${formatDate(r.handover_date)}: planning rights on the WBS and owner requests move to you. Task assignees stay the same.`, confirmLabel: "Accept" },
              );
              if (ok) run(r, mode === "approve" ? "decide_owner_transfer" : "respond_owner_transfer", true, null);
            }}
          >
            {busy === r.id ? "Working…" : mode === "approve" ? "Approve" : "Accept handover"}
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div style={{ marginBottom: bare ? 0 : 16 }}>
      {dialog}
      {toAccept.length > 0 && (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
            {!bare && <UserCheck size={15} style={{ color: "var(--accent)" }} />}
            <span style={{ fontSize: bare ? 11.5 : 13, fontWeight: 700, color: bare ? "var(--text-secondary)" : "var(--navy)" }}>Projects handed over to you ({toAccept.length})</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 14 }}>{toAccept.map((r) => card(r, "accept"))}</div>
        </>
      )}
      {toApprove.length > 0 && (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
            {!bare && <UserCheck size={15} style={{ color: "var(--accent)" }} />}
            <span style={{ fontSize: bare ? 11.5 : 13, fontWeight: 700, color: bare ? "var(--text-secondary)" : "var(--navy)" }}>Awaiting your approval ({toApprove.length})</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>{toApprove.map((r) => card(r, "approve"))}</div>
        </>
      )}
    </div>
  );
}

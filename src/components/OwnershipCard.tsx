// Project Overview › Ownership (phase242): who owned the project from when to
// when, why, the handover notes, the open transfer (if any) and, for Full
// Access, a logged owner correction.
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { UserCheck, ChevronDown, ChevronRight } from "lucide-react";
import { supabase } from "../lib/supabaseClient";
import { formatDate } from "../lib/formatDate";
import { useConfirm } from "../lib/useConfirm";
import DateInput from "./DateInput";
import { todayManila } from "../lib/rebaseline";
import {
  OWNER_TRANSFER_ENABLED,
  OWNER_TRANSFER_SELECT,
  OPEN_TRANSFER_STATUSES,
  ownerReasonLabel,
  ownerTransferErrorText,
  type OwnerHistoryRow,
  type OwnerTransferRow,
} from "../lib/ownerTransfer";

const field: CSSProperties = { fontSize: 12.5, padding: "6px 8px", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", boxSizing: "border-box", background: "var(--surface)" };

export default function OwnershipCard({ projectId, meId, isFullAccess, onChanged }: { projectId: string; meId: string | null | undefined; isFullAccess: boolean; onChanged?: () => void }) {
  const { confirm, alert, dialog } = useConfirm();
  const [history, setHistory] = useState<OwnerHistoryRow[]>([]);
  const [open, setOpen] = useState<OwnerTransferRow | null>(null);
  const [people, setPeople] = useState<{ id: string; name: string; is_active: boolean }[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const [cOwner, setCOwner] = useState("");
  const [cDate, setCDate] = useState(todayManila());
  const [cReason, setCReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [{ data: h }, { data: t }, { data: ppl }] = await Promise.all([
      supabase
        .from("project_owner_history")
        .select("id,person_id,effective_from,effective_to,source,changed_by,approved_by,accepted_at,reason_category,handover_note")
        .eq("project_id", projectId)
        .order("effective_from", { ascending: false }),
      OWNER_TRANSFER_ENABLED
        ? supabase.from("project_owner_transfers").select(OWNER_TRANSFER_SELECT).eq("project_id", projectId).in("status", OPEN_TRANSFER_STATUSES).maybeSingle()
        : Promise.resolve({ data: null }),
      supabase.from("people").select("id,name,is_active").order("name"),
    ]);
    setHistory((h as OwnerHistoryRow[]) ?? []);
    setOpen((t as OwnerTransferRow | null) ?? null);
    setPeople((ppl as { id: string; name: string; is_active: boolean }[]) ?? []);
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  const name = (id: string | null | undefined) => people.find((p) => p.id === id)?.name ?? "—";
  const currentStart = history.find((h) => !h.effective_to)?.effective_from ?? history[0]?.effective_from ?? todayManila();

  async function withdraw() {
    if (!open) return;
    const ok = await confirm({ title: "Withdraw this transfer?", message: "The project keeps its current owner.", confirmLabel: "Withdraw" });
    if (!ok) return;
    const { error } = await supabase.rpc("withdraw_owner_transfer", { p_transfer_id: open.id });
    if (error) await alert({ title: "Couldn't withdraw it", message: ownerTransferErrorText(error) });
    load();
  }

  async function correct() {
    setBusy(true);
    const { error } = await supabase.rpc("correct_project_owner", { p_project_id: projectId, p_new_owner: cOwner, p_effective: cDate, p_reason: cReason.trim() });
    setBusy(false);
    if (error) {
      await alert({ title: "Couldn't correct the owner", message: ownerTransferErrorText(error) });
      return;
    }
    setCorrecting(false);
    setCOwner("");
    setCReason("");
    await load();
    onChanged?.();
  }

  const openText = (t: OwnerTransferRow) =>
    t.status === "pending_approval"
      ? `waiting for ${name(t.routed_to)}'s approval`
      : t.status === "pending_acceptance"
        ? `waiting for ${name(t.to_owner)} to accept`
        : `accepted · moves on ${formatDate(t.handover_date)}`;

  return (
    <section className="card" style={{ gridColumn: "1 / -1", padding: 16, borderRadius: 10 }}>
      {dialog}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
        <UserCheck size={15} style={{ color: "var(--accent)" }} />
        <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--navy)" }}>Ownership</span>
        <span style={{ fontSize: 11, color: "var(--muted)" }}>Who owned this project, from when to when</span>
        {OWNER_TRANSFER_ENABLED && isFullAccess && !correcting && (
          <button className="btn-secondary" style={{ marginLeft: "auto", fontSize: 11.5 }} onClick={() => setCorrecting(true)}>
            Correct owner
          </button>
        )}
      </div>

      {open && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", borderRadius: 8, background: "var(--warning-bg)", color: "var(--warning-text)", fontSize: 12, marginBottom: 10 }}>
          <span>
            Transfer to <strong>{name(open.to_owner)}</strong> on {formatDate(open.handover_date)} · {openText(open)}
          </span>
          {(meId === open.requested_by || meId === open.from_owner || isFullAccess) && (
            <button onClick={withdraw} style={{ marginLeft: "auto", background: "none", border: "none", color: "var(--accent)", fontWeight: 600, fontSize: 12, cursor: "pointer" }}>
              Withdraw
            </button>
          )}
        </div>
      )}

      {correcting && (
        <div style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 12, marginBottom: 10, display: "grid", gridTemplateColumns: "200px 150px minmax(0, 1fr) auto", gap: 10, alignItems: "end" }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 600, color: "var(--navy)", marginBottom: 4 }}>Correct owner</div>
            <select value={cOwner} onChange={(e) => setCOwner(e.target.value)} style={{ ...field, width: "100%" }}>
              <option value="">— Select —</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>{p.name}{p.is_active ? "" : " (inactive)"}</option>
              ))}
            </select>
          </div>
          <div>
            <div style={{ fontSize: 11, fontWeight: 600, color: "var(--navy)", marginBottom: 4 }}>Effective from</div>
            <DateInput value={cDate} min={currentStart.slice(0, 10)} max={todayManila()} onChange={(e) => setCDate(e.target.value)} style={{ ...field, width: "100%" }} />
          </div>
          <div>
            <div style={{ fontSize: 11, fontWeight: 600, color: "var(--navy)", marginBottom: 4 }}>Reason (kept in the record)</div>
            <input value={cReason} onChange={(e) => setCReason(e.target.value)} placeholder="e.g. Wrong owner picked when the project was set up" style={{ ...field, width: "100%" }} />
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button className="btn-secondary" onClick={() => setCorrecting(false)}>Cancel</button>
            <button className="btn-primary" disabled={busy || !cOwner || cReason.trim().length < 10} onClick={correct}>Save correction</button>
          </div>
          <div style={{ gridColumn: "1 / -1", fontSize: 10.5, color: "var(--muted)" }}>
            For fixing a wrong record only. It applies from the start of the current owner's period ({formatDate(currentStart)}) at the earliest, and is logged as a correction. Planned handovers go through WBS › Request › Transfer Ownership.
          </div>
        </div>
      )}

      {history.length === 0 ? (
        <div style={{ fontSize: 12, color: "var(--muted)" }}>No ownership record yet.</div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column" }}>
          {history.map((h, i) => {
            const isOpen = expanded === h.id;
            const hasDetail = !!(h.handover_note || h.approved_by);
            return (
              <div key={h.id} style={{ borderTop: i ? "1px solid var(--border)" : "none", padding: "8px 0" }}>
                <div
                  style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12.5, cursor: hasDetail ? "pointer" : "default" }}
                  onClick={() => hasDetail && setExpanded(isOpen ? null : h.id)}
                >
                  <span style={{ width: 14, color: "var(--muted)" }}>{hasDetail ? (isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />) : null}</span>
                  <strong style={{ color: "var(--navy)", minWidth: 160 }}>{name(h.person_id)}</strong>
                  <span style={{ fontVariantNumeric: "tabular-nums", minWidth: 220 }}>
                    {formatDate(h.effective_from)} – {h.effective_to ? formatDate(h.effective_to) : <strong>present</strong>}
                  </span>
                  {h.source === "correction" ? (
                    <span className="status-pill neutral" style={{ fontSize: 10.5 }}>Correction</span>
                  ) : h.reason_category ? (
                    <span className="status-pill blue" style={{ fontSize: 10.5 }}>{ownerReasonLabel(h.reason_category)}</span>
                  ) : (
                    <span style={{ fontSize: 11, color: "var(--muted)" }}>{i === history.length - 1 ? "Owner at setup" : "Changed before records were kept"}</span>
                  )}
                </div>
                {isOpen && (
                  <div style={{ margin: "6px 0 2px 24px", fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.5 }}>
                    {h.handover_note && <div style={{ whiteSpace: "pre-wrap", marginBottom: 4 }}>{h.handover_note}</div>}
                    <div style={{ fontSize: 11, color: "var(--muted)" }}>
                      {h.source === "correction"
                        ? `Corrected by ${name(h.changed_by)}`
                        : `Requested by ${name(h.changed_by)} · approved by ${name(h.approved_by)}${h.accepted_at ? ` · accepted ${formatDate(h.accepted_at.slice(0, 10))}` : ""}`}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

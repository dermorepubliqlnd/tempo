// Request an ownership transfer (phase242). Opened from WBS › Request.
import { useState, type CSSProperties } from "react";
import { UserCheck } from "lucide-react";
import Modal from "./Modal";
import DateInput from "./DateInput";
import { supabase } from "../lib/supabaseClient";
import { todayManila } from "../lib/rebaseline";
import { OWNER_TRANSFER_REASONS, ownerTransferErrorText } from "../lib/ownerTransfer";

interface Props {
  projectId: string;
  projectLabel: string;
  currentOwnerId: string | null;
  meId: string;
  people: { id: string; name: string; is_active?: boolean; reports_to?: string | null }[];
  onClose: () => void;
  onSubmitted: (status: string) => void;
}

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

export default function OwnerTransferModal({ projectId, projectLabel, currentOwnerId, meId, people, onClose, onSubmitted }: Props) {
  const today = todayManila();
  const [toOwner, setToOwner] = useState("");
  const [date, setDate] = useState(today);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const name = (id: string | null | undefined) => people.find((p) => p.id === id)?.name ?? "—";
  const ownerSupervisor = people.find((p) => p.id === currentOwnerId)?.reports_to ?? null;
  const iAmOwner = meId === currentOwnerId;
  const options = people.filter((p) => p.is_active !== false && p.id !== currentOwnerId);

  const missing: string[] = [];
  if (!toOwner) missing.push("pick the new owner");
  if (!date || date < today) missing.push("pick a handover date (today or later)");
  if (!reason) missing.push("pick a reason");
  if (note.trim().length < 10) missing.push("add a handover note");

  async function submit() {
    if (missing.length || busy) return;
    setBusy(true);
    setError(null);
    const { data, error: err } = await supabase.rpc("request_owner_transfer", {
      p_project_id: projectId,
      p_to_owner: toOwner,
      p_handover_date: date,
      p_reason_category: reason,
      p_handover_note: note.trim(),
    });
    setBusy(false);
    if (err) {
      setError(ownerTransferErrorText(err));
      return;
    }
    void data;
    onSubmitted(iAmOwner ? "pending_approval" : "pending_acceptance");
  }

  return (
    <Modal title={`Transfer ownership — ${projectLabel}`} onClose={onClose} width={560}>
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", gap: 10, fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.5 }}>
          <UserCheck size={16} style={{ color: "var(--accent)", flexShrink: 0, marginTop: 2 }} />
          <div>
            Current owner: <strong style={{ color: "var(--navy)" }}>{name(currentOwnerId)}</strong>.{" "}
            {iAmOwner
              ? <>This goes to <strong style={{ color: "var(--navy)" }}>{name(ownerSupervisor)}</strong> (or someone above) for approval, then the new owner accepts it.</>
              : "You're approving this as you send it. The new owner then accepts it."}{" "}
            The change happens on the handover date and is kept in the project's ownership record.
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 160px", gap: 12 }}>
          <div>
            <div style={label}>New owner <span style={{ color: "var(--danger-text)" }}>*</span></div>
            <select value={toOwner} onChange={(e) => setToOwner(e.target.value)} style={field}>
              <option value="">— Select a person —</option>
              {options.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div>
            <div style={label}>Handover date <span style={{ color: "var(--danger-text)" }}>*</span></div>
            <DateInput value={date} min={today} onChange={(e) => setDate(e.target.value)} style={field} />
          </div>
        </div>

        <div>
          <div style={label}>Reason <span style={{ color: "var(--danger-text)" }}>*</span></div>
          <select value={reason} onChange={(e) => setReason(e.target.value)} style={field}>
            <option value="">— Select a reason —</option>
            {OWNER_TRANSFER_REASONS.map((r) => (
              <option key={r.value} value={r.value}>{r.label}</option>
            ))}
          </select>
        </div>

        <div>
          <div style={label}>Handover note <span style={{ color: "var(--danger-text)" }}>*</span></div>
          <textarea
            value={note}
            maxLength={4000}
            onChange={(e) => setNote(e.target.value)}
            rows={4}
            placeholder="e.g. Design signed off 12/03. Storyboard V2 is in SharePoint › DPA › Design. Open: SME review of module 3 (Joseph). Risk: legal wording not final."
            style={{ ...field, resize: "vertical", fontFamily: "inherit" }}
          />
          <div style={{ fontSize: 10.5, color: "var(--muted)", display: "flex" }}>
            <span>What's done, what's open, risks, and where the files are.</span>
            <span style={{ marginLeft: "auto" }}>{note.length}/4000</span>
          </div>
        </div>

        {error && (
          <div style={{ padding: "8px 12px", borderRadius: 8, background: "var(--danger-bg)", color: "var(--danger-text)", fontSize: 12 }}>{error}</div>
        )}

        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 11.5, color: "var(--muted)" }}>{missing.length ? `To send: ${missing.join(", ")}.` : ""}</span>
          <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
            <button className="btn-secondary" onClick={onClose}>Cancel</button>
            <button className="btn-primary" disabled={!!missing.length || busy} onClick={submit}>
              {busy ? "Sending…" : "Send transfer request"}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

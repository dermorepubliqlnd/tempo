// Project ownership transfer (phase242, Sandra 2026-12-04).
// Request (owner, or someone above them / Full Access) → approval (owner's
// supervisor, skip level or Full Access) → new owner accepts → applied on the
// handover date. Full Access can also correct the owner (logged). The database
// enforces every rule; screens mirror them.
import { IS_PREVIEW } from "./supabaseClient";

// RELEASED 2026-12-04 (Sandra: "apply to live now"), with phase242b on the database.
export const OWNER_TRANSFER_ENABLED = true || IS_PREVIEW;

export const OWNER_TRANSFER_REASONS: { value: string; label: string }[] = [
  { value: "phase_handover", label: "Phase handover (e.g. Design → Development)" },
  { value: "workload", label: "Workload rebalancing" },
  { value: "leave", label: "Leave or absence" },
  { value: "role_change", label: "Role change" },
  { value: "other", label: "Other" },
];

export function ownerReasonLabel(v: string | null | undefined): string {
  if (v === "correction") return "Correction";
  return (OWNER_TRANSFER_REASONS.find((r) => r.value === v)?.label ?? "Other").replace(/ \(e\.g\..*\)$/, "");
}

export interface OwnerTransferRow {
  id: string;
  project_id: string;
  from_owner: string | null;
  to_owner: string;
  requested_by: string;
  requested_at: string;
  handover_date: string;
  reason_category: string;
  handover_note: string;
  status: "pending_approval" | "pending_acceptance" | "scheduled" | "completed" | "rejected" | "declined" | "withdrawn" | "cancelled";
  routed_to: string | null;
  approved_by: string | null;
  approved_at: string | null;
  decision_notes: string | null;
  accepted_at: string | null;
  declined_reason: string | null;
  applied_at: string | null;
}

export const OWNER_TRANSFER_SELECT =
  "id,project_id,from_owner,to_owner,requested_by,requested_at,handover_date,reason_category,handover_note,status,routed_to,approved_by,approved_at,decision_notes,accepted_at,declined_reason,applied_at";

export const OPEN_TRANSFER_STATUSES = ["pending_approval", "pending_acceptance", "scheduled"];

export interface OwnerHistoryRow {
  id: string;
  person_id: string;
  effective_from: string;
  effective_to: string | null;
  source: string | null;
  changed_by: string | null;
  approved_by: string | null;
  accepted_at: string | null;
  reason_category: string | null;
  handover_note: string | null;
}

export function ownerTransferErrorText(err: { message?: string } | null | undefined): string {
  const m = err?.message ?? "";
  if (!m) return "Something went wrong. Please try again.";
  if (/permission denied|row-level security|jwt|function .* does not exist|relation .* does not exist/i.test(m)) {
    return "Ownership transfer isn't available right now. Please try again later, or tell Sandra.";
  }
  return m;
}

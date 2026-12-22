// Project Overview for a Notion history project (phase245): the facts we
// have, instead of empty task, schedule and workload cards.
import { ExternalLink, History } from "lucide-react";
import { formatDate } from "../lib/formatDate";
import { projectCode, type NotionFields } from "../lib/notionHistory";
import type { ProjectRow } from "../pages/Projects";

export default function NotionHistoryPanel({ project, ownerName }: { project: ProjectRow; ownerName: string | null }) {
  const p = project as ProjectRow & NotionFields & { actual_close_date?: string | null };
  const d = (v: string | null | undefined) => (v ? formatDate(v.slice(0, 10)) : "Not recorded");
  const facts: [string, string][] = [
    ["Project ID", projectCode(p.project_number)],
    ["Owner", ownerName ?? "Not recorded"],
    ["Supported by", p.supported_by?.length ? p.supported_by.join(", ") : "None recorded"],
    ["Category", p.category ?? "Not recorded"],
    ["Priority", p.priority ?? "Not recorded"],
    ["Complexity", p.effort_level ?? "Not recorded"],
    ["Start", d(p.start_date)],
    ["Due", d(p.end_date)],
    ...(p.status === "Cancelled" ? [] : ([["Completed", d(p.actual_close_date)]] as [string, string][])),
    ["Tasks in Notion", String(p.notion_task_count ?? 0)],
  ];
  return (
    <section style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: "var(--radius-md)", padding: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <History size={16} color="var(--accent)" />
        <div style={{ fontSize: 14, fontWeight: 700, color: "var(--navy)" }}>Project history from Notion</div>
        {p.notion_url && (
          <a href={p.notion_url} target="_blank" rel="noreferrer" style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600, color: "var(--accent)", textDecoration: "none" }}>
            Open in Notion <ExternalLink size={13} />
          </a>
        )}
      </div>
      <div style={{ fontSize: 12.5, color: "var(--text-secondary)", margin: "4px 0 14px" }}>
        This project was {p.status === "Cancelled" ? "cancelled" : "finished"} before Tempo. It's a read-only record, so it has no tasks, hours or health.
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "14px 20px" }}>
        {facts.map(([label, value]) => (
          <div key={label} style={{ minWidth: 0 }}>
            <div style={{ fontSize: 11.5, color: "var(--muted)" }}>{label}</div>
            <div style={{ fontSize: 13, fontWeight: 600, color: "var(--navy)", marginTop: 2 }}>{value}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

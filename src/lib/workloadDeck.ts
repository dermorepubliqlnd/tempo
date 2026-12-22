// Team Workload leadership one-pager (2026-12-22): one slide on the same
// Dermorepubliq template as the weekly report. Names and drivers per person
// go in the speaker notes.
import pptxgen from "pptxgenjs";
import { transplant } from "./weeklyReport/deck";
import { BRAND as B } from "./weeklyReport/text";
import { h0, type Period, type WorkloadRow, type WorkloadSummary } from "./teamWorkload";
import { tierOf } from "./utilizationBands";
import { ON_TIME_TARGET } from "./timeliness";

const F = "Poppins", FB = "Poppins SemiBold";
const color = (u: number) => (u > 100 ? B.renew : u > 80 ? B.amberText : u >= 60 ? B.calm : B.hydrate);

export async function buildWorkloadOnePager(rows: WorkloadRow[], s: WorkloadSummary, period: Period, asOf: string, templateUrl: string): Promise<Blob> {
  const pptx = new pptxgen();
  pptx.layout = "LAYOUT_WIDE";
  const sl = pptx.addSlide();
  const txt = (x: number, y: number, w: number, h: number, t: string, o: Record<string, unknown> = {}) => sl.addText(t, { x, y, w, h, fontFace: F, fontSize: 11, color: B.onyx, margin: 0, valign: "top", ...o });
  const box = (x: number, y: number, w: number, h: number, fill: string, line: string | null) => sl.addShape(pptx.ShapeType.roundRect, { x, y, w, h, rectRadius: 0.08, fill: { color: fill }, line: line ? { color: line, width: 0.75 } : { type: "none" } });
  sl.addText(`TEAM WORKLOAD · ${period.label}`.toUpperCase(), { objectName: "ph-eyebrow", x: 0.33, y: 0.3, w: 12.67, h: 0.42, fontFace: F, fontSize: 20, color: B.calm, charSpacing: 3, valign: "top", margin: 0 });
  sl.addText(s.headline, { objectName: "ph-title", x: 0.33, y: 0.74, w: 12.67, h: 0.55, fontFace: FB, fontSize: 26, color: B.onyx, valign: "top", margin: 0, fit: "shrink" });

  const rate = s.scored ? Math.round((s.onTime / s.scored) * 100) : null;
  const stats: [string, string, string][] = [
    ["Projects carried", String(s.projects + s.ongoing), `${s.projects} projects + ${s.ongoing} ongoing`],
    ["Team planned utilization", `${s.util}%`, `${h0(s.planned)}h of ${h0(s.cap)}h available`],
    ["Hours logged", `${h0(rows.reduce((n, r) => n + r.logged, 0))}h`, `${h0(rows.reduce((n, r) => n + r.loggedOther, 0))}h of it non-project`],
    ["On-time tasks", rate === null ? "—" : `${rate}%`, `Target ${ON_TIME_TARGET}% · ${s.onTime} of ${s.scored}`],
  ];
  stats.forEach(([k, v, sub], i) => {
    const w = 3.02, x = 0.33 + i * (w + 0.197);
    box(x, 1.45, w, 0.98, B.panel, null);
    txt(x + 0.16, 1.51, w - 0.3, 0.24, k, { fontSize: 10, color: B.mahogany });
    txt(x + 0.16, 1.74, w - 0.3, 0.4, v, { fontFace: FB, fontSize: 19 });
    txt(x + 0.16, 2.14, w - 0.3, 0.24, sub, { fontSize: 9, color: B.mahogany });
  });

  // One row per person: the bar and its facts sit on the same line.
  const list = rows.slice().sort((a, b) => b.util - a.util);
  const top = 2.62, headH = 0.34, rh = Math.min(0.42, 3.5 / Math.max(1, list.length));
  const X = { name: 0.33, bar: 3.0, pct: 5.7, hrs: 6.2, log: 7.5, own: 8.25, sup: 9.05, ot: 9.95, why: 10.75 };
  const scale = 2.6 / Math.max(120, ...list.map((r) => r.util));
  const head = (x: number, w: number, t: string, align = "left") => txt(x, top, w, headH, t, { fontFace: FB, fontSize: 9.5, color: B.mahogany, valign: "middle", align });
  head(X.name, 2.6, "Team member"); head(X.bar, 2.7, "Planned utilization (line = 100%)"); head(X.hrs, 1.25, "Planned / avail.", "right");
  head(X.log, 0.75, "Logged %", "right"); head(X.own, 0.75, "Owned", "right"); head(X.sup, 0.85, "Supported", "right"); head(X.ot, 0.7, "On time", "right"); head(X.why, 2.25, "Main drivers");
  list.forEach((r, i) => {
    const y = top + headH + i * rh, cell = { valign: "middle", fontSize: 10, fit: "shrink" };
    if (i % 2 === 0) sl.addShape(pptx.ShapeType.rect, { x: 0.33, y, w: 12.67, h: rh, fill: { color: B.clinical }, line: { type: "none" } });
    txt(X.name + 0.06, y, 2.55, rh, r.person.name, { ...cell, fontFace: FB });
    if (r.util > 0) sl.addShape(pptx.ShapeType.rect, { x: X.bar, y: y + rh * 0.26, w: Math.max(0.03, r.util * scale), h: rh * 0.48, fill: { color: color(r.util) }, line: { type: "none" } });
    txt(X.pct, y, 0.6, rh, `${r.util}%`, { ...cell, fontFace: FB, color: r.util > 100 ? B.renew : B.onyx });
    txt(X.hrs, y, 1.25, rh, `${h0(r.planned)}h / ${h0(r.cap)}h`, { ...cell, align: "right" });
    txt(X.log, y, 0.75, rh, r.loggedPct === null ? "—" : `${r.loggedPct}%`, { ...cell, align: "right" });
    txt(X.own, y, 0.75, rh, String(r.owned), { ...cell, align: "right" });
    txt(X.sup, y, 0.85, rh, String(r.supported), { ...cell, align: "right" });
    txt(X.ot, y, 0.7, rh, r.rate === null ? "Too few" : `${r.rate}%`, { ...cell, align: "right", color: r.rate === null ? B.taupe : B.onyx });
    txt(X.why, y, 2.25, rh, r.drivers.slice(0, 2).join(", ") || "Running as planned", { ...cell, fontSize: 8.5 });
  });
  sl.addShape(pptx.ShapeType.line, { x: X.bar + 100 * scale, y: top + headH, w: 0, h: rh * list.length, line: { color: B.onyx, width: 1 } });
  txt(0.33, 6.58, 10.6, 0.2, `Planned = hours scheduled on started projects, including project management time. Logged % = share of available hours logged so far, planned or not. Data from Tempo as of ${asOf}.`, { fontSize: 8, color: B.taupe });

  sl.addNotes([
    s.takeaway, "",
    ...list.map((r) => `${r.person.name} (${r.role}): ${r.util}% planned, ${tierOf(r.util).label}. ${h0(r.planned)}h planned vs ${h0(r.cap)}h available, ${h0(r.logged)}h logged (${h0(r.loggedOther)}h non-project${r.loggedPct === null ? "" : `, ${r.loggedPct}% of available hours so far`}). Owns ${r.owned}, supports ${r.supported}. ${r.drivers.join(", ") || "Running as planned"}. Handled to date: ${r.handled} owned (${r.completed} completed, ${r.cancelled} cancelled; ${r.fromNotion} from Notion).`),
  ].join("\n"));
  const gen = (await pptx.write({ outputType: "arraybuffer" })) as ArrayBuffer;
  const res = await fetch(templateUrl);
  if (!res.ok) throw new Error(`Template not found (${res.status})`);
  return transplant(gen, await res.arrayBuffer(), ["content"], []);
}

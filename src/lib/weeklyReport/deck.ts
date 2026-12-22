// Weekly Report deck builder (phase128).
// 1) pptxgenjs draws every slide (text, tables, native editable charts).
// 2) The slides are transplanted into the REAL Dermorepubliq template
//    (public/report-templates/dermorepubliq-weekly.pptx = Sandra's .potx with
//    only "Title Slide Plain" + "1_Blank" layouts kept, embedded Poppins
//    fonts intact), pointing at those layouts, so logo/footer/pixel motif and
//    fonts come from the template itself.
// 3) Chart XML is patched for things pptxgenjs can't do: "33% (7)" labels on
//    100% stacked bars and per-bar colors (over-capacity bars in Renew red).
import pptxgen from "pptxgenjs";
import JSZip from "jszip";
import type { WeeklyReportData, ProjLine } from "./data";
import { fmtMD } from "./format";

import { BRAND, utilColor, paginateActiveList, ACTIVE_LINES_PER_PAGE, type DeckText, type SlideKey } from "./text";
const B = BRAND;
const F = "Poppins";
const FB = "Poppins SemiBold";
const pct = (x: number) => `${Math.round(x * 100)}%`;
const h0 = (x: number) => `${Math.round(x)}h`;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const listNames = (a: string[]) => (a.length <= 1 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
export type { DeckText, SlideKey };

// ------------------------------------------------------------------ deck
interface ChartPatch { labels?: (string | null)[][]; labelColors?: string[]; pointColors?: { ser: number; idx: number; color: string }[] }

export async function buildWeeklyDeck(d: WeeklyReportData, t: DeckText, templateUrl: string): Promise<Blob> {
  const pptx = new pptxgen();
  pptx.layout = "LAYOUT_WIDE";
  const patches: (ChartPatch | null)[] = [];
  const kinds: ("cover" | "content")[] = [];
  type Slide = ReturnType<typeof pptx.addSlide>;

  // ---- primitives
  const box = (s: Slide, x: number, y: number, w: number, h: number, fill: string = B.white, line: string | null = B.linen, rounded = true) =>
    s.addShape(rounded ? pptx.ShapeType.roundRect : pptx.ShapeType.rect, { x, y, w, h, fill: { color: fill }, line: line ? { color: line, width: 0.75 } : { type: "none" }, rectRadius: rounded ? 0.08 : undefined });
  type Run = { text: string; options?: Record<string, unknown> };
  const txt = (s: Slide, x: number, y: number, w: number, h: number, text: string | Run[], o: Record<string, unknown> = {}) =>
    s.addText(text as never, { x, y, w, h, fontFace: F, fontSize: 12, color: B.onyx, valign: "top", margin: 3, ...o });
  const bullets = (items: string[], size: number, color: string = B.mahogany): Run[] =>
    items.map((b) => ({ text: b, options: { bullet: { indent: Math.round(size * 1.1) }, fontSize: size, color, fontFace: F, breakLine: true, paraSpaceBefore: 4 } }));
  const rich = (parts: [string, boolean, number?, string?][], defSize: number, defColor: string = B.onyx): Run[] =>
    parts.map(([text, bold, size, color], i) => ({ text, options: { fontFace: bold ? FB : F, fontSize: size ?? defSize, color: color ?? defColor, breakLine: i === parts.length - 1 ? false : undefined } }));
  type Cell = string | { text: string; color?: string };
  const table = (s: Slide, x: number, y: number, colW: number[], rows: Cell[][], size = 10, rowH = 0.3) => {
    const body = rows.map((r, ri) =>
      r.map((c) => {
        const text = typeof c === "string" ? c : c.text;
        const color = typeof c === "string" ? undefined : c.color;
        return { text, options: { fontFace: ri === 0 ? FB : F, fontSize: ri === 0 ? size - 0.5 : size, color: ri === 0 ? B.mahogany : color ?? B.onyx, fill: { color: ri === 0 ? B.linen : ri % 2 ? B.white : B.clinical }, valign: "middle" as const } };
      })
    );
    s.addTable(body as never, { x, y, colW, rowH, margin: [0.03, 0.08, 0.03, 0.08], border: { type: "none" } as never, autoPage: false });
  };
  // Speaker notes (Sandra 2026-10-05): every slide carries the names and
  // reasons behind its numbers; the Asks are explained on Week at a glance.
  const notesFor = (key: "cover" | SlideKey) => {
    let n = (t.notes?.[key] ?? "").trim();
    if (key === "glance") {
      const asks = t.asks.filter(Boolean);
      if (asks.length) n += `${n ? "\n\n" : ""}ASKS FOR BRAD\n${asks.map((a) => `- ${a}`).join("\n")}`;
    }
    return n;
  };
  const content = (eyebrow: string, title: string, key?: SlideKey) => {
    const s = pptx.addSlide();
    kinds.push("content");
    if (key) { const n = notesFor(key); if (n) s.addNotes(n); }
    s.addText(eyebrow.toUpperCase(), { objectName: "ph-eyebrow", x: 0.33, y: 0.3, w: 12.67, h: 0.42, fontFace: F, fontSize: 20, color: B.calm, charSpacing: 3, valign: "top", margin: 0 });
    s.addText(title, { objectName: "ph-title", x: 0.33, y: 0.74, w: 12.67, h: 0.55, fontFace: FB, fontSize: 26, color: B.onyx, valign: "top", margin: 0, fit: "shrink" });
    return s;
  };
  const card = (s: Slide, x: number, y: number, w: number, h: number, title: string, sub?: string, titleColor: string = B.onyx) => {
    box(s, x, y, w, h);
    txt(s, x + 0.2, y + 0.12, w - 0.4, 0.35, title, { fontFace: FB, fontSize: 14, color: titleColor });
    if (sub) txt(s, x + 0.2, y + 0.47, w - 0.4, 0.3, sub, { fontSize: 9.5, color: B.taupe });
  };
  /** Light shade of a hex colour: mix with white (amt 0..1 = share of white). */
  const tint = (hex: string, amt: number) => {
    const n = parseInt(hex.replace("#", ""), 16);
    const ch = (v: number) => Math.round(v + (255 - v) * amt).toString(16).padStart(2, "0");
    return `${ch((n >> 16) & 255)}${ch((n >> 8) & 255)}${ch(n & 255)}`.toUpperCase();
  };
  const cut = (n: string, max = 40) => (n.length > max ? `${n.slice(0, max - 1)}…` : n);
  const chartBase = { fontFace: F, catAxisLabelFontFace: F, valAxisLabelFontFace: F, legendFontFace: F, dataLabelFontFace: FB, catAxisLabelColor: B.mahogany, valAxisLabelColor: B.taupe, legendColor: B.mahogany } as Record<string, unknown>;
  const addChart = (s: Slide, type: unknown, data: unknown, opts: Record<string, unknown>, patch: ChartPatch | null = null) => {
    s.addChart(type as never, data as never, { ...chartBase, ...opts } as never);
    patches.push(patch);
  };

  // ================================================================ 1 COVER
  {
    const s = pptx.addSlide();
    kinds.push("cover");
    { const n = notesFor("cover"); if (n) s.addNotes(n); }
    s.addText(t.coverTitle, { objectName: "ph-ctrTitle", x: 0.88, y: 2.57, w: 10.0, h: 1.97, fontFace: FB, fontSize: 54, color: B.onyx, valign: "bottom", margin: 0 });
    s.addText(t.coverSubtitle, { objectName: "ph-subTitle", x: 0.88, y: 4.55, w: 10.0, h: 0.8, fontFace: F, fontSize: 20, color: B.mahogany, valign: "top", margin: 0 });
  }

  // ================================================================ 2 WEEK AT A GLANCE
  {
    const s = content("Week at a glance", t.titles.glance, "glance");
    const cards = t.cards.slice(0, 3);
    const gap = 0.2, cw = (12.67 - gap * (cards.length - 1)) / Math.max(1, cards.length);
    cards.forEach((c, i) => {
      const x = 0.33 + i * (cw + gap);
      box(s, x, 1.55, cw, 3.35);
      box(s, x, 1.55, 0.09, 3.35, c.color, null, false);
      txt(s, x + 0.3, 1.75, cw - 0.45, 0.35, c.tag, { fontFace: FB, fontSize: 11, color: c.color });
      txt(s, x + 0.3, 2.1, cw - 0.45, 0.5, c.head, { fontFace: FB, fontSize: 20, fit: "shrink" });
      txt(s, x + 0.3, 2.75, cw - 0.45, 2.05, bullets(c.bullets.filter(Boolean), 12));
    });
    box(s, 0.33, 5.1, 12.67, 1.45, B.panel, null);
    txt(s, 0.6, 5.22, 4, 0.35, "ASKS FOR BRAD", { fontFace: FB, fontSize: 11, color: B.mahogany });
    const runs: Run[] = [];
    t.asks.filter(Boolean).slice(0, 3).forEach((a, i, arr) => {
      const k = a.indexOf(":");
      const label = k > 0 && k < 40 ? a.slice(0, k + 1) + " " : "";
      const rest = label ? a.slice(k + 1).trim() : a;
      runs.push({ text: `${i + 1}.  ${label}`, options: { fontFace: FB, fontSize: 13, color: B.onyx } });
      runs.push({ text: rest, options: { fontFace: F, fontSize: 13, color: B.onyx, breakLine: i < arr.length - 1 } });
    });
    txt(s, 0.6, 5.58, 12.1, 0.95, runs);
  }

  // ================================================================ 3 PORTFOLIO OVERVIEW (YTD) -- Sandra 2026-10-05
  {
    const y = d.ytd;
    const s = content("Portfolio overview", t.titles.portfolio, "portfolio");
    const range = `${fmtMD(y.start)} – ${fmtMD(y.end)}`;
    // Sandra 2026-10-05: clean split -- Active projects vs Training Delivery.
    const kpi = (yy: number, col: string, label: string, val: number, sub: string) => {
      box(s, 0.33, yy, 3.6, 1.6);
      box(s, 0.58, yy + 0.22, 0.5, 0.07, col, null, false);
      txt(s, 0.53, yy + 0.36, 2.0, 0.3, label, { fontSize: 11.5, color: B.mahogany });
      txt(s, 2.45, yy + 0.2, 1.3, 0.7, String(val), { fontFace: FB, fontSize: 34, align: "right" });
      txt(s, 0.53, yy + 0.95, 3.25, 0.55, sub, { fontSize: 9.5, color: B.taupe });
    };
    kpi(1.55, B.mahogany, `Total projects · since ${fmtMD(y.start)}`, y.total, `${y.completed} completed (${range}) + ${y.active + y.operationalActive + y.notStartedPaused} open today`);
    kpi(3.28, B.hydrate, "Active projects", y.active, `In Progress project work as of ${fmtMD(d.generatedOn)}: the same ${y.active} as the Health and Active Projects slides`);
    kpi(5.02, B.clarify, d.opLabel, y.operationalActive, d.opLabel === "Ongoing" ? "Training Delivery and ongoing containers (e.g. revision buckets), kept open while work comes in" : "Ongoing, session-based training kept open while sessions run — see Training delivery slide");
    // Movement by month
    card(s, 4.15, 1.55, 8.85, 5.07, "Portfolio movement", `Projects started vs. completed per month · ${range}`);
    const labels = y.movement.map((m) => m.label);
    const maxV = Math.max(4, ...y.movement.map((m) => Math.max(m.started, m.completed)));
    addChart(s, pptx.ChartType.line, [
      { name: "Started", labels, values: y.movement.map((m) => m.started) },
      { name: "Completed", labels, values: y.movement.map((m) => m.completed) },
    ], { x: 4.35, y: 2.4, w: 8.45, h: 4.1, chartColors: [B.hydrate, B.calm], lineSize: 2, lineDataSymbol: "circle", lineDataSymbolSize: 7,
      showValue: true, dataLabelPosition: "t", dataLabelFontSize: 9, dataLabelColor: B.mahogany, valAxisMaxVal: maxV + 2, valAxisMinVal: 0,
      valGridLine: { color: B.grid, size: 0.5 }, catAxisLabelFontSize: 10, valAxisLabelFontSize: 9, showLegend: true, legendPos: "b", legendFontSize: 9.5 });
  }

  // ================================================================ 3b WORK MIX & EFFORT ALLOCATION (YTD) + ACTIVE HEALTH / PHASE
  {
    const y = d.ytd;
    const m = y.mix;
    const s = content("Work mix & effort allocation", t.titles.mix, "mix");
    card(s, 0.33, 1.55, 7.85, 5.07, "Estimated hours by Project Type, split by Planning Type",
      `Since ${fmtMD(y.start)} (${fmtMD(y.start)} – ${fmtMD(y.end)}) · ${h0(m.total)} across ${plural(m.projects, "project")}`);
    const PT_COLORS = [B.hydrate, B.protect, B.clarify, B.rewind, B.calm, B.taupe];
    if (m.bars.length) {
      const labels = m.bars.map((b) => `${b.label} · ${m.total ? pct(b.total / m.total) : "0%"}`);
      addChart(s, pptx.ChartType.bar, m.planTypes.map((pt) => ({ name: pt.label, labels, values: m.bars.map((b) => b.parts[pt.label] ?? 0) })),
        { x: 0.45, y: 2.4, w: 7.6, h: 4.1, barDir: "bar", barGrouping: "stacked", barGapWidthPct: 45, chartColors: m.planTypes.map((_, i) => PT_COLORS[i % PT_COLORS.length]),
          catAxisOrientation: "maxMin", valAxisHidden: true, valGridLine: { style: "none" }, catAxisLineShow: false, catAxisLabelFontFace: FB, catAxisLabelFontSize: 11,
          showValue: true, dataLabelFormatCode: '0"h";;;', dataLabelPosition: "ctr", dataLabelFontSize: 9.5, dataLabelColor: B.onyx, showLegend: true, legendPos: "b", legendFontSize: 10 });
    } else txt(s, 0.55, 2.5, 7.3, 0.4, `No scoped hours since ${fmtMD(y.start)}.`, { fontSize: 11, color: B.mahogany });
    // right column: active Health + Phase
    const h = y.activeHealth;
    const HC: Record<string, string> = { "On track": B.calm, "Done on time · close pending": B.hydrate, "Done late · close pending": B.clarify, "At risk": B.protect, "Off track": B.brighten, Overdue: B.renew, "Not started": B.taupe, "Schedule review": B.rewind, "Health unavailable": B.linen };
    const PH = [B.hydrate, B.calm, B.clarify, B.rewind, B.protect, B.repair, B.taupe, B.brighten];
    const mini = (yy: number, title: string, sub: string, items: { label: string; count: number }[], colorOf: (l: string, i: number) => string) => {
      card(s, 8.4, yy, 4.6, 2.45, title, sub);
      const it = items.length ? items : [{ label: "None", count: 1 }];
      addChart(s, pptx.ChartType.doughnut, [{ name: title, labels: it.map((x) => x.label), values: it.map((x) => x.count) }],
        { x: 8.5, y: yy + 0.75, w: 1.6, h: 1.6, holeSize: 60, showLegend: false, showValue: false, showPercent: false, showTitle: false, chartColors: it.map((x, i) => colorOf(x.label, i)), dataBorder: { pt: 1, color: B.white } });
      txt(s, 8.8, yy + 1.33, 1.0, 0.45, String(h.total), { fontFace: FB, fontSize: 16, align: "center" });
      items.slice(0, 5).forEach((x, i) => {
        const ly = yy + 0.8 + i * 0.26;
        box(s, 10.25, ly + 0.07, 0.14, 0.14, colorOf(x.label, i), null, false);
        txt(s, 10.45, ly, 1.85, 0.28, cut(x.label, 26), { fontSize: 9, color: B.mahogany });
        txt(s, 12.25, ly, 0.6, 0.28, String(x.count), { fontFace: FB, fontSize: 9, align: "right" });
      });
      if (items.length > 5) txt(s, 10.45, yy + 0.8 + 5 * 0.26, 2.4, 0.26, `+${items.length - 5} more`, { fontSize: 8.5, color: B.taupe });
    };
    const excl = h.operationalExcluded ? ` · excl. ${h.operationalExcluded} ${d.opLabel === "Ongoing" ? "ongoing" : "Training Delivery"}` : "";
    mini(1.55, "Active project health", `${h.total} In Progress · as of ${fmtMD(d.generatedOn)}${excl}`, h.health, (l) => HC[l] ?? B.linen);
    mini(4.17, "Active project phase", `${h.total} In Progress${excl}`, h.phase, (_l, i) => PH[i % PH.length]);
  }

  // ================================================================ 4 ACTIVE PROJECT HEALTH
  {
    const h = d.health;
    const s = content("Active project health", t.titles.health, "health");
    card(s, 0.33, 1.55, 5.3, 5.07, `Health of ${h.activeCount} active projects`, h.operationalActive ? `As of ${fmtMD(d.generatedOn)} · excludes ${h.operationalActive} ${d.opLabel === "Ongoing" ? "ongoing" : "Training Delivery"} (always “Ongoing”)` : `Current state as of ${fmtMD(d.generatedOn)}`);
    const HC: Record<string, string> = { "On track": B.calm, "Done on time · close pending": B.hydrate, "Done late · close pending": B.clarify, "At risk": B.protect, "Off track": B.brighten, Overdue: B.renew, "Not started": B.taupe, "Schedule review": B.rewind, "Health unavailable": B.linen };
    const bk = h.buckets.length ? h.buckets : [{ label: "None", count: 1 }];
    addChart(s, pptx.ChartType.doughnut, [{ name: "Projects", labels: bk.map((b) => b.label), values: bk.map((b) => b.count) }],
      { x: 0.45, y: 2.4, w: 2.6, h: 2.6, holeSize: 62, showLegend: false, showValue: false, showPercent: false, showTitle: false, chartColors: bk.map((b) => HC[b.label] ?? B.linen), dataBorder: { pt: 1, color: B.white } });
    txt(s, 1.15, 3.3, 1.2, 0.75, [{ text: String(h.activeCount), options: { fontFace: FB, fontSize: 26, breakLine: true } }, { text: "active", options: { fontSize: 11, color: B.mahogany } }], { align: "center" });
    h.buckets.slice(0, 9).forEach((b, i) => {
      const y = 2.45 + i * 0.36;
      box(s, 3.15, y + 0.08, 0.16, 0.16, HC[b.label] ?? B.linen, null, false);
      txt(s, 3.35, y, 1.75, 0.34, b.label, { fontSize: 9, color: B.mahogany });
      txt(s, 4.95, y, 0.6, 0.34, `${b.count} · ${pct(b.count / Math.max(1, h.activeCount))}`, { fontFace: FB, fontSize: 9, align: "right" });
    });
    if (h.closePending) txt(s, 0.53, 5.65, 4.9, 0.8, rich([["Close pending: ", true], [`${plural(h.closePending, "project")} ${h.closePending === 1 ? "is" : "are"} 100% done but still In Progress — ready to mark Completed.`, false]], 10, B.mahogany));
    card(s, 5.85, 1.55, 7.15, 5.07, "Overdue projects", "Past their End Date and not complete", B.renew);
    const ov = h.overdue.slice(0, 6);
    if (ov.length) {
      const rows: Cell[][] = [["Project", "Type", "Planning", "End date", "Days late"], ...ov.map((o) => [cut(o.name, 38), o.type, o.planning, fmtMD(o.date), { text: o.daysLate ? String(o.daysLate) : "Due today", color: B.renew }])];
      table(s, 6.05, 2.4, [3.0, 0.9, 0.95, 0.85, 0.95], rows, 10, 0.34);
      if (h.overdue.length > 6) txt(s, 6.05, 2.4 + 0.34 * 7 + 0.02, 6.6, 0.28, `+${h.overdue.length - 6} more in Tempo`, { fontSize: 9, color: B.taupe });
    } else txt(s, 6.05, 2.5, 6.6, 0.4, "No active project is past its End Date.", { fontSize: 11, color: B.mahogany });
    const dy = 4.85;
    txt(s, 6.05, dy, 6.7, 0.35, `Due this week (${fmtMD(d.thisWeek.start)} – ${fmtMD(d.thisWeek.end)})`, { fontFace: FB, fontSize: 12 });
    const due = h.dueThisWeek.slice(0, 4).map((x) => `${cut(x.name, 44)} — ${fmtMD(x.date)}  ·  ${x.type}`);
    if (h.dueThisWeek.length > 4) due.push(`+${h.dueThisWeek.length - 4} more`);
    txt(s, 6.05, dy + 0.35, 6.7, 1.35, due.length ? bullets(due, 10) : "Nothing due this week.", { fontSize: 10, color: B.mahogany });
  }

  // ================================================================ 4b DELIVERY DRIVERS
  if (t.include.drivers && d.drivers.rows.length) {
    const dr = d.drivers;
    const s = content("Delivery drivers", t.titles.drivers, "drivers");
    const n = Math.min(5, dr.overdueCount);
    const pats: [string, string, string][] = [
      [`${dr.grewCount} of ${n}`, "had tasks added after Start Project", B.renew],
      [plural(dr.tasksAdded, "task"), `added post-baseline across the ${n} (${h0(dr.hoursAdded)})`, B.clarify],
      [String(dr.extRequests), dr.extRequests ? "extension requests filed with a reason" : "extension requests filed — dates were moved directly", B.protect],
      [String(dr.notes), "project notes logged explaining changes", B.taupe],
    ];
    pats.forEach(([big, lab, col], i) => {
      const x = 0.33 + i * 3.19;
      box(s, x, 1.5, 3.04, 1.05);
      box(s, x, 1.5, 0.08, 1.05, col, null, false);
      txt(s, x + 0.25, 1.58, 2.7, 0.5, big, { fontFace: FB, fontSize: 22 });
      txt(s, x + 0.25, 2.08, 2.75, 0.45, lab, { fontSize: 9.5, color: B.mahogany });
    });
    const rows: Cell[][] = [["Project", "Type", "Days late", "What changed (from Tempo history)", "Signal"],
      ...dr.rows.map((r) => [cut(r.name, 36), r.type, { text: r.daysLate ? String(r.daysLate) : "Due today", color: B.renew }, cut(r.what, 175), r.signal])];
    table(s, 0.33, 2.8, [2.75, 0.85, 0.95, 6.62, 1.5], rows, 10, 0.52);
    box(s, 0.33, 6.08, 12.67, 0.62, B.panel, null);
    txt(s, 0.55, 6.15, 12.3, 0.5, rich([["Recommendation: ", true], ["require an extension request (with reason) whenever an End Date passes or tasks are added after Start Project, so the “why” comes from the team, not inferred from edits.", false]], 11));
  }

  // ================================================================ 6 PROJECT PIPELINE
  {
    const pl = d.pipeline;
    const s = content("Project pipeline", t.titles.pipeline, "pipeline");
    const quad = (x: number, y: number, col: string, head: string, items: ProjLine[], cols: string[], colW: number[], row: (p: ProjLine) => Cell[]) => {
      box(s, x, y, 6.25, 2.5);
      box(s, x, y, 6.25, 0.07, col, null, false);
      txt(s, x + 0.2, y + 0.14, 4.5, 0.36, rich([[head + "  ", true, 13], [String(items.length), true, 13, col]], 13));
      if (items.length > 5) txt(s, x + 3.6, y + 0.17, 2.45, 0.3, `Showing 5 of ${items.length}`, { fontSize: 9, color: B.taupe, align: "right" });
      if (items.length) table(s, x + 0.2, y + 0.55, colW, [cols, ...items.slice(0, 5).map(row)], 9.5, 0.29);
      else txt(s, x + 0.2, y + 0.6, 5.8, 0.3, "None.", { fontSize: 10, color: B.taupe });
    };
    quad(0.33, 1.5, B.calm, "Completed last week", pl.completed, ["Project", "Type", "Planning", "Completed"], [3.05, 0.9, 0.95, 0.95], (p) => [cut(p.name, 38), p.type, p.planning, fmtMD(p.date)]);
    quad(6.75, 1.5, B.hydrate, "New intake last week", pl.intake, ["Project", "Type", "Planning", "Status"], [2.95, 0.8, 0.9, 1.2], (p) => [cut(p.name, 36), p.type, p.planning, p.extra ?? ""]);
    quad(0.33, 4.18, B.rewind, "Starting this week (approved)", pl.starting, ["Project", "Type", "Planning", "Start"], [3.05, 0.9, 0.95, 0.95], (p) => [cut(p.name, 38), p.type, p.planning, fmtMD(p.date)]);
    if (pl.awaitingStart.length) txt(s, 0.33 + 3.3, 4.18 + (pl.starting.length > 5 ? 0.42 : 0.17), 2.75, 0.3, `+${pl.awaitingStart.length} awaiting Start Project approval`, { fontSize: 9, color: B.hydrate, align: "right" });
    quad(6.75, 4.18, B.clarify, "Paused", pl.paused, ["Project", "Type", "Days paused", "Expected resume"], [2.6, 0.85, 1.05, 1.35], (p) => [cut(p.name, 32), p.type, p.extra ?? "", { text: p.date, color: p.warn ? B.renew : B.onyx }]);
  }

  // ================================================================ 7 TEAM UTILIZATION (by role)
  {
    const u = d.util;
    const s = content("Team utilization", t.titles.util, "util");
    card(s, 0.33, 1.55, 8.2, 5.07, "Utilization by role · last week, this week, next week",
      // 2026-10-08 (item I): one name for logged ÷ expected everywhere.
      "Last week = logged vs expected (logged ÷ expected) · This & next week = planned (started projects' task estimates ÷ capacity) · red = over 100%");
    const labels = u.roles.map((r) => r.label);
    const maxV = Math.max(1.2, ...u.roles.flatMap((r) => [r.last, r.thisW, r.nextW])) * 1.12;
    const pc: ChartPatch["pointColors"] = [];
    u.roles.forEach((r, i) => { if (r.thisW > 1.005) pc.push({ ser: 1, idx: i, color: B.renew }); if (r.nextW > 1.005) pc.push({ ser: 2, idx: i, color: B.renew }); });
    addChart(s, pptx.ChartType.bar, [
      { name: "Last week · logged vs expected", labels, values: u.roles.map((r) => r.last) },
      { name: "This week · planned", labels, values: u.roles.map((r) => r.thisW) },
      { name: "Next week · planned", labels, values: u.roles.map((r) => r.nextW) },
    ], { x: 0.45, y: 2.4, w: 7.95, h: 4.1, barDir: "col", barGrouping: "clustered", barGapWidthPct: 70, chartColors: [B.calm, B.hydrate, B.nextWeek],
      showValue: true, dataLabelFormatCode: "0%", dataLabelPosition: "outEnd", dataLabelFontSize: 8, dataLabelColor: B.mahogany,
      valAxisLabelFormatCode: "0%", valAxisMaxVal: Math.ceil(maxV * 4) / 4, valAxisMinVal: 0, valAxisMajorUnit: 0.5, valGridLine: { color: B.grid, size: 0.5 },
      catAxisLabelFontSize: 9, valAxisLabelFontSize: 9, showLegend: true, legendPos: "b", legendFontSize: 9.5 }, { pointColors: pc });
    card(s, 8.75, 1.55, 4.25, 5.07, "By role");
    const cell = (v: number): Cell => ({ text: pct(v), color: utilColor(v) });
    table(s, 9.0, 2.1, [1.65, 0.7, 0.7, 0.7], [["Role", "Last wk", "This wk", "Next wk"], ...u.roles.map((r) => [r.label, cell(r.last), cell(r.thisW), cell(r.nextW)])], 9.5, 0.33);
    const ty = 2.1 + 0.33 * (u.roles.length + 1) + 0.15;
    const lines: Run[] = [];
    const over = u.roles.slice(1).filter((r) => r.thisW > 1.005).map((r) => `${r.label.replace(/ \(\d+\)$/, "")} at ${pct(r.thisW)}`);
    if (over.length) {
      lines.push({ text: "This week: ", options: { fontFace: FB, fontSize: 10, color: B.renew } });
      lines.push({ text: `${over.join(", ")}${u.overloaded.length ? ` (${u.overloaded.slice(0, 3).map((p) => `${p.name} ${pct(p.pct)}`).join(", ")})` : ""}.`, options: { fontSize: 10, color: B.mahogany, breakLine: true } });
    }
    const roomRoles = u.roles.slice(1).filter((r) => r.thisW < 0.7).map((r) => `${r.label.replace(/ \(\d+\)$/, "")} at ${pct(r.thisW)}`);
    if (roomRoles.length || u.room.length) {
      lines.push({ text: "Room: ", options: { fontFace: FB, fontSize: 10, color: B.calm } });
      lines.push({ text: `${roomRoles.join(", ")}${roomRoles.length && u.room.length ? "; " : ""}${u.room.length ? `${listNames(u.room.slice(0, 3).map((p) => p.name))} under 50% next week` : ""}.`, options: { fontSize: 10, color: B.mahogany, breakLine: true } });
    }
    const singles = u.roles.slice(1).filter((r) => r.people === 1).map((r) => r.label.replace(/ \(\d+\)$/, ""));
    if (singles.length) {
      lines.push({ text: "Note: ", options: { fontFace: FB, fontSize: 8.5, color: B.taupe } });
      lines.push({ text: `${listNames(singles)} ${singles.length === 1 ? "is" : "are"} one person each, so those bars are individual figures.`, options: { fontSize: 8.5, color: B.taupe } });
    }
    if (lines.length) txt(s, 9.0, ty, 3.75, Math.max(0.6, 6.5 - ty), lines, { paraSpaceBefore: 3 });
  }

  // ================================================================ 7b TRAINING DELIVERY (phase151)
  if (t.include.training) {
    const tr = d.training;
    const s = content("Training delivery", t.titles.training, "training");
    const kpis: [string, string, string, string][] = [
      ["Sessions delivered", String(tr.delivered), `${fmtMD(d.week.start)} – ${fmtMD(d.week.end)} · ${tr.validated} validated`, B.calm],
      ["Hours logged", h0(tr.loggedHours), tr.scopedHours ? `on sessions · ${h0(tr.scopedHours)} scoped for delivered` : "on session tasks last week", B.hydrate],
      ["Scheduled this week", String(tr.thisWeek), `${fmtMD(d.thisWeek.start)} – ${fmtMD(d.thisWeek.end)}`, B.rewind],
      ["Past date, not Done", String(tr.pastNotDone), tr.pastNotDone ? "Needs trainer update" : "All up to date", tr.pastNotDone ? B.renew : B.taupe],
    ];
    kpis.forEach(([lab, val, sub, col], i) => {
      const x = 0.33 + (i % 2) * 2.85, y = 1.55 + Math.floor(i / 2) * 2.0;
      box(s, x, y, 2.7, 1.85);
      box(s, x + 0.25, y + 0.25, 0.5, 0.07, col, null, false);
      txt(s, x + 0.2, y + 0.4, 2.3, 0.32, lab, { fontSize: 11, color: B.mahogany });
      txt(s, x + 0.2, y + 0.72, 2.3, 0.6, val, { fontFace: FB, fontSize: 30, color: i === 3 && tr.pastNotDone ? B.renew : B.onyx });
      txt(s, x + 0.2, y + 1.35, 2.35, 0.42, sub, { fontSize: 9, color: B.taupe });
    });
    box(s, 0.33, 5.62, 5.55, 1.0, B.panel, null);
    txt(s, 0.55, 5.7, 5.15, 0.85, rich([[`${tr.qtdLabel} to date: `, true], [`${plural(tr.qtdDelivered, "session")} delivered. `, false], ["Drill-down of the Training Delivery projects counted in the portfolio. Sessions = tasks with Output Type “Session”; hours count toward utilization.", false, 9.5, B.taupe]], 11));
    card(s, 6.1, 1.55, 6.9, 5.07, "By trainer", "Last week delivered and hours · this week scheduled · past date still open");
    if (tr.trainers.length) {
      const rows: Cell[][] = [["Trainer", "Delivered", "Validated", "Hours", "This wk", "Past date"],
        ...tr.trainers.slice(0, 10).map((r) => [cut(r.name, 30), String(r.delivered), String(r.validated), h0(r.hours), String(r.thisWeek), { text: String(r.pastNotDone), color: r.pastNotDone ? B.renew : B.onyx }])];
      table(s, 6.3, 2.4, [2.45, 0.8, 0.8, 0.7, 0.75, 0.8], rows, 10, 0.33);
      if (tr.trainers.length > 10) txt(s, 6.3, 2.4 + 0.33 * 11 + 0.02, 6.4, 0.28, `+${tr.trainers.length - 10} more in Tempo`, { fontSize: 9, color: B.taupe });
    } else txt(s, 6.3, 2.5, 6.4, 0.4, "No sessions delivered, logged or scheduled for this period yet.", { fontSize: 11, color: B.mahogany });
  }

  // ================================================================ 8 APPENDIX
  if (t.include.appendix) {
    const o = d.overall;
    const s = content("Appendix", t.titles.appendix, "appendix");
    box(s, 0.33, 1.55, 8.0, 5.07);
    const labels = o.rows.map((r) => r.label);
    const lab = [o.rows.map((r) => (r.planned ? `${Math.round((r.planned / (r.planned + r.adHoc)) * 100)}% (${r.planned})` : null)), o.rows.map((r) => (r.adHoc ? `${Math.round((r.adHoc / (r.planned + r.adHoc)) * 100)}% (${r.adHoc})` : null))];
    addChart(s, pptx.ChartType.bar, [{ name: "Planned", labels, values: o.rows.map((r) => r.planned) }, { name: "Ad Hoc", labels, values: o.rows.map((r) => r.adHoc) }],
      { x: 0.5, y: 1.9, w: 7.7, h: 3.9, barDir: "bar", barGrouping: "percentStacked", barGapWidthPct: 55, chartColors: [B.hydrate, B.protect], catAxisOrientation: "maxMin",
        valAxisHidden: true, valGridLine: { style: "none" }, catAxisLineShow: false, catAxisLabelFontFace: FB, catAxisLabelFontSize: 11, showValue: true, dataLabelFontSize: 11,
        showLegend: true, legendPos: "b", legendFontSize: 10 }, { labels: lab, labelColors: [B.white, B.onyx] });
    txt(s, 0.58, 5.95, 7.5, 0.5, `${o.total} projects (excl. Cancelled).${o.untyped ? ` ${plural(o.untyped, "project")} ${o.untyped === 1 ? "has" : "have"} no Project Type set yet.` : ""}`, { fontSize: 9.5, color: B.taupe });
    box(s, 8.55, 1.55, 4.45, 5.07, B.panel, null);
    txt(s, 8.8, 1.75, 4.0, 0.35, "Read-out", { fontFace: FB, fontSize: 14 });
    const ro = o.rows.map((r) => `${r.label}: ${r.planned + r.adHoc} projects (${pct((r.planned + r.adHoc) / Math.max(1, o.total))}); ${r.adHoc} Ad Hoc (${pct(r.adHoc / Math.max(1, r.planned + r.adHoc))}).`);
    txt(s, 8.8, 2.2, 4.0, 4.2, bullets(ro.slice(0, 5), 11));
  }

  // ================================================================ 9 ACTIVE PROJECTS (Sandra 2026-10-13, 2026-10-20)
  // Every active project for the cross-department weekly update. One slide
  // (or more, "(cont.)") per Project Type, ongoing containers last. Each slide:
  // KPI band, then Priority, Project, Category, Planning, Health, Progress,
  // Target completion at 10pt, then a Health legend.
  // Sort (data.ts): Priority > Health > Progress (furthest behind first) > Target.
  if (t.include.activeList && d.activeList.total) {
    const pages = paginateActiveList(d);
    const HC: Record<string, string> = { "On track": B.calm, "Done on time · close pending": B.hydrate, "Done late · close pending": B.clarify, "At risk": B.amberText, "Off track": B.renew, Overdue: B.renew, "Not started": B.taupe, "Schedule review": B.rewind, Ongoing: B.taupe };
    const BAR: Record<string, string> = { ...HC, "At risk": B.protect, "Off track": B.brighten, Ongoing: B.clarify };
    const PC: Record<string, string> = { High: B.renew, Medium: B.amberText, Low: B.calm };
    const GROUP_COLORS = [B.hydrate, B.rewind, B.calm, B.protect, B.repair, B.taupe];
    const groupColor = new Map<string, string>();
    let gi = 0;
    for (const g of d.activeList.groups) groupColor.set(g.label, g.operational ? B.clarify : GROUP_COLORS[gi++ % GROUP_COLORS.length]);
    const X0 = 0.33, W = 12.67, FS = 10;
    const cols: { key: string; label: string; w: number; align?: "left" | "right" | "center" }[] = [
      { key: "priority", label: "Priority", w: 0.85 },
      { key: "name", label: "Project", w: 4.6 },
      { key: "category", label: "Category", w: 2.0 },
      { key: "health", label: "Health", w: 1.75 },
      { key: "progress", label: "Progress", w: 1.15 },
      // Sandra 2026-10-21: Target end = current plan after all approved extensions
      // (what Health is judged on); vs Committed = working days vs the date committed at Start Project.
      { key: "committed", label: "Target end", w: 1.12 },
      { key: "vs", label: "vs Committed", w: 1.2, align: "center" },
    ];
    const colX: Record<string, number> = {};
    { let x = X0; for (const c of cols) { colX[c.key] = x; x += c.w; } }
    const colW = (k: string) => cols.find((c) => c.key === k)!.w;
    const LH = 0.28;
    const al = d.activeList;
    const otherCat = al.categories.find((c) => c.members);
    pages.forEach((pg, pi) => {
      const lines = pg.lines;
      // Sandra 2026-10-20: eyebrow = "Project status" (editable), title = "Active Projects - <Project Type>".
      const s = content(t.titles.activeList || "Project status", `Active Projects - ${pg.operational ? "Ongoing containers" : pg.group}${pg.cont ? " (cont.)" : ""}`);
      // Talk track on EVERY slide: slide 1 opens with the editable summary;
      // each slide then walks its own rows, with the reason behind any
      // Overdue / Off track / At risk project.
      {
        const out: string[] = [];
        if (pi === 0) { const n = notesFor("activeList"); if (n) out.push(n, ""); }
        else out.push(`TALK TRACK (${pg.group}${pg.cont ? ", cont." : ""} · slide ${pi + 1} of ${pages.length})`);
        out.push("HOW TO READ");
        out.push("- Sorted by Priority (High first), then Health (needs attention first), then Progress (furthest behind first), then target date.");
        out.push("- Progress = Actual Progress in Tempo. Red date = past target. Target end = current plan after all approved extensions (Health is judged on it; red = already past). vs Committed = working days Target end is past the date committed at Start Project; — = on time.");
        if (otherCat?.members) out.push(`- "Other" in the category chart = ${otherCat.members.map((m) => `${m.label} (${m.count})`).join(", ")}.`);
        out.push("");
        out.push("ON THIS SLIDE");
        for (const ln of lines) {
          if (ln.kind === "group") { out.push(`${ln.label}${ln.cont ? " (cont.)" : ""} — ${plural(ln.count, "project")}`); continue; }
          const r = ln.row;
          out.push(`- ${r.name}: ${r.priority === "—" ? "no priority set" : `${r.priority} priority`}, ${r.health}, ${r.progress ?? "–"}% done, target ${r.target ? fmtMD(r.target) : "not set"}${r.committed ? `, committed ${fmtMD(r.committed)} (${r.moved > 0 ? `+${r.moved} working days late vs commitment` : r.moved < 0 ? `${Math.abs(r.moved)} working days ahead` : "on commitment"})` : ""}${r.daysLate ? `, ${r.daysLate} days past target` : ""}.${r.why ? ` Why: ${r.why}.` : ""}`);
        }
        s.addNotes(out.join("\n"));
      }
      // Top band on every slide: KPI cards (total + one per Project Type) and
      // the Category doughnut, both excluding ongoing containers.
      // Sandra 2026-10-20: compact KPI cards (label right above the number)
      // across the full width; Category doughnut moved to the top-right
      // corner beside the title, so the list gets the space.
      const BY = 1.42, BH = 0.78;
      {
        const kp: [string, string, string, boolean][] = [["Total active projects", String(al.project), B.mahogany, false]];
        for (const g of al.groups) if (g.rows.length && !g.operational && kp.length < 5) kp.push([g.label, String(g.rows.length), groupColor.get(g.label) ?? B.taupe, g.label === pg.group]);
        const KW = W, gap = 0.15, kw = (KW - gap * (kp.length - 1)) / kp.length;
        kp.forEach(([lab, val, col, current], i) => {
          const x = X0 + i * (kw + gap);
          // Sandra 2026-10-20: cards are white; the Project Type on this slide is
          // highlighted with a light tint of its own colour code.
          box(s, x, BY, kw, BH, current ? tint(col, 0.86) : B.white);
          box(s, x, BY, 0.07, BH, col, null, false);
          txt(s, x + 0.2, BY + 0.07, kw - 0.3, 0.26, lab, { fontSize: 10, color: B.mahogany, valign: "top" });
          txt(s, x + 0.2, BY + 0.31, kw - 0.3, 0.42, val, { fontFace: FB, fontSize: 24, color: B.onyx, valign: "middle" });
        });
        const cw = 5.2, cx = X0 + W - cw, CY = 0.24, CH = 1.06;
        box(s, cx, CY, cw, CH);
        const CAT_COLORS = [B.hydrate, B.calm, B.clarify, B.rewind, B.protect, B.repair, B.brighten, B.taupe];
        const shown: [string, number][] = al.categories.map((c) => [c.label, c.count]);
        if (!shown.length) shown.push(["None", 0]);
        const colOf = (i: number) => (al.categories[i]?.members ? B.linen : CAT_COLORS[i % CAT_COLORS.length]);
        addChart(s, pptx.ChartType.doughnut, [{ name: "Category", labels: shown.map((c) => c[0]), values: shown.map((c) => c[1]) }],
          { x: cx + 0.06, y: CY + 0.05, w: 0.96, h: 0.96, holeSize: 58, showLegend: false, showValue: false, showPercent: false, showTitle: false, chartColors: shown.map((_, i) => colOf(i)), dataBorder: { pt: 1, color: B.white } });
        txt(s, cx + 1.1, CY + 0.04, cw - 1.2, 0.26, "By category · excl. ongoing", { fontFace: FB, fontSize: 9.5, color: B.onyx });
        const lw = (cw - 1.2) / 2;
        shown.forEach(([lab, n], i) => {
          const lx = cx + 1.1 + Math.floor(i / 3) * lw, ly = CY + 0.3 + (i % 3) * 0.24;
          box(s, lx, ly + 0.065, 0.11, 0.11, colOf(i), null, false);
          txt(s, lx + 0.15, ly, lw - 0.45, 0.24, cut(lab, 26), { fontSize: 8, color: B.mahogany, valign: "middle" });
          txt(s, lx + lw - 0.38, ly, 0.33, 0.24, String(n), { fontFace: FB, fontSize: 8.5, align: "right", valign: "middle" });
        });
      }
      // column header
      const HY = BY + BH + 0.15;
      box(s, X0, HY, W, 0.3, B.linen, null, false);
      for (const c of cols) txt(s, colX[c.key] + 0.04, HY, c.w - 0.08, 0.3, c.label, { fontFace: FB, fontSize: FS, color: B.mahogany, valign: "middle", align: c.align ?? "left" });
      const Y0 = HY + 0.32;
      let zebra = 0;
      lines.forEach((ln, li) => {
        const y = Y0 + li * LH;
        if (ln.kind === "group") {
          zebra = 0;
          const col = groupColor.get(ln.label) ?? B.taupe;
          box(s, X0, y + 0.03, W, LH - 0.03, B.panel, null, false);
          box(s, X0, y + 0.03, 0.07, LH - 0.03, col, null, false);
          txt(s, X0 + 0.18, y + 0.02, 10, LH, rich([[ln.label + (ln.cont ? " (cont.)" : ""), true, 11], [`   ${plural(ln.count, "project")}${ln.operational ? "  ·  ongoing work kept open, e.g. Training Delivery" : ""}`, false, FS, B.taupe]], 11), { valign: "middle" });
          return;
        }
        const r = ln.row;
        if (zebra++ % 2) box(s, X0, y, W, LH, B.clinical, null, false);
        const cell = (k: string, text: string | Run[], o: Record<string, unknown> = {}) => txt(s, colX[k] + 0.04, y, colW(k) - 0.08, LH, text, { fontSize: FS, valign: "middle", ...o });
        cell("priority", r.priority === "—" ? "Not set" : r.priority, { fontFace: r.priority === "—" ? F : FB, color: PC[r.priority] ?? B.taupe });
        cell("name", cut(r.name, 62));
        cell("category", cut(r.category, 26), { color: B.mahogany });
        const hLabel = r.health === "Done on time · close pending" ? "Done · close pending" : r.health;
        cell("health", hLabel, { fontFace: FB, color: HC[r.health] ?? B.mahogany, fontSize: hLabel.length > 20 ? 9 : FS });
        // progress bar + %
        const px = colX.progress + 0.06, bw = 0.55;
        box(s, px, y + LH / 2 - 0.05, bw, 0.1, B.grid, null, false);
        if (r.progress != null && r.progress > 0) box(s, px, y + LH / 2 - 0.05, Math.max(0.03, bw * Math.min(100, r.progress) / 100), 0.1, BAR[r.health] ?? B.hydrate, null, false);
        txt(s, px + bw + 0.04, y, 0.55, LH, r.progress != null ? `${r.progress}%` : "–", { fontFace: FB, fontSize: FS, valign: "middle" });
        // Target end (Forecast End) + vs Committed in working days:
        // +N red = later than the original commitment, −N / — green = on or ahead of it.
        cell("committed", r.target ? fmtMD(r.target) : "Not set", { fontFace: FB, color: !r.target ? B.taupe : r.daysLate ? B.renew : B.onyx });
        const vs = !r.committed ? "–" : r.moved > 0 ? `+${r.moved}` : r.moved < 0 ? `−${Math.abs(r.moved)}` : "—";
        cell("vs", vs, { fontFace: FB, align: "center", color: !r.committed ? B.taupe : r.moved > 0 ? B.renew : B.calm });
      });
      // Health legend (Sandra 2026-10-20) + how to read, at the bottom of every slide.
      const LEG: [string, string, string][] = [
        ["On track", BAR["On track"], "within 10 pts of planned progress"],
        ["At risk", BAR["At risk"], "11–20 pts behind"],
        ["Off track", BAR["Off track"], "20+ pts behind"],
        ["Overdue", BAR.Overdue, "past target, not finished"],
        ["Done · close pending", BAR["Done on time · close pending"], "all tasks done, not closed yet"],
      ];
      const legRuns: Run[] = [{ text: "Health:  ", options: { fontFace: FB, fontSize: 8.5, color: B.onyx } }];
      LEG.forEach(([lab, col, def], i) => {
        legRuns.push({ text: "■ ", options: { fontFace: F, fontSize: 9, color: col } });
        legRuns.push({ text: lab, options: { fontFace: FB, fontSize: 8.5, color: B.onyx } });
        legRuns.push({ text: ` ${def}${i < LEG.length - 1 ? "    " : ""}`, options: { fontFace: F, fontSize: 8.5, color: B.taupe } });
      });
      const LY = Y0 + ACTIVE_LINES_PER_PAGE * LH + 0.02;
      txt(s, X0, LY, W, 0.26, legRuns, { valign: "middle" });
      // Sort order, definitions and "Other" categories live in the speaker notes (Sandra 2026-10-20).
    });
  }

  const gen = (await pptx.write({ outputType: "arraybuffer" })) as ArrayBuffer;
  const tpl = await fetch(templateUrl).then((r) => {
    if (!r.ok) throw new Error(`Template not found (${r.status})`);
    return r.arrayBuffer();
  });
  return transplant(gen, tpl, kinds, patches);
}

// ------------------------------------------------------------------ chart XML patches
function esc(s: string) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
export function patchChartXml(xml: string, p: ChartPatch): string {
  let ser = -1;
  // Each <c:ser> has exactly one <c:dLbls> (pptxgenjs writes it when showValue is on);
  // dPt must sit right before dLbls, custom dLbl entries go first inside it.
  // 2026-11-04: only patch dLbls INSIDE a <c:ser>. The chart-level <c:dLbls> after the last
  // series must not get dPt (PowerPoint rejects the file: Oct 26–30 report, red "Next week" bar).
  let inSer = false;
  return xml.replace(/<c:ser>|<\/c:ser>|<c:dLbls>/g, (m) => {
    if (m === "<c:ser>") { ser++; inSer = true; return m; }
    if (m === "</c:ser>") { inSer = false; return m; }
    if (!inSer) return m;
    let pre = "";
    for (const pc of p.pointColors ?? []) if (pc.ser === ser) pre += `<c:dPt><c:idx val="${pc.idx}"/><c:invertIfNegative val="0"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:srgbClr val="${pc.color}"/></a:solidFill></c:spPr></c:dPt>`;
    let inner = "";
    const labels = p.labels?.[ser];
    if (labels) {
      const col = p.labelColors?.[ser] ?? "121212";
      labels.forEach((l, i) => {
        inner += l == null
          ? `<c:dLbl><c:idx val="${i}"/><c:delete val="1"/></c:dLbl>`
          : `<c:dLbl><c:idx val="${i}"/><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr/></a:pPr><a:r><a:rPr lang="en-US" sz="1000" b="0"><a:solidFill><a:srgbClr val="${col}"/></a:solidFill><a:latin typeface="${FB}"/></a:rPr><a:t>${esc(l)}</a:t></a:r></a:p></c:rich></c:tx><c:dLblPos val="ctr"/><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbl>`;
      });
    }
    return `${pre}<c:dLbls>${inner}`;
  });
}

// ------------------------------------------------------------------ transplant into template
function phFor(name: string): string | null {
  switch (name) {
    case "ph-title": return '<p:ph type="title"/>';
    case "ph-eyebrow": return '<p:ph type="body" sz="quarter" idx="10"/>';
    case "ph-ctrTitle": return '<p:ph type="ctrTitle"/>';
    case "ph-subTitle": return '<p:ph type="subTitle" idx="1"/>';
    default: return null;
  }
}
export function placeholderize(xml: string): string {
  return xml.replace(/<p:sp>[\s\S]*?<\/p:sp>/g, (sp) => {
    const m = sp.match(/<p:cNvPr id="\d+" name="([^"]+)"/);
    const ph = m && phFor(m[1]);
    if (!ph) return sp;
    let out = sp.replace(/<p:cNvSpPr txBox="1"\s*\/>/, "<p:cNvSpPr><a:spLocks noGrp=\"1\"/></p:cNvSpPr>").replace(/<p:nvPr\s*\/>|<p:nvPr><\/p:nvPr>/, `<p:nvPr>${ph}</p:nvPr>`);
    // no inherited bullets / indents on the placeholder paragraphs
    out = out.replace(/<a:pPr([^>]*?)\/>/g, '<a:pPr$1 marL="0" indent="0"><a:buNone/></a:pPr>').replace(/<a:pPr([^>]*?[^/])>(?!<a:buNone)/g, '<a:pPr$1><a:buNone/>');
    out = out.replace(/(<a:pPr[^>]*?) marL="0" indent="0"([^>]*?) marL="[^"]*"/g, "$1$2").replace(/(<a:pPr[^>]*?) indent="0"([^>]*?) indent="[^"]*"/g, "$1$2");
    return out;
  });
}

export async function transplant(genBuf: ArrayBuffer, tplBuf: ArrayBuffer, kinds: ("cover" | "content")[], patches: (ChartPatch | null)[]): Promise<Blob> {
  const gen = await JSZip.loadAsync(genBuf);
  const tpl = await JSZip.loadAsync(tplBuf);
  const ct = await tpl.file("[Content_Types].xml")!.async("string");
  let presXml = await tpl.file("ppt/presentation.xml")!.async("string");
  let presRels = await tpl.file("ppt/_rels/presentation.xml.rels")!.async("string");
  // template layouts: find the file names for the two layouts we use
  const layoutFiles = Object.keys(tpl.files).filter((f) => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(f));
  let coverLayout = "", contentLayout = "";
  for (const f of layoutFiles) {
    const x = await tpl.file(f)!.async("string");
    if (/<p:cSld name="Title Slide Plain"/.test(x)) coverLayout = f.split("/").pop()!;
    if (/<p:cSld name="1_Blank"/.test(x)) contentLayout = f.split("/").pop()!;
  }
  if (!coverLayout || !contentLayout) throw new Error("Template layouts not found");

  const overrides: string[] = [];
  const sldIds: string[] = [];
  const slideFiles = Object.keys(gen.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f)).sort((a, b) => +a.match(/(\d+)\.xml$/)![1] - +b.match(/(\d+)\.xml$/)![1]);
  let rid = 1000;
  for (let i = 0; i < slideFiles.length; i++) {
    const f = slideFiles[i];
    const n = f.match(/(\d+)\.xml$/)![1];
    let xml = await gen.file(f)!.async("string");
    xml = placeholderize(xml);
    tpl.file(`ppt/slides/slide${n}.xml`, xml);
    let rels = await gen.file(`ppt/slides/_rels/slide${n}.xml.rels`)!.async("string");
    rels = rels
      .replace(/Target="\.\.\/slideLayouts\/slideLayout\d+\.xml"/, `Target="../slideLayouts/${kinds[i] === "cover" ? coverLayout : contentLayout}"`);
    tpl.file(`ppt/slides/_rels/slide${n}.xml.rels`, rels);
    overrides.push(`<Override PartName="/ppt/slides/slide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`);
    const r = `rId${rid++}`;
    presRels = presRels.replace("</Relationships>", `<Relationship Id="${r}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${n}.xml"/></Relationships>`);
    sldIds.push(`<p:sldId id="${256 + i}" r:id="${r}"/>`);
  }
  // speaker notes: pptxgenjs writes ppt/notesSlides/notesSlideN.xml pointing at
  // ../notesMasters/notesMaster1.xml -- the template ships its own notes master
  // at that same path, so only the notes slides + content types are copied.
  const hasNotesMaster = !!tpl.file("ppt/notesMasters/notesMaster1.xml");
  for (const f of Object.keys(gen.files)) {
    if (gen.files[f].dir || !/^ppt\/notesSlides\//.test(f)) continue;
    if (!hasNotesMaster) continue;
    tpl.file(f, await gen.file(f)!.async("string"));
    if (/^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(f)) overrides.push(`<Override PartName="/${f}" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`);
  }
  if (!hasNotesMaster) {
    for (let i = 0; i < slideFiles.length; i++) {
      const n = slideFiles[i].match(/(\d+)\.xml$/)![1];
      const rp = `ppt/slides/_rels/slide${n}.xml.rels`;
      tpl.file(rp, (await tpl.file(rp)!.async("string")).replace(/<Relationship[^>]*notesSlide[^>]*\/>/g, ""));
    }
  }
  // charts + embedded workbooks
  const chartFiles = Object.keys(gen.files).filter((f) => /^ppt\/charts\/chart\d+\.xml$/.test(f)).sort((a, b) => +a.match(/(\d+)\.xml$/)![1] - +b.match(/(\d+)\.xml$/)![1]);
  for (let i = 0; i < chartFiles.length; i++) {
    const f = chartFiles[i];
    let xml = await gen.file(f)!.async("string");
    const p = patches[i];
    if (p) xml = patchChartXml(xml, p);
    tpl.file(f, xml);
    overrides.push(`<Override PartName="/${f}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`);
  }
  for (const f of Object.keys(gen.files)) {
    if (gen.files[f].dir) continue;
    if (/^ppt\/charts\/_rels\//.test(f) || /^ppt\/embeddings\//.test(f)) tpl.file(f, await gen.file(f)!.async("uint8array"));
  }
  let ct2 = ct.replace("</Types>", `${overrides.join("")}</Types>`);
  if (!/Extension="xlsx"/.test(ct2)) ct2 = ct2.replace("<Override", '<Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/><Override');
  tpl.file("[Content_Types].xml", ct2);
  presXml = presXml.replace(/<p:sldIdLst>[\s\S]*?<\/p:sldIdLst>|<p:sldIdLst\/>/, "");
  presXml = presXml.replace(/<p:sldSz/, `<p:sldIdLst>${sldIds.join("")}</p:sldIdLst><p:sldSz`);
  tpl.file("ppt/presentation.xml", presXml);
  tpl.file("ppt/_rels/presentation.xml.rels", presRels);
  return tpl.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", compression: "DEFLATE" });
}

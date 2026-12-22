// Reports > Team Workload (2026-12-22, Sandra). Rules: lib/teamWorkload.ts.
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronLeft, ChevronRight, Download, FileSpreadsheet, Info, Loader2, Presentation, X } from "lucide-react";
import { createWorkload, first, h0, loadWorkload, monthShort, names, periodsFor, summarize, type Period, type WorkloadData, type WorkloadRow } from "../lib/teamWorkload";
import { tierOf } from "../lib/utilizationBands";
import { MIN_TASKS_FOR_RATE, ON_TIME_TARGET, rateTone } from "../lib/timeliness";
import { toISO } from "../lib/workingDays";
import { formatDate } from "../lib/formatDate";

type SortKey = "name" | "owned" | "handled" | "planned" | "util";
const BAR: Record<string, string> = { unallocated: "#c3c9d2", available: "#8dbb63", healthy: "#3fa67c", high: "#dba62a", full: "#2e75b6", overloaded: "#cf4b42" };
const TIER_FG: Record<string, string> = { unallocated: "#5a6577", available: "#48742a", healthy: "#1a7350", high: "#805d00", full: "#25639c", overloaded: "#b0332c" };
const RATE_FG = { success: "#1a7350", warning: "#805d00", danger: "#b0332c" } as const;
const barColor = (u: number) => BAR[tierOf(u).key] ?? BAR.overloaded;
const tierFg = (u: number) => TIER_FG[tierOf(u).key] ?? TIER_FG.overloaded;

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export default function TeamWorkloadReport() {
  const [data, setData] = useState<WorkloadData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"m" | "q">("m");
  const [key, setKey] = useState<string | null>(null); // null = latest
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const [sort, setSort] = useState<{ k: SortKey; d: 1 | -1 }>({ k: "util", d: -1 });
  const [who, setWho] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const today = toISO(new Date());

  useEffect(() => { loadWorkload().then(setData, (e) => setError(e instanceof Error ? e.message : String(e))); }, []);
  useEffect(() => {
    if (!menu && !who) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setMenu(false); setWho(null); } };
    const out = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(false); };
    document.addEventListener("keydown", esc); document.addEventListener("mousedown", out);
    return () => { document.removeEventListener("keydown", esc); document.removeEventListener("mousedown", out); };
  }, [menu, who]);

  const periods = useMemo(() => (data ? periodsFor(data.start, today) : null), [data, today]);
  const model = useMemo(() => (data ? createWorkload(data, today) : null), [data, today]);
  const list = periods ? (mode === "m" ? periods.months : periods.quarters) : [];
  const at = Math.max(0, key ? list.findIndex((p) => p.key === key) : list.length - 1);
  const period: Period | undefined = list[at];
  const everyone = useMemo(() => (model && period && periods ? model.rowsFor(period, periods.months.map((m) => m.key)) : []), [model, period, periods]);

  if (error) return <div className="card rp-error">Couldn't load the workload data: {error}</div>;
  if (!data || !period || !periods) return <div className="card rp-muted"><Loader2 size={14} className="rp-spin" /> Loading Tempo data…</div>;

  const roles = [...new Set(everyone.map((r) => r.role))].sort();
  const shown = everyone.filter((r) => (!role || r.role === role) && r.person.name.toLowerCase().includes(q.trim().toLowerCase()));
  const val = (r: WorkloadRow) => ({ name: r.person.name, owned: r.owned, handled: r.handled, planned: r.planned, util: r.util })[sort.k];
  const rows = shown.slice().sort((a, b) => (val(a) < val(b) ? -1 : val(a) > val(b) ? 1 : 0) * sort.d || a.person.name.localeCompare(b.person.name));
  const s = summarize(shown, period);
  const cur = who ? everyone.find((r) => r.person.id === who) ?? null : null;
  const qtr = mode === "q";

  function switchMode(m: "m" | "q") {
    if (m === mode || !period || !periods) return;
    const next = m === "q" ? periods.quarters.find((x) => x.months.includes(period.key)) : periods.months.filter((x) => period.months.includes(x.key)).pop();
    setMode(m); setKey(next?.key ?? null);
  }
  const Sort = ({ k, children }: { k: SortKey; children: React.ReactNode }) => (
    <button type="button" onClick={() => setSort(sort.k === k ? { k, d: sort.d === 1 ? -1 : 1 } : { k, d: k === "name" ? 1 : -1 })}>{children}{sort.k === k ? (sort.d < 0 ? " ↓" : " ↑") : ""}</button>
  );
  const ariaSort = (k: SortKey) => (sort.k === k ? (sort.d < 0 ? "descending" : "ascending") : undefined);

  async function exportDeck() {
    setMenu(false); setBusy(true); setError(null);
    try {
      const { buildWorkloadOnePager } = await import("../lib/workloadDeck");
      save(await buildWorkloadOnePager(rows, s, period!, formatDate(today), `${import.meta.env.BASE_URL}report-templates/dermorepubliq-weekly.pptx`), `Team_Workload_${period!.key}.pptx`);
    } catch (e) { alertError(e); } finally { setBusy(false); }
  }
  async function exportExcel() {
    setMenu(false); setBusy(true);
    try {
      const { buildXlsx } = await import("../lib/xlsx");
      const r1 = (n: number) => Math.round(n * 10) / 10;
      save(await buildXlsx([
        {
          name: "People", percent: [9, 15, 25], widths: [28, 24, 10, 10, 10, 12, 12, 12, 12, 12, 14, 12, 12, 12, 11, 10, 14, 12, 12, 12, 14, 12, 12, 13],
          headers: ["Team Member", "Role", "Period", "Projects Owned", "Projects Supported", "Projects Taken Over", "Available Hours", "Planned Hours", "Hours Over (+) or Free (-)", "Planned Utilization", "Level", "Logged Hours", "Logged: Projects", "Logged: Ongoing", "Tasks Done", "On Time %", "Tasks Scored", "Hours Added After Start", "Revisions", "Extensions Approved", "Handled to Date (Owned)", "Completed", "Cancelled", "From Notion", "Logged: Non-Project", "Logged % of Available (to date)"],
          rows: rows.map((r) => [r.person.name, r.role, period!.label, r.owned, r.supported, r.takenOver, r1(r.cap), r1(r.planned), r1(r.over), r.util / 100, tierOf(r.util).label, r1(r.logged), r1(r.loggedProjects), r1(r.loggedOngoing), r.done, r.scored ? r.onTime / r.scored : null, r.scored, r.addedHours, r.revisions, r.extensions, r.handled, r.completed, r.cancelled, r.fromNotion, r1(r.loggedOther), r.loggedPct === null ? null : r.loggedPct / 100]),
        },
        {
          name: "Projects", widths: [28, 12, 52, 14, 12, 12, 14, 14, 34],
          headers: ["Team Member", "Project ID", "Project", "Role", "Type", "Priority", "Planned Hours", "Logged Hours", "Notes"],
          rows: rows.flatMap((r) => r.lines.map((l) => [r.person.name, l.code, l.name, l.role, l.role === "Removed work" ? "" : l.ongoing ? "Ongoing" : "Project", l.priority === "—" ? "" : l.priority, r1(l.planned), r1(l.logged), l.notes.join("; ")])),
        },
        {
          name: "By Month", percent: [3], widths: [28, 12, 16, 18],
          headers: ["Team Member", "Month", "Available Hours", "Planned Utilization"],
          rows: rows.flatMap((r) => r.trend.map((t) => [r.person.name, t.month, r1(t.cap), t.util / 100])),
        },
      ]), `Team_Workload_${period!.key}_details.xlsx`);
    } catch (e) { alertError(e); } finally { setBusy(false); }
  }
  function alertError(e: unknown) { setError(`export: ${e instanceof Error ? e.message : String(e)}`); }

  return (
    <div>
      <style>{CSS}</style>
      <div className="tw-bar">
        <div className="tw-seg" role="group" aria-label="Period type">
          <button type="button" aria-pressed={!qtr} onClick={() => switchMode("m")}>Monthly</button>
          <button type="button" aria-pressed={qtr} onClick={() => switchMode("q")}>Quarterly</button>
        </div>
        <div className="tw-step">
          <button type="button" disabled={at === 0} onClick={() => setKey(list[at - 1].key)} aria-label="Previous period" title={at === 0 ? "Tempo time tracking starts here" : "Previous period"}><ChevronLeft size={16} /></button>
          <strong>{period.label}</strong>
          <button type="button" disabled={at === list.length - 1} onClick={() => setKey(list[at + 1].key)} aria-label="Next period"><ChevronRight size={16} /></button>
        </div>
        <span className="tw-muted">{period.open ? `In progress · hours logged through ${formatDate(today)}` : "Complete"}{period.partial ? ` · from ${monthShort(period.months[0])}, when Tempo tracking started` : ""}{period.months[0] === data.start.slice(0, 7) ? " · first month of time tracking, so logged hours may be incomplete" : ""}</span>
        <div style={{ flex: 1 }} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search team member" aria-label="Search team member" />
        <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Role">
          <option value="">All roles</option>
          {roles.map((r) => <option key={r}>{r}</option>)}
        </select>
        <div style={{ position: "relative" }} ref={menuRef}>
          <button type="button" className="btn-primary" disabled={busy || !rows.length} aria-expanded={menu} onClick={() => setMenu(!menu)} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            {busy ? <Loader2 size={14} className="rp-spin" /> : <Download size={14} />} Export <ChevronDown size={13} />
          </button>
          {menu && (
            <div className="tw-menu">
              <button type="button" onClick={exportDeck}><Presentation size={16} /><span><b>Leadership one-pager</b><br /><span className="tw-muted">PowerPoint: takeaway, chart, and summary</span></span></button>
              <button type="button" onClick={exportExcel}><FileSpreadsheet size={16} /><span><b>Full details</b><br /><span className="tw-muted">Excel: people, projects, and hours</span></span></button>
            </div>
          )}
        </div>
      </div>

      <div className="tw-take">{s.takeaway}</div>

      <div className="tw-cards">
        <Card k="Projects carried" v={String(s.projects + s.ongoing)} s={`${s.projects} project${s.projects === 1 ? "" : "s"} + ${s.ongoing} ongoing`} tip="Started projects the team owned or worked on in this period. Each project counts once, even if several people share it." />
        <Card k="Team planned utilization" v={`${s.util}%`} s={`${h0(s.planned)}h of ${h0(s.cap)}h available`} color={tierFg(s.util)} tip="Planned hours ÷ available hours, the same calculation as the Utilization page (committed work)." />
        <Card k="Over capacity" v={`${s.over.length} of ${shown.length}`} s={s.over.length ? names(s.over.map(first)) : s.spikes.length ? `Monthly peak: ${names(s.spikes.map(first))}` : "Nobody above 100%"} color={s.over.length ? TIER_FG.overloaded : undefined} tip="People whose planned hours are above their available hours for the whole period." />
        <Card k="Hours not planned" v={`${h0(s.free)}h`} s={s.room.length ? `${period.open ? "Has" : "Had"} room: ${names(s.room.slice(0, 3).map(first))}` : s.busy.length ? "Mostly used by work not planned in Tempo" : "Nobody below 60%"} tip="Available hours with nothing planned, across everyone below 100%. Not the same as free time: sessions, meetings and admin are often logged without a plan. Has room = both planned and logged hours below 60%." />
      </div>

      <div className="tw-wrap">
        <table className="tw-t">
          <thead>
            <tr>
              <th className="l" aria-sort={ariaSort("name")}><Sort k="name">Team Member</Sort></th>
              <th aria-sort={ariaSort("owned")} title="Projects this person owned at any point in the period"><Sort k="owned">Projects Owned</Sort></th>
              <th title="Projects owned by someone else that this person had work on">Projects Supported</th>
              <th aria-sort={ariaSort("handled")} title={`Finished projects this person owned up to the end of ${period.label}, including projects from the old Notion tracker. Cancelled projects count here but not as completed.`}><Sort k="handled">Projects Handled to Date</Sort></th>
              <th title="Working hours less holidays and approved time off">Available Hours</th>
              <th aria-sort={ariaSort("planned")}><Sort k="planned">Planned Hours</Sort></th>
              <th className="l" aria-sort={ariaSort("util")}><Sort k="util">Planned Utilization</Sort></th>
              <th className="l">{qtr ? "By Month" : "Last 3 Months"}</th>
              <th title="Confirmed and approved time only. The % compares logged hours with available hours so far.">Logged Hours</th>
              <th title={`Target ${ON_TIME_TARGET}%. Same rules as Productivity › Timeliness, against the current due date.`}>On-Time Tasks</th>
              <th className="l">Main Drivers</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const t = tierOf(r.util);
              return (
                <tr key={r.person.id} onClick={() => setWho(r.person.id)}>
                  <td className="l"><button type="button" className="tw-name" onClick={(e) => { e.stopPropagation(); setWho(r.person.id); }}>{r.person.name}</button><div className="tw-muted">{r.role}</div></td>
                  <td><b>{r.owned}</b></td>
                  <td>{r.supported}</td>
                  <td>{r.handled}{r.cancelled > 0 && <div className="tw-muted">{r.cancelled} cancelled</div>}</td>
                  <td>{h0(r.cap)}h</td>
                  <td><b>{h0(r.planned)}h</b></td>
                  <td className="l">
                    <div className="tw-util"><b style={{ color: tierFg(r.util) }}>{r.util}%</b><span style={{ color: tierFg(r.util) }}>{t.label}</span></div>
                    <div className="tw-track"><div style={{ width: `${Math.min(100, r.util * 0.8)}%`, background: barColor(r.util) }} /><i /></div>
                  </td>
                  <td className="l"><div className="tw-mini">{r.trend.map((m) => (
                    <div key={m.month} title={`${monthShort(m.month)}: ${m.util}% planned`}><span><i style={{ height: Math.max(3, (Math.min(m.util, 120) / 120) * 26), background: barColor(m.util) }} /></span>{monthShort(m.month)}</div>
                  ))}</div></td>
                  <td style={{ whiteSpace: "nowrap" }}>{h0(r.logged)}h{r.loggedPct !== null && <span className="tw-muted"> · {r.loggedPct}%</span>}<div className="tw-muted">{h0(r.loggedOther)}h non-project</div></td>
                  <td>{r.rate === null ? <span className="tw-muted" title={`Fewer than ${MIN_TASKS_FOR_RATE} finished tasks`}>Too few</span> : <b style={{ color: RATE_FG[rateTone(r.rate)] }}>{r.rate}%</b>}</td>
                  <td className="l tw-drv">{r.drivers.slice(0, 2).join(", ") || <span className="tw-muted">Running as planned</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && <div className="tw-empty">No team members match these filters.</div>}
      </div>

      <p className="tw-foot">
        The dark line marks 100% of available hours. The % beside Logged Hours is the share of available hours logged{period.open ? " up to yesterday" : ""}. Select a row to see the projects and hours behind it. A project handed over during the period counts for both owners, but only once in the team total.
        {" "}Projects Handled to Date includes finished projects from the old Notion tracker; those have no planned or logged hours here. Former team members are left out.
      </p>

      {cur && <Drawer r={cur} period={period} onClose={() => setWho(null)} />}
    </div>
  );
}

function Card({ k, v, s, color, tip }: { k: string; v: string; s: string; color?: string; tip: string }) {
  return (
    <div className="tw-card" title={tip}>
      <div className="tw-k">{k} <Info size={12} aria-hidden /></div>
      <div className="tw-v" style={color ? { color } : undefined}>{v}</div>
      <div className="tw-muted">{s}</div>
    </div>
  );
}

function Drawer({ r, period, onClose }: { r: WorkloadRow; period: Period; onClose: () => void }) {
  const diff = Math.round(r.planned) - Math.round(r.cap);
  const mix: [string, number, string][] = [["Projects", r.loggedProjects, "#2e75b6"], ["Ongoing work", r.loggedOngoing, "#7fb0dc"], ["Non-project", r.loggedOther, "#aab4c1"]];
  const why: [string, string][] = [[`${h0(r.addedHours)}h`, "Added after start"], [String(r.revisions), "Sent for revision"], [String(r.extensions), "Extensions approved"], [String(r.takenOver), "Projects taken over"]];
  const dash = (n: number) => (n > 0 && n < 0.5 ? "<1h" : `${h0(n)}h`);
  return createPortal(
    <div className="tw-dr">
      <div className="tw-shade" onClick={onClose} />
      <aside role="dialog" aria-modal="true" aria-label={`Workload details for ${r.person.name}`}>
        <header><div><h2>{r.person.name}</h2><div className="tw-muted">{r.role} · {period.label}</div></div><button type="button" onClick={onClose} aria-label="Close" autoFocus><X size={18} /></button></header>
        <div className="tw-body">
          <div className="tw-gap" style={{ borderLeftColor: barColor(r.util) }}><b>{r.util}% planned · {tierOf(r.util).label}</b><br />{h0(r.planned)}h planned against {h0(r.cap)}h available: {diff > 0 ? `${h0(diff)}h over capacity.` : diff < 0 ? `${h0(-diff)}h not planned.` : "exactly full."}{r.busyUnplanned && <><br />But {r.loggedPct}% of available hours{period.open ? " so far" : ""} were logged, so this is work not planned in Tempo rather than free time.</>}</div>

          <h3>Projects behind the load</h3>
          {r.lines.length ? (
            <table className="tw-t">
              <thead><tr><th className="l">Project</th><th className="l">Role</th><th className="l">Priority</th><th>Planned</th><th>Logged</th></tr></thead>
              <tbody>{r.lines.map((l) => (
                <tr key={l.id}>
                  <td className="l">{l.code ? <Link to={`/projects/${l.id}`} className="tw-link">{l.name}</Link> : l.name}<div className="tw-muted">{[l.code, l.ongoing && "Ongoing", ...l.notes].filter(Boolean).join(" · ")}</div></td>
                  <td className="l">{l.role === "Removed work" ? "—" : l.role}</td><td className="l">{l.priority}</td><td>{dash(l.planned)}</td><td>{dash(l.logged)}</td>
                </tr>))}
              </tbody>
              <tfoot><tr><td className="l" colSpan={3}>Total</td><td>{h0(r.planned)}h</td><td>{h0(r.loggedProjects + r.loggedOngoing)}h</td></tr></tfoot>
            </table>
          ) : <p className="tw-muted">No project work in this period.</p>}

          <h3>Why the load changed</h3>
          <div className="tw-why">{why.map(([v, k]) => <div key={k}><b>{v}</b><span className="tw-muted">{k}</span></div>)}</div>
          {period.from < "2026-10-13" && <p className="tw-muted">Hours added after start are recorded from Oct 8, 2026, and revisions from Oct 13, 2026.</p>}

          <h3>Where logged time went</h3>
          {r.logged > 0 ? (<>
            <div className="tw-mix">{mix.map(([k, h, c]) => <div key={k} style={{ width: `${(h / r.logged) * 100}%`, background: c }} />)}</div>
            <div className="tw-leg">{mix.map(([k, h, c]) => <span key={k}><i style={{ background: c }} />{k} {h0(h)}h</span>)}</div>
          </>) : <p className="tw-muted">No time logged in this period.</p>}

          <h3>Results</h3>
          <p>{r.done} task{r.done === 1 ? "" : "s"} done · {r.rate === null ? "too few to rate on time" : `${r.rate}% on time (target ${ON_TIME_TARGET}%)`}<br /><Link to="/hours-overview?view=timeliness" className="tw-link">Early, late, and extension details in Productivity › Timeliness</Link></p>

          <h3>Projects handled to date</h3>
          <p>{r.handled} owned: {r.completed} completed{r.cancelled ? `, ${r.cancelled} cancelled` : ""}{r.fromNotion ? ` (${r.fromNotion} from Notion)` : ""}. Supported {r.handledSupported} more.</p>
        </div>
      </aside>
    </div>, document.body);
}

const CSS = `
.tw-muted{color:#5a6577;font-size:12px;font-weight:400}
.tw-bar{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:14px}
.tw-bar input,.tw-bar select{font:inherit;font-size:13px;height:34px;padding:0 10px;border:1px solid var(--border);border-radius:7px;background:var(--surface);color:var(--text)}
.tw-seg{display:inline-flex;border:1px solid var(--border);border-radius:7px;overflow:hidden}
.tw-seg button{border:0;font:inherit;font-size:13px;font-weight:600;padding:7px 14px;background:var(--surface);color:var(--text-secondary);cursor:pointer}
.tw-seg button[aria-pressed=true]{background:var(--navy);color:#fff}
.tw-step{display:inline-flex;align-items:center;gap:4px;font-size:14px}
.tw-step strong{min-width:128px;text-align:center}
.tw-step button{display:inline-flex;border:1px solid var(--border);border-radius:7px;background:var(--surface);padding:7px;cursor:pointer;color:var(--text)}
.tw-step button:disabled{opacity:.35;cursor:default}
.tw-menu{position:absolute;right:0;top:calc(100% + 6px);z-index:30;width:290px;background:var(--surface);border:1px solid var(--border);border-radius:10px;box-shadow:0 8px 24px rgba(15,41,66,.14);padding:6px}
.tw-menu button{display:flex;gap:10px;width:100%;text-align:left;border:0;background:none;font:inherit;font-size:13px;color:var(--text);padding:9px 10px;border-radius:7px;cursor:pointer}
.tw-menu button:hover{background:var(--hover-bg)}
.tw-take{background:var(--surface);border:1px solid var(--border);border-left:4px solid var(--accent);border-radius:10px;padding:14px 16px;font-size:15px;font-weight:600;color:var(--navy);line-height:1.5}
.tw-cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:14px 0}
.tw-card{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:14px 16px}
.tw-k{font-size:12.5px;color:var(--text-secondary);display:flex;align-items:center;gap:5px}
.tw-v{font-size:26px;font-weight:600;color:var(--navy);margin:3px 0;font-variant-numeric:tabular-nums}
.tw-wrap{background:var(--surface);border:1px solid var(--border);border-radius:10px;overflow-x:auto}
.tw-t{width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}
.tw-t th,.tw-t td{padding:10px;border-bottom:1px solid var(--border);text-align:right;vertical-align:middle}
.tw-t .l{text-align:left}
.tw-t thead th{font-size:12px;font-weight:600;color:#5a6577;background:#f8fafb;vertical-align:bottom;text-transform:none;letter-spacing:0;white-space:normal}
.tw-t thead button{border:0;background:none;padding:0;font:inherit;color:inherit;cursor:pointer;text-align:inherit}
.tw-wrap tbody tr{cursor:pointer}.tw-wrap tbody tr:hover td{background:#f8fafb}
.tw-wrap tbody tr:last-child td{border-bottom:0}
.tw-name{border:0;background:none;padding:0;font:inherit;font-weight:600;color:var(--accent);cursor:pointer;text-align:left}
.tw-util{display:flex;justify-content:space-between;gap:10px;font-size:12.5px;min-width:130px}
.tw-track{position:relative;height:8px;border-radius:3px;background:var(--hover-bg);margin-top:4px}
.tw-track div{height:8px;border-radius:3px}.tw-track i{position:absolute;left:80%;top:-2px;width:2px;height:12px;background:var(--navy)}
.tw-mini{display:flex;gap:8px;font-size:11px;color:#5a6577}
.tw-mini>div{text-align:center}.tw-mini span{display:flex;align-items:flex-end;height:26px;width:20px;margin:0 auto 2px}
.tw-mini i{display:block;width:100%;border-radius:2px 2px 0 0}
.tw-drv{min-width:150px;max-width:220px;font-size:12.5px}
.tw-empty{padding:24px;text-align:center;color:#5a6577}
.tw-foot{font-size:12px;color:#5a6577;line-height:1.55;max-width:1000px;margin:12px 0}
.tw-shade{position:fixed;inset:0;background:rgba(15,41,66,.25);z-index:150}
.tw-dr aside{position:fixed;top:0;right:0;bottom:0;width:min(620px,94vw);background:var(--surface);box-shadow:-4px 0 16px rgba(0,0,0,.15);z-index:151;display:flex;flex-direction:column;font-size:13.5px}
.tw-dr header{display:flex;justify-content:space-between;padding:18px 22px 14px;border-bottom:1px solid var(--border)}
.tw-dr h2{margin:0;font-size:18px}.tw-dr h3{font-size:14.5px;margin:24px 0 8px;color:var(--navy)}
.tw-dr header button{border:0;background:none;cursor:pointer;color:var(--text);align-self:flex-start;padding:4px}
.tw-body{overflow-y:auto;padding:18px 22px 32px}
.tw-body p{margin:6px 0;line-height:1.55}
.tw-gap{border-left:4px solid;background:#f8fafb;border-radius:8px;padding:12px 14px;line-height:1.55}
.tw-dr .tw-t th,.tw-dr .tw-t td{padding:8px 6px}.tw-t tfoot td{font-weight:600;border-bottom:0}
.tw-link{color:var(--accent);text-decoration:none}.tw-link:hover{text-decoration:underline}
.tw-why{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
.tw-why div{border:1px solid var(--border);border-radius:8px;padding:10px}.tw-why b{display:block;font-size:18px}
.tw-mix{display:flex;height:12px;border-radius:4px;overflow:hidden;background:var(--hover-bg)}
.tw-leg{display:flex;gap:16px;flex-wrap:wrap;margin-top:8px;font-size:12.5px}.tw-leg i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:6px}
@media(max-width:1000px){.tw-cards{grid-template-columns:repeat(2,1fr)}}
`;

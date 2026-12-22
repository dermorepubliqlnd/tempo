import { projectStageOf } from "../lib/projectStage";
import OwnerTransferModal from "../components/OwnerTransferModal";
import { OWNER_TRANSFER_ENABLED, OWNER_TRANSFER_SELECT, OPEN_TRANSFER_STATUSES, ownerTransferErrorText, type OwnerTransferRow } from "../lib/ownerTransfer";
import RebaselineModal from "../components/RebaselineModal";
import { REBASELINE_ENABLED, REBASELINE_SELECT, rebaselineReasonLabel, rebaselineErrorText, type RebaselineRequestRow } from "../lib/rebaseline";
import { useAssigneePicker } from "../components/AssigneePicker";
import Modal from "../components/Modal";
import { useProjectStartDatePrompt } from "../components/ProjectStartDatePrompt";
import { useState, useEffect, useCallback, useRef, Fragment, Children, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Navigate, useNavigate, useParams, useLocation, Link } from "react-router-dom";
import { PauseReviewBanner } from "../components/PauseProjectModals";
import { ArrowLeft, Plus, ChevronLeft, ChevronRight, ChevronDown, Info, AlertTriangle, Link2, Trash2, GripVertical, RefreshCw, Clock, ListPlus, TrendingUp, TrendingDown, Calendar, User, Circle, CheckCircle2, XCircle, Pin, MoreHorizontal, Copy, ArrowUp, ArrowDown, CornerDownRight, Undo2, MessageCircle, Search, X as XIcon } from "lucide-react";
import { supabase } from "../lib/supabaseClient";
import { archiveItem, restoreItem, ARCHIVE_MOVE_NOTE, splitByArchivePermission, blockedDeleteMessage, loggedHoursOnTasks, loggedTimeDeleteWarning } from "../lib/archive";
import { useSession } from "../lib/useSession";
import { useConfirm } from "../lib/useConfirm";
import { friendlyError } from "../lib/prompts";
import { startProjectChecklist, checklistBlocks, type ChecklistGroup } from "../lib/startProjectChecklist";
import { useChecklistDialog } from "../components/ChecklistDialog";
import NotesSidebar from "../components/NotesSidebar";
import { InlineText, InlineNumber, InlineSelect, InlineDate, InlineTextArea } from "../components/InlineCell";
import { CancelTaskDialog } from "../components/CancelTaskDialog";
import ClosedProjectReportPanel from "../components/ClosedProjectReportPanel";
import { formatDate } from "../lib/formatDate";
import { rollupHoursFor, formatHours, type TimeEntryRow } from "../lib/timeTracking";
import { addDays, buildHolidaySet, isWorkingDay, parseLocalDate, toISO, workingDaysBetween, type HolidaySet } from "../lib/workingDays";
import { fullCapacityScenario, capacityBasedScenario, packFullCapacityQueue, FULL_CAPACITY_DAILY_HOURS, type FullCapacityQueueTask } from "../lib/taskScheduling";
import { isR1Project, reviewTasksMissingDependency, isReviewStep, workTypeNameMap, QA_WORK_TYPE, SIGNOFF_WORK_TYPE } from "../lib/taskReadiness";
import { FALLBACK_LIFECYCLE_PHASES, PHASE_COLORS, lifecycleStartIssues, type LifecyclePhase, type ProjectMilestone, type MilestoneDependency } from "../lib/lifecycle";
import { buildForwardSchedule, type SchedTaskRow, type SchedProjectRow, type SchedAvailabilityRow } from "../lib/capacityScheduler";
import { TASK_EFFORT_OPTIONS, TASK_EFFORT_DEFAULT_TONES, TASK_STATUS_GROUPED, statusGroupOf, PROJECT_EFFORT_LEVEL_OPTIONS, PROJECT_PRIORITY_OPTIONS, effortLevelLabel } from "../lib/notionOptions";
// One shared allocation engine for all three utilization surfaces -- this
// snapshot, the Utilization page, and Scoped vs Logged. See
// src/lib/dailyAllocation.ts. Replaces the old utilizationCalc.ts, which
// carried its own (superseded, 5-tier) tierOf and its own holiday-blind
// day-spread.
import {
  createAllocationEngine,
  dailyCapacityHours,
  type AllocationEngine,
  type UtilTaskRow,
  type UtilProjectRow,
  type UtilPersonRow,
} from "../lib/dailyAllocation";
import { bandwidthTier, BANDWIDTH_LEGEND, formatFreeHours, roundFreeHours } from "../lib/utilizationBands";
import { colorForPerson, UNASSIGNED_BAR_COLOR } from "../lib/personColors";
import { WBS_STATUS_META, wbsStatusMetaFor, type WbsStatus } from "../lib/wbsStatus";
import { useUnsavedChangesGuard } from "../lib/useUnsavedChangesGuard";
import UtilPersonFilterButton from "../components/UtilPersonFilterButton";
import AddSessionModal from "../components/AddSessionModal";
import BulkUploadSessionsModal from "../components/BulkUploadSessionsModal";

interface ProjectRow {
  created_at?: string | null;
  lifecycle_version?: number | null; // R2.1: 2 = phases + milestones
  stage?: string | null; // phase178
  id: string;
  name: string;
  owner_id: string | null;
  // phase127k: true from creation until the first Save / "Save and leave".
  is_unsaved?: boolean | null;
  // phase118
  paused_at?: string | null;
  resumed_at?: string | null;
  pause_reason?: string | null;
  pause_expected_resume?: string | null;
  schedule_review_required?: boolean | null;
  // phase149: Operational project (Project Type flag, mirrored by trigger).
  is_operational?: boolean | null;
  is_ongoing_container?: boolean | null;
  start_date: string | null;
  end_date: string | null;
  // phase240 (re-baseline): current baseline end + the initial commitment (V1).
  original_due_date?: string | null;
  committed_end_date?: string | null;
  timelines_locked: boolean;
  phase: string | null;
  status: string | null;
  // Draft / Baseline Locked / Revision in Progress / Changed After
  // Baseline / Closed -- a distinct axis from Phase/Status above (Phase 1
  // migration, 2026-07-28). Drives the status banner and which actions
  // (Lock Baseline / Start Revision / Apply/Discard / Request Closure)
  // show below.
  wbs_status: WbsStatus;
  // Persists whichever mode Save last actually wrote onto the tasks
  // (migration 2026-07-28) -- shown read-back in the header as "Scoping
  // Effort" so a project's officially-saved mode stays visible on return
  // visits, not just whatever this page's own local toggle happens to be
  // set to right now.
  scoping_effort_mode: string | null;
  // 2026-08-26 (Sandra: "before requesting to close, all details are
  // encoded like project status, phase, category, priority, source and
  // complexity"): fetched here purely to gate handleRequestClosure below
  // -- these are otherwise edited on the Projects & Tasks list, not this
  // page.
  category: string | null;
  source_id: string | null;
  planning_type_id: string | null;
  project_type_id: string | null;
  priority: string | null;
  effort_level: string | null;
  description: string | null;
  project_number: number;
  // 2026-09-07 (Sandra: "confirm when the project was actually closed but
  // capture sign off date -- that's when the project was tagged as
  // closed"): two distinct dates, same split as a task's own
  // actual_completion_date (when the work genuinely wrapped, requester-
  // set) vs validated_completion_date (when a manager signed off on it).
  // actual_close_date is that requester-set date, edited inline here like
  // Start date; the Sign Off date itself is NOT a projects column -- it's
  // project_closeouts.closed_at, auto-stamped by decide_wbs_closure the
  // moment an approver actually clicks Approve & Close, fetched separately
  // below (see closeoutClosedAt).
  actual_close_date: string | null;
  // Lessons Learned -- added same day (Sandra: "ask for lesson learned,
  // what worked and what did not work"). Two separate fields (her explicit
  // choice over one combined free-text box) so closed projects can be
  // scanned/mined for recurring themes later, not just re-read one by one.
  lessons_learned_worked: string | null;
  lessons_learned_not_worked: string | null;
  // 2026-09-21 (Sandra: "allow admin permission to re-open projects") --
  // stamped by reopen_wbs_closure (phase52_migration.sql) so a reopened
  // project doesn't silently look identical to one that was never
  // closed -- shown as a small note in the status banner.
  reopened_at: string | null;
  reopened_by: string | null;
}
// 2026-10-22 (Sandra): one module per deliverable; a module's status is read
// from its whole chain (design -> development), never set by hand.
type ModuleStatus = "Not Started" | "In Design" | "In Development" | "Sent back" | "Complete";
const MODULE_STATUS_TONE: Record<ModuleStatus, { fg: string; bg: string; border: string }> = {
  "Not Started": { fg: "#5b6f86", bg: "#f2f5f9", border: "#dbe3ec" },
  "In Design": { fg: "#15803d", bg: "#ecfdf3", border: "#bbe7cb" },
  "In Development": { fg: "#6d28d9", bg: "#f3efff", border: "#d9cdfb" },
  "Sent back": { fg: "#b45309", bg: "#fff7e6", border: "#f3d48b" },
  Complete: { fg: "#0f5132", bg: "#d1f2e0", border: "#9fd9b9" },
};

interface TaskRow {
  id: string;
  revision_count?: number | null;
  // R2.1 (phase183): lifecycle phase group (new projects only).
  wbs_phase?: string | null;
  // phase115: used to default Actual Project Close Date.
  actual_completion_date?: string | null;
  project_id: string;
  parent_task_id: string | null;
  name: string;
  assignee_id: string | null;
  status: string | null;
  start_date: string | null;
  // Per-mode draft Start dates (migration 2026-07-24f). `start_date` above
  // stays the single canonical field the REST of the app reads (Projects &
  // Tasks table, Timeline, Calendar) -- only written by this page's own
  // Save button, same as `current_due_date` always was. Full Effort and
  // Conservative Effort each need their OWN Start now: a dependency's
  // predecessor finishes on a different date under each mode, so a single
  // shared Start could never sit "right after" both at once -- see
  // [[project_capaciq_wbs_planning]] Round 11 for the live bug this fixes.
  start_date_full: string | null;
  start_date_standard: string | null;
  // True while this mode's Start is still "on auto-pilot" -- i.e. still
  // tracking its dependencies' own End dates live, rather than having been
  // deliberately typed by hand. Set true whenever a dependency is added
  // (or a task has no dependencies at all, in which case it's simply
  // unused), and flipped to false the moment the user directly edits that
  // mode's Start date themselves. See the sync effect below (migration
  // 2026-07-24g) -- added because Sandra found that extending a
  // predecessor's Estimated hours moved ITS OWN End date but did nothing
  // to a dependent task's already-set Start, leaving only the warning icon
  // and a manual untick/retick-the-dependency workaround.
  start_full_auto: boolean;
  start_standard_auto: boolean;
  // Phase 19 (2026-08-24): Manual mode's own typed End date -- when set
  // (alongside a Manually-overridden Start), the task's hours are spread
  // evenly across the Start-to-End window instead of a flat 7.5h/day
  // rate. Null means "no End typed yet," same convention as every other
  // optional per-task field here.
  manual_end_date: string | null;
  current_due_date: string;
  estimated_hours: number | null;
  effort: string | null;
  // Phase 12 (2026-08-20): new reporting dimension, admin-configurable via
  // work_types (see WorkTypeOption below). WBS Planning is the only page
  // that can actually set it -- the main Tasks page shows it read-only,
  // same governance split as every other structural field here.
  work_type_id: string | null;
  // Phase 21 (2026-08-24): Materials Output. Sandra: track what kind of
  // material a task produced (admin-configurable via output_types, same
  // pattern as Work Type) and how many units, on every task -- feeds the
  // Portfolio Dashboard's Materials Output card + breakdown chart.
  output_type_id: string | null;
  output_count: number | null;
  // Revived 2026-09-10 alongside the Cancelled status -- see the
  // TaskRow comment in Projects.tsx for the full rationale; same column,
  // same reopen_task-clears-it convention.
  cancellation_reason: string | null;
  is_archived: boolean;
  sort_order: number | null;
}
interface WorkTypeOption {
  id: string;
  name: string;
  is_active: boolean;
  sort_order: number;
  is_fixed_schedule: boolean;
}
interface OutputTypeOption {
  id: string;
  name: string;
  is_active: boolean;
  sort_order: number;
  counts_deliverable?: boolean;
}

// Column resizing (2026-08-24, Sandra: "can we now allow resizing column
// width in the WBS"). Scoped to the 10 single-column (rowSpan=2) headers
// in the task table -- Task/Work Type/Scoped Hours/Spent hrs/
// Effort/Output Type/Output Count/Assignee/Depends on/Changes vs Baseline.
// The 9 date-mode sub-columns (Start/End/Duration x Forecasted/Capacity-
// Based/Theoretical) stay at their fixed widths for now -- they're narrow
// date/number columns that rarely need more room, and resizing them would
// mean juggling per-mode keys for comparatively little benefit; easy to
// add later if Sandra asks. Widths persist in localStorage (this table
// has no "saved views" concept the way Projects/Tasks do, so there's
// nowhere server-side to put per-user column widths yet) so a reload
// doesn't reset someone's preferred layout.
const WBS_TASK_COLUMN_DEFAULTS: Record<string, number> = {
  task: 240,
  work_type: 130,
  effort_hours: 90,
  spent_hrs: 90,
  effort: 90,
  output_type: 140,
  output_count: 90,
  assignee: 150,
  depends_on: 150,
  changes: 190,
  status: 110,
};
const WBS_TASK_COLUMN_ORDER = ["task", "depends_on", "assignee", "status", "work_type", "output_type", "output_count", "effort_hours", "spent_hrs", "effort", "changes"];
const WBS_DATE_COLUMN_WIDTHS = [110, 100, 90, 110, 100, 90]; // Start/End/Duration x Forecasted + Theoretical, fixed
const WBS_COL_WIDTHS_STORAGE_KEY = "capaciq_wbs_task_col_widths";
// WBS UI Refresh 1.5 (2026-10-14, Sandra): column presets, remembered per browser.
type WbsPreset = "essential" | "planning" | "full";
const WBS_PRESET_STORAGE_KEY = "capaciq_wbs_view_preset";
const WBS_PRESETS: WbsPreset[] = ["essential", "planning", "full"];
const WBS_PRESET_LABEL: Record<WbsPreset, string> = { essential: "Essential", planning: "Standard", full: "Full" };
const WBS_PRESET_HINT: Record<WbsPreset, string> = {
  essential: "Task, Depends on, Assignee, Status, Estimated Hours, Forecasted Start and End",
  planning: "Essential plus Work Type, Output Type and Forecasted Duration",
  full: "Every column, including Logged Hours, Effort, Changes vs Baseline and Theoretical dates",
};
const WBS_PRESET_COLS: Record<WbsPreset, string[] | null> = {
  essential: ["task", "depends_on", "assignee", "status", "effort_hours"],
  planning: ["task", "depends_on", "assignee", "status", "work_type", "output_type", "effort_hours"],
  full: null,
};
// Forecasted Start/End/Duration, Theoretical Start/End/Duration
const WBS_PRESET_DATES: Record<WbsPreset, boolean[]> = {
  essential: [true, true, false, false, false, false],
  planning: [true, true, true, false, false, false],
  full: [true, true, true, true, true, true],
};
const TASK_STATUS_PILL_TONE: Record<string, string> = { "Not Started": "neutral", "In Progress": "warning", Done: "success", Cancelled: "danger" };
const WBS_FREEZE_STORAGE_KEY = "capaciq_wbs_freeze_task_col"; // legacy -- read once as a migration fallback
const WBS_FREEZE_COL_STORAGE_KEY = "capaciq_wbs_freeze_col_key";
const WBS_MIN_COL_WIDTH = 50;
const WBS_GUTTER_WIDTH = 42;
interface PersonRow {
  id: string;
  name: string;
  daily_capacity_hours: number;
  is_active: boolean;
  color: string | null;
  reports_to?: string | null;
}
// Phase 2 (2026-07-28): Draft/Baseline/Revision/Final-Scope workflow rows.
// Only the ONE in-progress revision and ONE pending closure request (if
// any) matter to this page -- both are DB-enforced to be unique per
// project (partial unique indexes), so at most one of each ever exists.
interface RevisionRow {
  id: string;
  revision_number: number;
  reason: string;
  status: "in_progress" | "applied" | "discarded";
  started_at: string;
}
// Design spec item 4 (Sandra, 2026-07-29 follow-up, per her reference
// mockup): the task list's Changes/Notes columns compare CURRENT live
// tasks directly against the active Baseline V<n> snapshot -- not the
// latest-applied-revision log (that's still used for the Revision
// Summary panel/legend). project_baseline_tasks already captures
// everything needed for this (parent_task_id/assignee_name/effort/
// depends_on/start+end dates both modes -- confirmed via
// supabase/phase1_migration.sql's ALTER TABLE additions), so no schema
// change was needed.
interface BaselineTaskFull {
  task_id: string;
  estimated_hours: number | null;
  assignee_name: string | null;
  depends_on: string[] | null;
  end_date_full: string | null;
  end_date_standard: string | null;
}
interface RevisionChangeRow {
  id: string;
  revision_id?: string;
  task_id: string;
  task_name: string;
  change_type: string;
  field: string | null;
  previous_value: unknown;
  new_value: unknown;
  changed_at?: string;
}
interface ClosureRequestRow {
  id: string;
  status: "pending" | "approved" | "rejected";
  requested_at: string;
  requested_by: string | null;
}
interface BaselineRequestRow {
  id: string;
  status: "pending" | "approved" | "rejected";
  requested_at: string;
  requested_by: string | null;
}
// 2026-09-08: only the rejected-request fetch needs the decision fields
// (who declined it, when, and why) -- kept as a separate wider type
// rather than adding these to BaselineRequestRow itself, since the
// pending-request fetch above deliberately doesn't select them (nothing
// reads them on a still-pending row).
interface DeclinedBaselineRequestRow extends BaselineRequestRow {
  decided_by: string | null;
  decided_at: string | null;
  decision_reason: string | null;
  decline_reason: string | null;
}

interface ActiveBaselineRow {
  version_number: number;
  captured_at: string;
}
interface AvailabilityRow {
  person_id: string;
  date: string;
  status: "off" | "half_day";
}
interface HolidayRow {
  date: string;
}
// Task dependencies (Finish-to-Start only, v1, same-project only -- see
// migration 2026-07-24e). A task's own Start date STAYS a free, directly
// editable field (Sandra's explicit choice) -- a dependency only drives a
// soft conflict WARNING in the UI when this task's own Start falls on or
// before a predecessor's own End under the currently active mode. It does
// NOT lock or auto-compute Start the way parent-task rollups do.
interface DependencyRow {
  task_id: string;
  depends_on_task_id: string;
}

// Sandra, 2026-07-24: "this is getting complicated ... have a full and
// conservative computation - remove capacity based." Capacity-Based was
// trying to answer two questions at once (how long will this take, AND
// does this person have room) -- splitting those apart is why the
// Utilization panel below now carries the "does this person have room"
// job on its own, and Assignee becomes a normal per-task field again
// (same as the rest of the app), not something tied to a scheduling mode.
type Mode = "full_capacity" | "standard" | "manual";

// Scheduling-engine audit (2026-08-31), Fix 4: a map of PROPOSED Start
// dates (task id -> "YYYY-MM-DD") layered over the stored ones, so a
// hypothetical schedule can be run through the SAME engines the live
// table renders from. `null` = no overrides (the live schedule).
// Scheduling-engine audit (2026-08-31), Fix 8: PostgREST caps an
// unbounded select at 1000 rows and returns the truncated set with no
// error. The cross-project task list and the person_availability /
// holidays lookups this page's schedulers read are all growing tables --
// silently losing rows past row 1000 would quietly corrupt every
// capacity calculation on the page. Page through explicitly instead.
const SUPABASE_PAGE_SIZE = 1000;
async function fetchAllRows<T>(run: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < 100000; from += SUPABASE_PAGE_SIZE) {
    const { data } = await run(from, from + SUPABASE_PAGE_SIZE - 1);
    const rows = (data as T[]) ?? [];
    out.push(...rows);
    if (rows.length < SUPABASE_PAGE_SIZE) break;
  }
  return out;
}

type StartOverrides = Map<string, string> | null;

// One memoization scope for a single set of overrides -- both schedulers
// are lazily built per assignee and cached here, exactly like the two
// separate per-render Maps that preceded this.
interface SchedContext {
  effTasks: SchedTaskRow[];
  parentIds: Set<string>;
  theoTasks: FullCapacityQueueTask[];
  forward: Map<string, ReturnType<typeof buildForwardSchedule>>;
  theoretical: Map<string, ReturnType<typeof packFullCapacityQueue>>;
}
// Phase 21 (2026-08-24): Sandra -- rename "Manual" to "Forecasted"
// everywhere in the UI (it's the committed/planned schedule, not a
// manual-entry concept) and standardize display order to Forecasted,
// Capacity-Based, Full everywhere the 3 scenarios appear together
// (this table's columns, the Utilization snapshot rows, the Gantt
// sections, the Effort Comparison chart). Internal wire values
// ("manual", "standard", "full_capacity") are UNCHANGED -- DB columns,
// scoping_effort_mode, and every RPC still use the old identifiers, this
// is a display-only rename/reorder to avoid any migration on a live
// project store. See [[project_capaciq_forecasted_rename_reorder_color]].
const MODE_LABEL: Record<Mode, string> = {
  full_capacity: "Theoretical",
  // Retired Conservative Effort's flat 4h/day rate (Sandra, 2026-08-21):
  // "standard" keeps its wire value/DB columns (scoping_effort_mode=
  // 'standard', etc. -- zero migration needed, fully backward compatible
  // with every already-saved/locked project) but now means Capacity-
  // Based -- computeEntry's "standard" branch walks each assignee's REAL
  // cross-project task queue via buildForwardSchedule instead of a flat
  // rate. See [[project_capaciq_wbs_capacity_based_mode]].
  standard: "Capacity-Based",
  // Phase 12 (2026-08-21): Sandra -- Full Effort and Capacity-Based are
  // now both READ-ONLY, pure computed references; "Manual" (now labeled
  // "Forecasted", Phase 21) is the only mode where a human date wins.
  // Reuses the exact columns/flag that used to carry Capacity-Based's
  // in-place override (start_date_standard/start_standard_auto, Phase 7)
  // -- zero migration, since Capacity-Based no longer needs a draft
  // Start field of its own now that it can never be overridden.
  // Forecasted mirrors Capacity-Based's live suggestion until the user
  // types a Start themselves, then freezes (same freeze mechanic Phase 7
  // already had, just always-on and living in its own column instead of
  // conditionally inside Capacity-Based's). See
  // [[project_capaciq_phase12_manual_mode_split]].
  manual: "Forecasted",
};
// Phase 21 reorder: Forecasted, Capacity-Based, Full (was Full,
// Capacity-Based, Manual) -- drives column order in the task table,
// Timeline (Gantt) section order, and (via the scenario-key mapping
// below) the Utilization snapshot row order.
// 2026-08-26 (Sandra: "remove the Capacity-Based option, it's just
// added noise -- remove all capacity based related features and
// functions"): "standard" dropped from this array, which drives the
// task table's column groups, the Timeline (Gantt) sections, and the
// Effort Comparison chart -- all three now only ever iterate
// Forecasted/Theoretical. The "standard" Mode value, MODE_LABEL entry,
// and buildChain("standard") computation are left in place rather than
// deleted outright: Capacity-Based has no dedicated persisted columns
// of its own (see the big Phase 12 comment below -- it reads the SAME
// start_date_standard/start_standard_auto fields Forecasted owns), so
// there's no live data path left to break by leaving the plumbing
// present but simply never invoked from the UI. See
// [[project_capaciq_capacity_based_removal]].
const MODES: Mode[] = ["manual", "full_capacity"];

// Phase 21 (2026-08-24): a single small vocabulary ("scenario") that
// both Mode (task table / Gantt) and UtilPreviewMode (Utilization
// snapshot) map onto, so ONE centralized toggle can filter both areas at
// once. Sandra: "select which views he wants to see -- if I only want
// to see forecasted, then scenarios and gantt will only show forecasted
// ones." "Actual" is deliberately NOT a ScenarioKey -- it always stays
// visible in the snapshot as the ground-truth reference row, per
// Sandra's explicit confirmation, and has no Gantt equivalent at all.
type ScenarioKey = "forecasted" | "capacity_based" | "full";
const SCENARIO_ORDER: ScenarioKey[] = ["forecasted", "full"];
const SCENARIO_LABEL: Record<ScenarioKey, string> = {
  forecasted: "Forecasted",
  capacity_based: "Capacity-Based",
  full: "Theoretical",
};
// Colors confirmed with Sandra 2026-08-24: Forecasted green,
// Capacity-Based blue, Full yellow -- a straight 3-way swap of the
// Phase 10 palette (which had Full=blue, Capacity-Based=green,
// Manual=yellow).
const SCENARIO_COLOR: Record<ScenarioKey, string> = {
  forecasted: "#1f9d55", // green
  capacity_based: "#2f6fed", // blue
  full: "#c9971b", // yellow/amber
};
const MODE_TO_SCENARIO: Record<Mode, ScenarioKey> = {
  manual: "forecasted",
  standard: "capacity_based",
  full_capacity: "full",
};
const SCENARIO_TO_MODE: Record<ScenarioKey, Mode> = {
  forecasted: "manual",
  capacity_based: "standard",
  full: "full_capacity",
};

// Phase 9 (2026-08-21): the WBS Utilization-snapshot preview toggle is
// its own, slightly richer set of options than the 2 task-table Modes --
// Sandra: "I want it to show the actual resource utilization, then a
// toggle to preview what it'll look like based on the selected effort
// type... e.g. actual 10%, Capacity-Based 40%, manual 60%." "Actual" is
// today's real committed state (no draft merged in at all). The other
// three preview this project's DRAFT plan blended into that baseline --
// "Capacity-Based" here always uses the pure queue-suggested schedule
// (ignoring any per-task manual overrides, so it answers "what would the
// scheduler pick"), while "Manual" is the override-aware chain (what
// Save will actually persist, including any committed overrides) --
// these two are identical unless at least one task has been overridden.
type UtilPreviewMode = "actual" | "full_capacity" | "standard_suggested" | "standard_committed";
// Phase 21 reorder (2026-08-24): Actual first (always-shown baseline
// reference), then Forecasted/Capacity-Based/Full in the same standard
// order used everywhere else on the page.
const UTIL_PREVIEW_MODES: UtilPreviewMode[] = ["actual", "standard_committed", "full_capacity"];
// Maps each preview mode onto the shared ScenarioKey vocabulary above --
// "actual" has no ScenarioKey (it's not toggle-able, always shown).
const UTIL_MODE_TO_SCENARIO: Partial<Record<UtilPreviewMode, ScenarioKey>> = {
  standard_committed: "forecasted",
  standard_suggested: "capacity_based",
  full_capacity: "full",
};
// Phase 10 (2026-08-21): Sandra -- show all 4 scenarios as simultaneous
// rows per person instead of a tab you switch between, so they can be
// compared at a glance. Labels/colors confirmed with her directly.
// Phase 21 (2026-08-24): "Manual Override" relabeled "Forecasted" to
// match the rename everywhere else.
const UTIL_PREVIEW_LABEL: Record<UtilPreviewMode, string> = {
  actual: "Committed (Approved)",
  full_capacity: "Theoretical",
  standard_suggested: "Capacity-Based",
  standard_committed: "Forecasted",
};
// Consistent identity color per scenario -- used for the snapshot row
// marker AND (for full_capacity/standard_suggested/standard_committed)
// the task table's own Full/Capacity-Based/Forecasted column tint, so
// the same scheduling method always reads as the same color everywhere
// it shows up in the page. Phase 21: pulled from the shared
// SCENARIO_COLOR map instead of its own literal hex values, so there's
// only one place colors are defined.
const UTIL_PREVIEW_COLOR: Record<UtilPreviewMode, string> = {
  actual: "var(--muted)",
  full_capacity: SCENARIO_COLOR.full,
  standard_suggested: SCENARIO_COLOR.capacity_based,
  standard_committed: SCENARIO_COLOR.forecasted,
};

// Phase 3 (2026-07-28): status banner copy/colors for the Draft/Baseline/
// Revision/Final-Scope workflow. Deliberately reuses the app's existing
// --navy/--muted/--warning-text CSS vars rather than inventing new colors.
// WBS_STATUS_META moved to ../lib/wbsStatus (Phase 4, 2026-07-28) so the
// Projects page's WBS Status column can share the exact same labels/colors.

interface ChainEntry {
  start: string;
  end: string;
  durationDays: number;
  rawDays?: number;
  // Phase 7 (2026-08-21, Capacity-Based manual override): set when this
  // entry came from a manually-typed Start date rather than the
  // whole-queue Capacity-Based walk. suggestedStart/suggestedEnd carry
  // what Capacity-Based *would* have picked, purely for a deviation
  // badge -- the override always wins for the actual displayed/saved
  // start/end above.
  isOverridden?: boolean;
  suggestedStart?: string;
  suggestedEnd?: string;
  // phase127f: Forecasted (untouched) only -- the stored "not before"
  // floor the queue started from, and the per-day hours the capacity
  // walk actually placed, for the Start/End tooltips.
  floorStart?: string;
  placement?: { date: string; hours: number }[];
  // Phase 19 (2026-08-24): set only when Manual mode's typed End date is
  // driving the span (rather than the flat 7.5h/day fallback) -- the
  // even-spread rate, purely for display (e.g. "5.0 h/day").
  avgHoursPerDay?: number;
}

const UTIL_WINDOW_DAYS = 28; // 4 weeks, daily view

// WBS planning page -- see project_capaciq_wbs_planning memory for the
// full design history across many rounds. Current shape (2026-07-24,
// round 7 -- Project Name/Owner + freely-editable per-task Start dates):
// - Per task: Estimated hours, Task name, Effort, Assignee, and now Start
//   date are all directly editable and autosave immediately, same
//   convention as the rest of the app.
// - End date is NOT typed -- it's computed from that same task's own
//   Start date, independently per task (no shared day-capacity ledger
//   between tasks -- Sandra confirmed this explicitly: two tasks can
//   freely overlap/run in parallel, the utilization panel below is where
//   over-allocation actually shows up, not a scheduling constraint here).
//   Full Effort uses a flat 7.5h/day rate, Conservative Effort a flat
//   4h/day rate -- both via the same `rateScenario` helper in
//   taskScheduling.ts.
// - A parent task's own Start/End/Est.hrs are all locked, computed from
//   its own sub-tasks (min start / max end / hours sum) -- never typed
//   directly, same rollup convention throughout.
// - The project's own Start date (shown at the top, and kept in sync with
//   `projects.start_date` for the rest of the app) is now DERIVED --
//   auto-pulled from the earliest top-level task's own Start date --
//   rather than being the thing tasks chain from. New tasks still default
//   their own Start to "the day after the previous task ends" purely as a
//   convenient starting point; it's a one-time seed, fully overridable.
// - Project Name and Owner are also directly editable here now. Owner
//   feeds the PM-overhead portion of the utilization heat-map below,
//   using this project's own (derived) Start-to-End span -- so picking an
//   Owner, or extending the schedule by adding tasks, fills in that
//   person's PM-overhead utilization live, before Save.
// - "Save" writes ONE active mode's computed End dates onto every task
//   (Start dates are already live/persisted per-task) and snapshots both
//   modes' numbers into task_planning_snapshots for reporting. Locking
//   timelines is only ever done from the Tasks page's own Lock button.
// - The Utilization snapshot panel (points/tier-based, same formula as
//   the Utilization page) shows a live "what happens if I plan this"
//   preview: every OTHER real task/project in the app counts as
//   committed, but for THIS project it uses whatever the active mode
//   currently computes -- so editing Start/Effort/Assignee/Owner updates
//   the heat-map instantly, before Save.
export default function WbsPlanning() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const { person: me } = useSession();
  // 2026-10-04: project + task notes on the WBS page.
  const [wbsNotes, setWbsNotes] = useState<{ taskId: string | null } | null>(null);
  const [wbsNoteCounts, setWbsNoteCounts] = useState<{ project: number; byTask: Record<string, number> }>({ project: 0, byTask: {} });
  useEffect(() => {
    if (!projectId) return;
    supabase.from("project_notes").select("task_id").eq("project_id", projectId).then(({ data }) => {
      const byTask: Record<string, number> = {};
      ((data as { task_id: string | null }[]) ?? []).forEach((r) => { if (r.task_id) byTask[r.task_id] = (byTask[r.task_id] ?? 0) + 1; });
      setWbsNoteCounts({ project: (data ?? []).length, byTask });
    });
  }, [projectId, wbsNotes]);
  const { confirm, alert, dialog } = useConfirm();
  const { showChecklist, dialog: checklistDialog } = useChecklistDialog();
  const isFullAccess = me?.access_level === "full";

  const [project, setProject] = useState<ProjectRow | null>(null);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [people, setPeople] = useState<PersonRow[]>([]);
  // phase193: Add module dialog (declared up here -- hooks can't follow the early returns below).
  const [moduleDlg, setModuleDlg] = useState<{ name: string; maker: string; dev?: string; busy: boolean; error: string } | null>(null);
  // Layer 1 (2026-10-22, Sandra: "bullet proof" reviews): the owner picks what
  // happens after a task; Tempo adds correctly named, linked review steps.
  // Guard rail (2026-10-21): a task tagged Quality Assurance / Sign-Off must say what it reviews.
  // 2026-10-22 (Sandra): removing the last link from a review / sign-off step asks first.
  // 2026-10-23 (Sandra's mock-up): "Include Analysis & Scoping?" on the first save, then a confirmation card.
  const [scopeAsk, setScopeAsk] = useState<{ resolve: (v: boolean) => void } | null>(null);
  const [scopeToast, setScopeToast] = useState<{ title: string; body: string } | null>(null);
  const [scopeTip, setScopeTip] = useState(false);
  const scopeToastTimer = useRef<number | null>(null);
  const showScopeToast = (t: { title: string; body: string }) => {
    setScopeToast(t);
    if (scopeToastTimer.current) window.clearTimeout(scopeToastTimer.current);
    scopeToastTimer.current = window.setTimeout(() => setScopeToast(null), 7000);
  };
  const [reviewUnlinkDlg, setReviewUnlinkDlg] = useState<{ taskId: string; depId: string; isSignOff: boolean; mode: "relink" | "regular"; choice: string; newWt: string; newOt: string } | null>(null);
  // 2026-10-22 (Sandra): a new Work Type whose outputs don't include the current one asks for the Output Type.
  const [outputPickDlg, setOutputPickDlg] = useState<{ taskId: string; wtId: string; wtName: string; options: { id: string; name: string }[]; choice: string } | null>(null);
  const [reviewLinkDlg, setReviewLinkDlg] = useState<{ taskId: string; patch: Partial<TaskRow>; kind: string; choice: string } | null>(null);
  const [reviewDlg, setReviewDlg] = useState<{ taskId: string; mode: "review" | "review_signoff"; reviewer: string; approver: string; busy: boolean; error: string } | null>(null);
  const assigneePicker = useAssigneePicker(people.filter((p) => p.is_active));
  // phase190b: on ongoing containers, non-owners without Full Access can add
  // tasks for themselves and the people below them in the reporting line.
  // 2026-11-20 (Sandra): "allow everyone for ongoing projects to add tasks for their
  // peers" -- anyone may now add a task for any active person (phase237 tasks_insert),
  // so the add-task picker is no longer narrowed. Kept as a hook for future limits.
  function containerPickOpts(): { allowedIds?: string[]; note?: string } | undefined {
    return undefined;
  }
  const startDatePrompt = useProjectStartDatePrompt();
  // Work Types (Phase 12, 2026-08-20) -- fetched unfiltered (all rows) so
  // an already-assigned but since-deactivated Work Type still resolves to
  // its historical name here; the dropdown itself (below) filters to
  // is_active for NEW picks, same convention as `people`/is_active vs.
  // whatever a task's own historical assignee_id already points to.
  const [workTypes, setWorkTypes] = useState<WorkTypeOption[]>([]);
  const [outputTypes, setOutputTypes] = useState<OutputTypeOption[]>([]);
  // Project Category/Source (2026-09-03, Sandra: "add these 3 new fields
  // in the WBS UI along with name/owner/start date") -- same
  // fetched-unfiltered-but-active-filtered-for-new-picks convention as
  // Work Types/Output Types above, and matches how Projects.tsx already
  // builds its own Category/Source pickers.
  const [projectCategoryOptions, setProjectCategoryOptions] = useState<{ name: string; is_active: boolean }[]>([]);
  const [projectSourceOptions, setProjectSourceOptions] = useState<{ id: string; name: string; is_active: boolean }[]>([]);
  const [projectPlanningTypeOptions, setProjectPlanningTypeOptions] = useState<{ id: string; name: string; is_active: boolean }[]>([]);
  const [projectTypeOptions, setProjectTypeOptions] = useState<{ id: string; name: string; is_active: boolean; is_operational?: boolean; uses_sessions?: boolean }[]>([]);
  // Task Type <-> Output Type conditional mapping (Phase 23, 2026-08-25) --
  // Sandra: "I want the output be conditional based on task type." Filters
  // the Output Type picker below to only what's allowed for the task's
  // current Work Type; falls back to every active Output Type if the task
  // has no Work Type set yet, or if that Work Type has no mapped rows at
  // all, so nothing goes unpickable.
  const [workTypeOutputTypes, setWorkTypeOutputTypes] = useState<{ work_type_id: string; output_type_id: string }[]>([]);
  const [availability, setAvailability] = useState<AvailabilityRow[]>([]);
  const wbsColWidthsRef = useRef<Record<string, number>>(
    (() => {
      try {
        const raw = localStorage.getItem(WBS_COL_WIDTHS_STORAGE_KEY);
        return raw ? (JSON.parse(raw) as Record<string, number>) : {};
      } catch {
        return {};
      }
    })()
  );
  const [wbsColWidthsVersion, setWbsColWidthsVersion] = useState(0);
  // Freeze panes (2026-08-26, Sandra: "allow freezing of panes in the WBS
  // table"; generalized 2026-08-27, Sandra: "can we pin any column, not
  // just Task") -- keeps the gutter + every column up to (and including)
  // the pinned one visible while scrolling right through the many Work
  // Type/Output/date-mode columns, Excel/Notion-style. Only one column
  // can be pinned at a time -- pinning a different column moves the
  // freeze point there (and un-pins whatever was pinned before);
  // clicking the currently-pinned column's own pin again turns freezing
  // off entirely. `null` means nothing is frozen. Persisted like column
  // widths (no server-side "saved views" concept for this page yet).
  const [wbsFreezeColKey, setWbsFreezeColKey] = useState<string | null>(() => {
    try {
      const raw = localStorage.getItem(WBS_FREEZE_COL_STORAGE_KEY);
      if (raw !== null) return raw === "" ? null : raw;
      // Migration fallback: an existing user's old "Task column frozen"
      // boolean pref (defaulted ON) carries forward as the Task column
      // being the pinned one, so nobody's freeze state silently resets.
      const legacyRaw = localStorage.getItem(WBS_FREEZE_STORAGE_KEY);
      return legacyRaw === null || legacyRaw === "1" ? "task" : null;
    } catch {
      return "task";
    }
  });
  function setWbsFreezePoint(colKey: string | null) {
    setWbsFreezeColKey(colKey);
    try {
      localStorage.setItem(WBS_FREEZE_COL_STORAGE_KEY, colKey ?? "");
    } catch {
      // ignore -- private browsing / storage full; preference still works
      // for the rest of the session.
    }
  }
  const [wbsHeaderMenu, setWbsHeaderMenu] = useState<{ x: number; y: number; colKey: string } | null>(null);
  const [focusTaskNameId, setFocusTaskNameId] = useState<string | null>(null);
  useEffect(() => {
    if (!focusTaskNameId) return;
    const timer = window.setTimeout(() => {
      const input = document.querySelector<HTMLInputElement>(`[data-wbs-nav-id="task-name-${focusTaskNameId}"]`);
      if (!input) return;
      input.focus();
      input.select();
      setFocusTaskNameId(null);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [focusTaskNameId, tasks]);
  // Gutter is a fixed 22px; the Task column's own width is whatever
  // wbsColWidth("task") currently resolves to (resizable) -- the frozen
  // Task column's sticky offset must track that live, not a constant.
  const wbsFrozenGutterW = 22;
  const wbsResizeState = useRef<{ key: string; startX: number; startWidth: number } | null>(null);
  // Utilization-snapshot Person column: resizable + always-frozen/sticky
  // (2026-08-26, Sandra: "can we have the ability to resize the person
  // name columns and freeze it too so we can scroll through the dates in
  // case we have a longer timeline") -- long person names get cramped in
  // a fixed 130px column; this lets Sandra widen it per her own
  // preference, persisted like the WBS table's own column widths. The
  // Scenario column and every date column's sticky-offset math below
  // read this live value instead of a hardcoded 130.
  const UTIL_PERSON_COL_STORAGE_KEY = "capaciq_util_person_col_w";
  const [utilPersonColW, setUtilPersonColW] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(UTIL_PERSON_COL_STORAGE_KEY);
      const n = raw ? Number(raw) : NaN;
      return Number.isFinite(n) && n >= 90 ? n : 130;
    } catch {
      return 130;
    }
  });
  // Read by the auto-scroll effect above WITHOUT being one of its
  // dependencies (see that effect's own comment) -- keeps the effect
  // from re-running, and yanking scrollLeft, on every drag frame.
  const utilPersonColWRef = useRef(utilPersonColW);
  useEffect(() => {
    utilPersonColWRef.current = utilPersonColW;
  }, [utilPersonColW]);
  // Bugfix (2026-08-26, Sandra: "still a bug when adjusting the person
  // name column -- the Scenario word moved in between the dates"): the
  // Scenario column's sticky `left` used to be set to the raw
  // utilPersonColW state -- the WIDTH SANDRA ASKED FOR, not necessarily
  // the column's true on-screen width. This table intentionally uses
  // table-layout:auto (see the NOTE above the <table> below -- fixed
  // layout broke Scenario's own width in a different way), and under
  // auto layout a long person name can still force the Person column
  // wider than its declared width/maxWidth even with overflow:hidden,
  // because auto layout's column-width algorithm considers cell content
  // regardless of overflow. Whenever that happened, Scenario's `left`
  // (still just utilPersonColW) fell short of the column's REAL right
  // edge, so Scenario visually overlapped/slid into the date grid --
  // most noticeable while dragging, since that's when Sandra is
  // watching this exact boundary. Fix: measure the Person column's
  // actual rendered width via ResizeObserver and use THAT for
  // Scenario's `left` instead of trusting the declared width blindly.
  //
  // Round 2 bugfix (2026-08-27, Sandra: "date columns are clipped --
  // looks like the Scenario column is too wide"): confirmed live
  // (getBoundingClientRect on the deployed page) that Chrome renders
  // BOTH sticky columns narrower than their declared width under this
  // table's auto layout (Person: declared 183px, real ~170px; Scenario:
  // declared 150px, real ~136px -- the same "Chrome quirk" noted above
  // the <table> below, just milder than the table-layout:fixed version
  // of it). That alone would be harmless -- the non-sticky date <th>s
  // that follow are positioned by ordinary table flow using the REAL
  // column widths regardless. The actual bug was in THIS measurement:
  // `entries[0].contentRect.width` reports the CONTENT-box width (i.e.
  // real width minus the 20px of left+right padding from `.data-table
  // th`), not the border-box width the column is actually painted at --
  // so even a correctly-firing observer would have fed Scenario's
  // `left` a value ~20px too small. Worse, a fresh ResizeObserver
  // attached directly to this sticky <th> was confirmed (live, via
  // devtools) to never fire a single notification -- so in production
  // `utilPersonRenderedW` never left its `useState(utilPersonColW)`
  // initializer at all, meaning Scenario's `left` used the bare
  // DECLARED width (183) instead of the real rendered one (~170), a
  // ~13px gap. Since the date columns start immediately after Scenario
  // in real, un-measured table flow, that 13px gap meant the sticky
  // Scenario column's true painted footprint extended ~13px further
  // right than code assumed -- covering the leading edge of the first
  // date column(s), which is exactly the "date columns clipped" bug:
  // the very first visible date header rendered as "8/04" with its
  // leading "0" painted over by the sticky Scenario overlay.
  //
  // Fix, two parts: (1) observe the <table> element itself, not the
  // sticky <th> -- a plain block-level element ResizeObserver reliably
  // fires for, unlike this sticky table cell -- and re-measure both
  // sticky columns' real getBoundingClientRect().width (border-box,
  // matching what's actually painted) whenever it fires or any
  // width-affecting dependency changes; also measure synchronously on
  // mount so there's a correct value before any observer callback ever
  // runs. (2) Apply the SAME measured-width approach to the Scenario
  // column (utilScenarioRenderedW) instead of leaving it as a bare `150`
  // constant everywhere downstream -- see the auto-scroll effect above,
  // which used to hardcode SCENARIO_COL_W = 150 for its sticky-offset
  // math despite the real column never actually rendering at 150.
  const utilPersonThRef = useRef<HTMLTableCellElement | null>(null);
  const utilScenarioThRef = useRef<HTMLTableCellElement | null>(null);
  const [utilPersonRenderedW, setUtilPersonRenderedW] = useState(utilPersonColW);
  const [utilScenarioRenderedW, setUtilScenarioRenderedW] = useState(150);
  // Round 5 bugfix (2026-08-27): found the REAL reason nothing above
  // ever took effect, in either the ResizeObserver or MutationObserver
  // form -- this whole measurement effect (like the ORIGINAL Person-only
  // version before it) used a plain `useRef` + `useEffect(..., [])`,
  // which only runs ONCE, on this component's very first commit. This
  // component has an early `if (loading) return ...` gate further down
  // (see the comment on the auto-scroll effect above), so on that FIRST
  // commit -- while the project/people data is still being fetched --
  // the whole Utilization snapshot panel, including this <table>, isn't
  // in the DOM at all yet. `utilSnapshotTableRef.current` was therefore
  // ALWAYS null the one time this effect ever ran, so it always hit its
  // `if (!tableEl) return` and never even created an observer -- not a
  // ResizeObserver/MutationObserver reliability problem at all, just a
  // mount-timing one. By the time `loading` flips to false and the real
  // table renders, the `[]`-deps effect never runs again to notice.
  // Fixed for real with a CALLBACK ref instead of useRef: React invokes
  // this the moment the <table> DOM node is actually attached (i.e. on
  // the render where `loading` has become false), which is exactly the
  // "mount" this measurement needs to react to -- and again with `null`
  // on unmount, when cleanup runs.
  const utilSnapshotObserverCleanupRef = useRef<(() => void) | null>(null);
  const utilSnapshotTableCallbackRef = useCallback((node: HTMLTableElement | null) => {
    if (utilSnapshotObserverCleanupRef.current) {
      utilSnapshotObserverCleanupRef.current();
      utilSnapshotObserverCleanupRef.current = null;
    }
    if (!node) return;
    function measure() {
      const personEl = utilPersonThRef.current;
      const scenarioEl = utilScenarioThRef.current;
      // getBoundingClientRect (border-box, actually-painted size) --
      // NOT ResizeObserver's contentRect, which excludes this table's
      // 20px of th/td horizontal padding and would under-report by
      // exactly that much.
      if (personEl) setUtilPersonRenderedW(personEl.getBoundingClientRect().width);
      if (scenarioEl) setUtilScenarioRenderedW(scenarioEl.getBoundingClientRect().width);
    }
    // React attaches child refs (the Person/Scenario <th> ones) before
    // it invokes a parent's ref callback, so utilPersonThRef/
    // utilScenarioThRef are already populated here -- this first
    // measure() runs synchronously against the real, already-laid-out
    // DOM, no extra frame needed.
    measure();
    // MutationObserver, not ResizeObserver: re-measures on the row
    // expand/collapse, scenario-visibility, and person-filter DOM
    // changes that actually alter the real column widths, without
    // depending on any of that state (several pieces of it --
    // expandedUtilPeople/visibleScenarios/utilPersonFilter -- aren't
    // declared until later in this component, so listing them as a dep
    // array here isn't an option anyway).
    const mo = new MutationObserver(measure);
    mo.observe(node, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
    window.addEventListener("resize", measure);
    utilSnapshotObserverCleanupRef.current = () => {
      mo.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  // Read by the auto-scroll effect below WITHOUT being one of its
  // dependencies (same reasoning as utilPersonColWRef above) -- these
  // update on every animation frame the ResizeObserver fires during a
  // Person-column drag, and depending on them directly would re-trigger
  // the scroll-jump bug that ref was already introduced to avoid.
  const utilPersonRenderedWRef = useRef(utilPersonRenderedW);
  useEffect(() => {
    utilPersonRenderedWRef.current = utilPersonRenderedW;
  }, [utilPersonRenderedW]);
  const utilScenarioRenderedWRef = useRef(utilScenarioRenderedW);
  useEffect(() => {
    utilScenarioRenderedWRef.current = utilScenarioRenderedW;
  }, [utilScenarioRenderedW]);
  const utilPersonResizeState = useRef<{ startX: number; startWidth: number; latest: number } | null>(null);
  function startUtilPersonColResize(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    utilPersonResizeState.current = { startX: e.clientX, startWidth: utilPersonColW, latest: utilPersonColW };
    function onMove(ev: MouseEvent) {
      if (!utilPersonResizeState.current) return;
      const delta = ev.clientX - utilPersonResizeState.current.startX;
      const newWidth = Math.max(90, utilPersonResizeState.current.startWidth + delta);
      utilPersonResizeState.current.latest = newWidth;
      setUtilPersonColW(newWidth);
    }
    function onUp() {
      if (utilPersonResizeState.current) {
        try {
          localStorage.setItem(UTIL_PERSON_COL_STORAGE_KEY, String(utilPersonResizeState.current.latest));
        } catch {
          // ignore -- private browsing / storage full, resizing still
          // works for the rest of this session, it just won't persist
        }
      }
      utilPersonResizeState.current = null;
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    }
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }
  const [holidays, setHolidays] = useState<HolidayRow[]>([]);
  // Cross-project data, fetched ONLY for the utilization heat-map -- a
  // person's real workload includes every task/project they're on, not
  // just this one, so the "does this person have room" question can't be
  // answered from this project's own tasks alone.
  const [allTasks, setAllTasks] = useState<UtilTaskRow[]>([]);
  const [allProjects, setAllProjects] = useState<UtilProjectRow[]>([]);
  const [dependencies, setDependencies] = useState<DependencyRow[]>([]);
  // R2.1 L&D lifecycle (phase183, new projects only).
  const [lifecycleVersion, setLifecycleVersion] = useState<number | null>(null);
  const [lifecyclePhases, setLifecyclePhases] = useState<LifecyclePhase[]>(FALLBACK_LIFECYCLE_PHASES);
  const [milestones, setMilestones] = useState<ProjectMilestone[]>([]);
  const [milestoneDeps, setMilestoneDeps] = useState<MilestoneDependency[]>([]);
  const [taskPhaseById, setTaskPhaseById] = useState<Map<string, string | null>>(new Map());
  // phase194: module each task belongs to (set by Add module) + WBS grouping.
  const [taskModuleById, setTaskModuleById] = useState<Map<string, string>>(new Map());
  const [wbsGroupMode, setWbsGroupMode] = useState<"phase" | "module" | null>(null);
  // WBS UI Refresh 1.5: WBS / Timeline view, filters (view-only) and column preset.
  const [wbsView, setWbsView] = useState<"wbs" | "timeline">("wbs");
  const [wbsSearch, setWbsSearch] = useState("");
  const [wbsFilterPhase, setWbsFilterPhase] = useState("");
  const [wbsFilterModule, setWbsFilterModule] = useState("");
  const [wbsFilterStatus, setWbsFilterStatus] = useState("");
  const [wbsFilterAssignee, setWbsFilterAssignee] = useState("");
  const [wbsFilterWorkType, setWbsFilterWorkType] = useState("");
  // 2.0: null = no saved choice yet -> Draft opens on Full (Work Type /
  // Output Type visible before Start Project), anything else on Essential.
  const [wbsPresetChoice, setWbsPresetChoice] = useState<WbsPreset | null>(() => {
    try {
      const v = localStorage.getItem(WBS_PRESET_STORAGE_KEY);
      if (v === "essential" || v === "planning" || v === "full") return v;
    } catch {
      // ignore
    }
    return null;
  });
  function setWbsPreset(p: WbsPreset) {
    setWbsPresetChoice(p);
    try {
      localStorage.setItem(WBS_PRESET_STORAGE_KEY, p);
    } catch {
      // ignore -- still applies for this session
    }
  }
  // WBS UI Refresh 2.0: project details fold behind the summary strip; one Add task menu; phase row menus.
  const [wbsDetailsOpen, setWbsDetailsOpen] = useState(false);
  // One vertical scroll (the page): keep the WBS header row in view by
  // shifting it down while the table passes under the top of the window.
  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const box = document.querySelector<HTMLElement>(".wbs-scroll-box");
      const head = box?.querySelector<HTMLElement>("thead.wbs-float-head");
      if (!box || !head) return;
      const r = box.getBoundingClientRect();
      const h = head.offsetHeight;
      const shift = Math.max(0, Math.min(-r.top, r.height - h - 40));
      head.style.transform = shift > 0 ? `translateY(${Math.round(shift)}px)` : "";
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  // 2026-10-22 (Sandra): after the first save, ask how the plan will be built.
  // 2026-10-22 (Sandra): an empty new-lifecycle plan shows "How do you want to plan this project?" inside the WBS panel.
  const [wbsAddMenu, setWbsAddMenu] = useState<{ x: number; y: number } | null>(null);
  const [wbsPhaseMenu, setWbsPhaseMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  function clearWbsFilters() {
    setWbsSearch("");
    setWbsFilterPhase("");
    setWbsFilterModule("");
    setWbsFilterStatus("");
    setWbsFilterAssignee("");
    setWbsFilterWorkType("");
  }
  // Opening another project starts with no filters, on the WBS tab.
  // ?view=timeline (from the Overview page's Timeline tab) opens the Timeline.
  const wbsLocation = useLocation();
  useEffect(() => {
    clearWbsFilters();
    setWbsView(new URLSearchParams(wbsLocation.search).get("view") === "timeline" ? "timeline" : "wbs");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, wbsLocation.search]);
  // phase187: task descriptions (shown on hover next to the task name).
  const [taskDescById, setTaskDescById] = useState<Map<string, string>>(new Map());
  const [collapsedPhases, setCollapsedPhases] = useState<Set<string>>(new Set());
  const [milestonePicker, setMilestonePicker] = useState<{ milestoneId: string; x: number; y: number } | null>(null);
  const isLifecycle = lifecycleVersion === 2;
  // Sandra, 2026-07-29: Spent Hrs (actual logged time) shown alongside
  // Est. hrs in the WBS task table -- same rollup helper/shape as the
  // main Projects & Tasks page's own Spent Hrs column.
  const [timeEntries, setTimeEntries] = useState<TimeEntryRow[]>([]);
  const [depPickerOpenFor, setDepPickerOpenFor] = useState<string | null>(null);
  // Grip-handle drag reorder (Sandra, 2026-07-28): constrained to siblings
  // -- a top-level task can only reorder among other top-level tasks, a
  // sub-task only among its own parent's other sub-tasks. Purely visual
  // (sort_order) -- does NOT touch Start/End dates on its own; pair with
  // the Refresh dates button below to re-seed dates from the new order.
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dragOverTaskId, setDragOverTaskId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Phase 21 (2026-08-24): Sandra -- "when saving there should no longer
  // be an option to choose which effort will be used, it will always
  // capture the planned one." Save (and Baseline/Closure requests) now
  // always operate on Forecasted ("manual" wire value) -- the mode where
  // a real committed date can be typed, i.e. the actual plan. This used
  // to be a user-facing picker (setActiveMode via InlineSelect); the
  // picker is removed and this is now a fixed constant, not state.
  const activeMode: Mode = "manual";
  // Separate from `activeMode` (Sandra, 2026-07-28: split the old shared
  // toggle apart) -- this one only drives the Utilization snapshot
  // preview below; `activeMode` is now purely "which mode Save/Scoping
  // Effort points at." Both Gantts render always, unconditionally, so
  // neither state drives Gantt selection anymore.
  // Phase 10: no longer a single selected preview -- all 4 scenarios
  // render simultaneously as rows now, see effectiveForMode below.
  const [saving, setSaving] = useState(false);
  // Most WBS users do not need the bandwidth diagnostic by default.
  // Keep it opt-in while preserving the existing calculation and controls
  // when someone explicitly opens it.
  const [showAvailableBandwidth, setShowAvailableBandwidth] = useState(false);
  const [utilWindowOffset, setUtilWindowOffset] = useState(0); // in units of UTIL_WINDOW_DAYS blocks
  // Auto-scroll-to-today (2026-08-25): Sandra reported losing sight of a
  // date column in this panel between two browser zoom levels. The date
  // range itself is pure math (anchor + offset), unaffected by zoom -- but
  // the panel's horizontal scroll container previously always opened at
  // scrollLeft 0 (the window's leftmost date), so at a narrower effective
  // width today's column (or any column past the fold) could sit out of
  // view with no indication anything was scrollable. This ref+effect
  // scrolls today into view whenever it's in the currently-displayed
  // window, regardless of viewport width/zoom -- a global fix rather than
  // a zoom-specific one, since zoom can't reliably be detected or tested.
  const utilSnapshotScrollRef = useRef<HTMLDivElement>(null);

  // Phase 11 (2026-08-21): Sandra's snapshot display controls -- reuse
  // the exact same computed points/capacity/tier everywhere below, these
  // three only decide what's shown and to whom, never how it's computed.
  // phase127h: scratch holder for the current Available-bandwidth row's totals (render-time only).
  const rowTotals = useRef<{ free: number; over: number }>({ free: 0, over: 0 });
  // 2026-09-03 (Sandra: hour text like "10.3h/7.5h" was being truncated
  // unreadably in the snapshot's day columns): widen the day columns
  // only while Hours is actually shown -- 40px comfortably fits the
  // percentage alone, but not ~10 characters of hours text too. See the
  // matching <td>/<th> comments below.
  //
  // First pass used 56px and it STILL clipped -- measured live: the
  // widest real hour string ("10.3h/7.5h" @ 8.5px font) needs ~40px of
  // content width, but this table's default .data-table td padding is
  // 10px each side (20px total), so a 56px cell only left ~36px to work
  // with. Fixed two ways together: a slightly wider column (50px) AND an
  // explicit tight padding override on these specific cells (see below)
  // instead of inheriting the table's normal padding, which is sized for
  // much wider columns elsewhere in the app.
  // phase127h: free-hours cells ("−10.5h" worst case) need a fixed width.
  const utilDayColW = 48;
  const utilDayColPadding = "1px 2px";
  // Phase 21 (2026-08-24): replaces the single Full-Effort-only toggle
  // with the centralized 3-scenario checkbox set -- same state now
  // drives BOTH the Utilization snapshot rows below and the Timeline
  // (Gantt) sections further down the page. Defaults to all 3 visible
  // (unchanged default behavior).
  const [visibleScenarios, setVisibleScenarios] = useState<Set<ScenarioKey>>(new Set(SCENARIO_ORDER));
  // null = no filter applied yet (show everyone) -- once the user picks
  // from the popover this becomes an explicit allow-list.
  const [utilPersonFilter, setUtilPersonFilter] = useState<Set<string> | null>(null);
  const [utilPersonFilterOpen, setUtilPersonFilterOpen] = useState(false);
  const [utilPersonSearch, setUtilPersonSearch] = useState("");
  // Collapsed by default per person -- "View scenarios" expands one at a
  // time so a big roster doesn't render as one giant always-open table.
  const [expandedUtilPeople, setExpandedUtilPeople] = useState<Set<string>>(new Set());

  // Phase 2/3 workflow state.
  const [activeRevision, setActiveRevision] = useState<RevisionRow | null>(null);
  const [pendingClosure, setPendingClosure] = useState<ClosureRequestRow | null>(null);
  const [closureFormOpen, setClosureFormOpen] = useState(false);
  // 2026-12-04 (Sandra): one "Request" button with Re-baseline / Close Project.
  const [requestMenuOpen, setRequestMenuOpen] = useState(false);
  // 2026-09-07 (Sandra: Sign Off Date) -- project_closeouts.closed_at,
  // fetched in loadAll above. null until wbs_status is actually 'closed'.
  const [closeoutClosedAt, setCloseoutClosedAt] = useState<string | null>(null);
  // Phase 6 (2026-08-21): Baseline Approval workflow, replacing the manual
  // Start Revision / Apply Revision / Discard Revision cycle -- see
  // [[project_capaciq_phase6_baseline_approval]]. One request type covers
  // both the first-ever Lock Baseline (from Draft) and any later
  // re-baseline (from Baseline Locked / Changed After Baseline).
  const [pendingBaselineRequest, setPendingBaselineRequest] = useState<BaselineRequestRow | null>(null);
  // 2026-09-08 (Sandra: WBS status + reason when a Start Project request
  // is declined) -- see the fetch's own comment in loadAll for why this
  // is a separate query/state from pendingBaselineRequest rather than
  // just widening that one's select.
  const [declinedBaselineRequest, setDeclinedBaselineRequest] = useState<DeclinedBaselineRequestRow | null>(null);
  // Predefined decline-reason list (Site Settings-managed, mirrors
  // Time Logging Reasons) -- active names only, in display order.
  // Site-wide, not project-scoped, so fetched once on mount rather than
  // as part of loadAll's per-project Promise.all.
  const [declineReasonOptions, setDeclineReasonOptions] = useState<string[]>([]);
  useEffect(() => {
    supabase
      .from("baseline_decline_reasons")
      .select("name")
      .eq("is_active", true)
      .order("sort_order")
      .then(({ data }) => setDeclineReasonOptions(((data as { name: string }[]) ?? []).map((r) => r.name)));
  }, []);
  // 2026-09-10 (Cancelled task status revived) -- same site-wide,
  // fetched-once-on-mount pattern as declineReasonOptions above.
  const [cancellationReasonOptions, setCancellationReasonOptions] = useState<string[]>([]);
  useEffect(() => {
    supabase
      .from("task_cancellation_reasons")
      .select("name")
      .eq("is_active", true)
      .order("sort_order")
      .then(({ data }) => setCancellationReasonOptions(((data as { name: string }[]) ?? []).map((r) => r.name)));
  }, []);
  const [cancelTaskDialogOpen, setCancelTaskDialogOpen] = useState<{ taskId: string; label: string } | null>(null);
  // Reject-dialog state (Sandra: "always put notes as optional then
  // require if others is selected") -- a small custom modal instead of
  // the plain ConfirmDialog since this needs real form fields, not just
  // a yes/no. Opened by the Reject button below instead of immediately
  // calling handleDecideBaselineRequest(false).
  const [rejectDialogOpen, setRejectDialogOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectNotes, setRejectNotes] = useState("");
  // Session-staged edits (Phase 6): every field commit now merges into
  // these maps instead of writing to Supabase immediately -- Save (below)
  // is what actually flushes them. `hasUnsavedChanges` drives both the
  // Save button's own affordance and useUnsavedChangesGuard's
  // leave-without-saving prompt.
  const pendingTaskPatches = useRef<Map<string, Partial<TaskRow>>>(new Map());
  const pendingProjectPatch = useRef<Partial<ProjectRow>>({});
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  // Phase 5 (2026-07-28): shown next to the status banner so it's clear
  // which baseline version Compare-with-Baseline/variance are measuring
  // against, e.g. after a re-baseline event.
  const [activeBaseline, setActiveBaseline] = useState<ActiveBaselineRow | null>(null);
  // phase240 (Sandra 2026-12-04): Re-baseline (V2, V3 ...) -- latest request.
  const [rebaselineReq, setRebaselineReq] = useState<RebaselineRequestRow | null>(null);
  const [rebaselineOpen, setRebaselineOpen] = useState(false);
  // phase242 (Sandra 2026-12-04): ownership transfer -- the open transfer, if any.
  const [ownerTransfer, setOwnerTransfer] = useState<OwnerTransferRow | null>(null);
  const [ownerTransferOpen, setOwnerTransferOpen] = useState(false);
  const [workflowBusy, setWorkflowBusy] = useState(false);
  // Actions menu (2026-08-27, Sandra: "is it possible to remove the
  // request for baseline approval at the top? can we just add an
  // action button instead and from there pick Re-Baseline and Close
  // project") -- consolidates the top status banner's separate
  // workflow buttons (previously just the single Request/Re-baseline
  // Approval button) plus the bottom status bar's Close Project button
  // into one menu, so there's a single place to look for "what can I
  // do to this project's workflow right now" instead of buttons
  // scattered across two banners. Same handlers, same visibility
  // conditions as before -- placement/consolidation only, not a
  // behavior change.
  const [wbsActionsMenuOpen, setWbsActionsMenuOpen] = useState(false);
  const [rowActionsMenu, setRowActionsMenu] = useState<{ taskId: string; x: number; y: number } | null>(null);
  const [moveParentTaskId, setMoveParentTaskId] = useState<string | null>(null);
  const [lastDeletedTask, setLastDeletedTask] = useState<{ id: string; name: string } | null>(null);
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(new Set());
  // A filter change clears the selection so bulk actions never hit rows you can't see.
  useEffect(() => {
    setSelectedTaskIds((prev) => (prev.size ? new Set() : prev));
  }, [wbsSearch, wbsFilterPhase, wbsFilterModule, wbsFilterStatus, wbsFilterAssignee, wbsFilterWorkType]);
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  const [bulkCancelOpen, setBulkCancelOpen] = useState(false);
  // 2026-10-04: Esc closes the row "⋯" menu and the Move / Bulk Move /
  // Bulk Cancel dialogs.
  useEffect(() => {
    if (!rowActionsMenu && !moveParentTaskId && !bulkMoveOpen && !bulkCancelOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setRowActionsMenu(null);
      setMoveParentTaskId(null);
      setBulkMoveOpen(false);
      setBulkCancelOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rowActionsMenu, moveParentTaskId, bulkMoveOpen, bulkCancelOpen]);
  const [bulkCancelReason, setBulkCancelReason] = useState("");
  const lastSelectedTaskRef = useRef<string | null>(null);
  const wbsShownTaskIdsRef = useRef<string[]>([]);
  // Shift+click a checkbox selects every task between it and the last one clicked.
  function selectTaskWithModifiers(taskId: string, e: React.MouseEvent) {
    const from = lastSelectedTaskRef.current;
    if (e.shiftKey && from) {
      const keys = wbsShownTaskIdsRef.current;
      const a = keys.indexOf(from);
      const b = keys.indexOf(taskId);
      if (a !== -1 && b !== -1) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        const select = !selectedTaskIds.has(taskId) || selectedTaskIds.has(from);
        setSelectedTaskIds((prev) => {
          const next = new Set(prev);
          keys.slice(lo, hi + 1).forEach((k) => (select ? next.add(k) : next.delete(k)));
          return next;
        });
        lastSelectedTaskRef.current = taskId;
        return;
      }
    }
    lastSelectedTaskRef.current = taskId;
    toggleTaskSelected(taskId);
  }
  function toggleTaskSelected(taskId: string) {
    setSelectedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }
  function clearTaskSelection() {
    setSelectedTaskIds(new Set());
  }
  useEffect(() => {
    if (!lastDeletedTask) return;
    const timer = window.setTimeout(() => setLastDeletedTask(null), 7000);
    return () => window.clearTimeout(timer);
  }, [lastDeletedTask]);
  // 2026-09-21 (Sandra: on the closed-project merged view, "[the WBS
  // table + Gantt] should be expandable if ever we just want to see
  // details" -- collapsed by default for closed projects (the Baseline
  // vs Final report above is the primary thing to look at once a
  // project is done); irrelevant for non-closed projects, which always
  // show this section per its own `wbs_status !== "closed"` check below.
  const [wbsDetailsExpanded, setWbsDetailsExpanded] = useState(false);
  const [revisionHistory, setRevisionHistory] = useState<RevisionRow[]>([]);
  const [revisionChangesById, setRevisionChangesById] = useState<Record<string, RevisionChangeRow[]>>({});
  const [expandedRevisionId, setExpandedRevisionId] = useState<string | null>(null);
  // Start Date change requests (2026-08-26) -- removed 2026-08-27 per
  // Sandra: "We will not change start date in task level individually.
  // The start date can only be changed in re-baselines." The per-task
  // request+approval UI (RequestStartDateModal, the clock-icon pin, and
  // the sidebar history panel) is gone; `enforce_start_date_lock` and the
  // `extension_requests` rows/RPC branch for request_type='start_date'
  // are left in place in Postgres (unused, not dropped) -- the DB lock on
  // start_date_standard once baseline is locked remains the safety net,
  // it's just no longer escapable from the UI. Start dates now change
  // only via Re-baseline.
  // Design spec item 7 (Sandra, 2026-07-29): task-list Changes/Notes
  // columns and the Revision Summary panel both read from the SAME
  // latest-applied-revision's change log (decision #1 in
  // [[project_capaciq_wbs_ui_redesign_plan]]: reuse the already-existing
  // per-revision project_revision_changes diff, latest revision only --
  // not new per-field diff-scoring against the original baseline).
  const [latestRevisionChanges, setLatestRevisionChanges] = useState<RevisionChangeRow[]>([]);
  // Sandra, 2026-07-29: "task 5 has been added in v4... I made changes
  // to the hours in v10... isn't the increase supposed to show?" --
  // taskBaselineDiff() below used to stop at "New task" forever for any
  // task added after the baseline, because there's no baseline row to
  // diff its hours against. That silently hid every real edit made to
  // that task in later revisions. This holds the FULL change history
  // (all revisions, not just the last-5 preload used by Revision
  // History) grouped by task_id, so taskBaselineDiff can check "has
  // anything actually changed on this task SINCE it was added" and
  // surface that instead of a stale "New task" tag.
  const [changesByTaskId, setChangesByTaskId] = useState<Record<string, RevisionChangeRow[]>>({});
  const [baselineTasksById, setBaselineTasksById] = useState<Record<string, BaselineTaskFull>>({});

  // R2.1: loaded separately and tolerant of errors, so the page still works
  // if phase183 hasn't been run yet (everything then behaves as before).
  async function loadLifecycle(taskIds: string[]) {
    const { data: lv, error: lvErr } = await supabase.from("projects").select("lifecycle_version").eq("id", projectId).maybeSingle();
    const version = lvErr ? null : ((lv as { lifecycle_version: number | null } | null)?.lifecycle_version ?? null);
    setLifecycleVersion(version);
    if (version !== 2) {
      setMilestones([]);
      setMilestoneDeps([]);
      setTaskPhaseById(new Map());
      return;
    }
    const [{ data: lp }, { data: ms }, { data: tp }] = await Promise.all([
      supabase.from("lifecycle_phases").select("*").order("sort_order"),
      supabase.from("project_milestones").select("*").eq("project_id", projectId).order("sort_order"),
      taskIds.length ? supabase.from("tasks").select("id,wbs_phase,description,module_name").in("id", taskIds) : Promise.resolve({ data: [] as { id: string; wbs_phase: string | null; description: string | null; module_name: string | null }[] }),
    ]);
    if (lp && (lp as LifecyclePhase[]).length) setLifecyclePhases(lp as LifecyclePhase[]);
    const msRows = (ms as ProjectMilestone[]) ?? [];
    setMilestones(msRows);
    setTaskPhaseById(new Map(((tp as { id: string; wbs_phase: string | null }[]) ?? []).map((r) => [r.id, r.wbs_phase])));
    setTaskDescById(new Map(((tp as { id: string; description: string | null }[]) ?? []).filter((r) => r.description).map((r) => [r.id, r.description as string])));
    setTaskModuleById(new Map(((tp as { id: string; module_name: string | null }[]) ?? []).filter((r) => r.module_name).map((r) => [r.id, r.module_name as string])));
    if (msRows.length) {
      const { data: md } = await supabase.from("milestone_dependencies").select("milestone_id,task_id").in("milestone_id", msRows.map((m) => m.id));
      setMilestoneDeps((md as MilestoneDependency[]) ?? []);
    } else setMilestoneDeps([]);
  }

  async function loadAll(silent = false) {
    if (!projectId) return;
    // Sandra, 2026-08-24: "adding a new task ... does not seem to glitch or
    // refresh and go back at the top of the page" -- loadAll() unconditionally
    // flipping `loading` true/false unmounts the entire page behind a bare
    // "Loading..." div (see the `if (loading) return ...` guard below), which
    // resets scroll to top and reads as a full-page flicker. Background
    // refreshes triggered by in-place actions (add/delete task, etc.) now
    // pass silent=true to skip that full-page loading flash entirely --
    // state still updates underneath, but the page never unmounts.
    if (!silent) setLoading(true);
    const [{ data: proj }, { data: tks }, { data: ppl }, avail, hols, allTks, { data: allProjs }, { data: wts }, { data: ots }, { data: wtots }, { data: cats }, { data: srcs }, { data: planningTypes }, { data: ptypes }] = await Promise.all([
      supabase.from("projects").select("id,name,created_at,owner_id,is_unsaved,start_date,end_date,original_due_date,committed_end_date,timelines_locked,phase,status,stage,scoping_effort_mode,wbs_status,category,source_id,planning_type_id,project_type_id,priority,effort_level,description,project_number,actual_close_date,lessons_learned_worked,lessons_learned_not_worked,reopened_at,reopened_by,paused_at,resumed_at,pause_reason,pause_expected_resume,schedule_review_required,is_operational,is_ongoing_container").eq("id", projectId).single(),
      supabase
        .from("tasks")
        .select(
          "id,project_id,parent_task_id,name,assignee_id,status,due_locked,start_date,start_date_full,start_date_standard,start_full_auto,start_standard_auto,manual_end_date,current_due_date,estimated_hours,effort,work_type_id,output_type_id,output_count,cancellation_reason,is_archived,sort_order,actual_completion_date,cancelled_at,revision_count"
        )
        .eq("project_id", projectId)
        .eq("is_archived", false)
        .eq("is_scoping", false) // phase180: Scoping task lives outside the plan/baseline
        .order("sort_order"),
      supabase.from("people").select("id,name,daily_capacity_hours,is_active,color,reports_to").eq("is_active", true).order("name"),
      // Paged (audit Fix 8) -- these three feed the capacity schedulers and
      // would be silently truncated at PostgREST's 1000-row cap otherwise.
      fetchAllRows<AvailabilityRow>((from, to) => supabase.from("person_availability").select("person_id,date,status").order("date").range(from, to)),
      fetchAllRows<HolidayRow>((from, to) => supabase.from("holidays").select("date").order("date").range(from, to)),
      fetchAllRows<UtilTaskRow>((from, to) =>
        supabase
          .from("tasks")
          .select("id,project_id,parent_task_id,assignee_id,status,start_date,current_due_date,estimated_hours,effort,sort_order,work_type_id,cancelled_at,actual_completion_date")
          .eq("is_archived", false)
          .order("id")
          .range(from, to)
      ),
      supabase.from("projects").select("id,owner_id,start_date,end_date,wbs_status,status,paused_at,resumed_at,cancelled_at,completed_at,actual_close_date,history_only").eq("is_archived", false),
      supabase.from("work_types").select("id,name,is_active,sort_order,is_fixed_schedule").order("sort_order"),
      supabase.from("output_types").select("id,name,is_active,sort_order,counts_deliverable").order("sort_order"),
      supabase.from("work_type_output_types").select("work_type_id,output_type_id"),
      supabase.from("project_categories").select("name,is_active").order("sort_order"),
      supabase.from("project_sources").select("id,name,is_active").order("sort_order"),
      supabase.from("project_planning_types").select("id,name,is_active").order("sort_order"),
      supabase.from("project_types").select("id,name,is_active,is_operational,uses_sessions").order("sort_order"),
    ]);
    setProject((proj as ProjectRow) ?? null);
    // Phase 21 (2026-08-24): activeMode is now a fixed constant
    // ("manual"/Forecasted, always), not state -- no more seeding needed
    // here. See the activeMode declaration above for why.
    setTasks((tks as TaskRow[]) ?? []);
    setSelectedTaskIds((prev) => {
      const valid = new Set(((tks as TaskRow[]) ?? []).map((t) => t.id));
      return new Set(Array.from(prev).filter((id) => valid.has(id)));
    });
    setPeople((ppl as PersonRow[]) ?? []);
    setAvailability(avail);
    setHolidays(hols);
    setAllTasks(allTks);
    setAllProjects((allProjs as UtilProjectRow[]) ?? []);
    setWorkTypes((wts as WorkTypeOption[]) ?? []);
    setOutputTypes((ots as OutputTypeOption[]) ?? []);
    setWorkTypeOutputTypes((wtots as { work_type_id: string; output_type_id: string }[]) ?? []);
    setProjectCategoryOptions((cats as { name: string; is_active: boolean }[]) ?? []);
    setProjectSourceOptions((srcs as { id: string; name: string; is_active: boolean }[]) ?? []);
    setProjectPlanningTypeOptions((planningTypes as { id: string; name: string; is_active: boolean }[]) ?? []);
    setProjectTypeOptions((ptypes as { id: string; name: string; is_active: boolean; is_operational?: boolean; uses_sessions?: boolean }[]) ?? []);

    // Dependencies are same-project only (v1), so fetched as a follow-up
    // query scoped to this project's own task ids, once they're known --
    // can't be folded into the Promise.all above since it needs the task
    // id list first.
    const taskIds = ((tks as TaskRow[]) ?? []).map((t) => t.id);
    if (taskIds.length) {
      const [{ data: deps }, { data: entries }] = await Promise.all([
        supabase.from("task_dependencies").select("task_id,depends_on_task_id").in("task_id", taskIds),
        supabase.from("time_entries").select("*").in("task_id", taskIds).in("status", ["confirmed", "approved"]).eq("is_archived", false),
      ]);
      setDependencies((deps as DependencyRow[]) ?? []);
      setTimeEntries((entries as TimeEntryRow[]) ?? []);
    } else {
      setDependencies([]);
      setTimeEntries([]);
    }
    await loadLifecycle(taskIds);

    const [{ data: revRow }, { data: closureRow }, { data: baselineRow }, { data: baselineReqRow }, { data: closeoutRow }, { data: declinedReqRow }] = await Promise.all([
      supabase
        .from("project_revisions")
        .select("id,revision_number,reason,status,started_at")
        .eq("project_id", projectId)
        .eq("status", "in_progress")
        .maybeSingle(),
      supabase
        .from("project_closure_requests")
        .select("id,status,requested_at,requested_by")
        .eq("project_id", projectId)
        .eq("status", "pending")
        .maybeSingle(),
      supabase
        .from("project_baselines")
        .select("version_number,captured_at")
        .eq("project_id", projectId)
        .eq("is_active", true)
        .maybeSingle(),
      // Phase 6: pending Baseline Approval request, if any -- mirrors the
      // pendingClosure query above, just against the new table.
      supabase
        .from("project_baseline_requests")
        .select("id,status,requested_at,requested_by")
        .eq("project_id", projectId)
        .eq("status", "pending")
        .maybeSingle(),
      // 2026-09-07 (Sandra: Sign Off Date): project_closeouts.closed_at is
      // stamped by decide_wbs_closure the moment a closure is actually
      // approved -- this is the authoritative "when was this project
      // tagged closed" date. Only exists once wbs_status has actually
      // reached 'closed'; harmless maybeSingle() no-op before that.
      supabase.from("project_closeouts").select("closed_at").eq("project_id", projectId).maybeSingle(),
      // 2026-09-08 (Sandra: "add a WBS status if the start project
      // request was declined -- so the user sees if the request has
      // been rejected"): most recent REJECTED request, regardless of
      // whether it's still the latest one overall (a fresh pending
      // request, fetched separately above, takes display priority --
      // see the badge/banner render sites below, both gated on
      // `!pendingBaselineRequest`). order+limit(1) rather than a second
      // maybeSingle-with-filter so a project with more than one past
      // decline still only surfaces the newest.
      supabase
        .from("project_baseline_requests")
        .select("id,status,requested_at,requested_by,decided_by,decided_at,decision_reason,decline_reason")
        .eq("project_id", projectId)
        .eq("status", "rejected")
        .order("requested_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    setActiveRevision((revRow as RevisionRow) ?? null);
    setPendingClosure((closureRow as ClosureRequestRow) ?? null);
    setActiveBaseline((baselineRow as ActiveBaselineRow) ?? null);
    if (REBASELINE_ENABLED) {
      // phase240: the latest re-baseline request (pending, or the last decision).
      const { data: rbRow } = await supabase
        .from("project_rebaseline_requests")
        .select(REBASELINE_SELECT)
        .eq("project_id", projectId)
        .neq("status", "withdrawn")
        .order("requested_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      setRebaselineReq((rbRow as RebaselineRequestRow) ?? null);
    }
    if (OWNER_TRANSFER_ENABLED) {
      const { data: otRow } = await supabase
        .from("project_owner_transfers")
        .select(OWNER_TRANSFER_SELECT)
        .eq("project_id", projectId)
        .in("status", OPEN_TRANSFER_STATUSES)
        .maybeSingle();
      setOwnerTransfer((otRow as OwnerTransferRow) ?? null);
    }
    setPendingBaselineRequest((baselineReqRow as BaselineRequestRow) ?? null);
    setDeclinedBaselineRequest((declinedReqRow as DeclinedBaselineRequestRow) ?? null);
    setCloseoutClosedAt((closeoutRow as { closed_at: string } | null)?.closed_at ?? null);
    if (baselineRow) {
      loadLatestRevisionChanges();
      loadBaselineTaskSnapshot();
    }
    // Design spec item 6 follow-up (Sandra, 2026-07-29): Revision Summary
    // + Revision History now live permanently in the right rail instead
    // of behind an Actions-menu toggle, so this loads unconditionally
    // (cheap -- just an empty list on a Draft project with no revisions).
    loadRevisionHistory();

    if (!silent) setLoading(false);
  }

  async function loadRevisionHistory() {
    if (!projectId) return;
    const { data } = await supabase
      .from("project_revisions")
      .select("id,revision_number,reason,status,started_at")
      .eq("project_id", projectId)
      .order("revision_number", { ascending: false });
    const revs = (data as RevisionRow[]) ?? [];
    setRevisionHistory(revs);
    // Sandra, 2026-07-29 follow-up: the right rail's Revision History now
    // shows each revision's Impact inline (last 5) without a click-to-
    // expand step, so preload their changes here instead of lazily on
    // click (toggleRevisionExpand below still works the same way for any
    // revision not covered by this preload, e.g. beyond the top 5).
    const last5 = revs.slice(0, 5);
    if (last5.length > 0) {
      const { data: changeRows } = await supabase
        .from("project_revision_changes")
        .select("id,revision_id,task_id,task_name,change_type,field,previous_value,new_value")
        .in(
          "revision_id",
          last5.map((r) => r.id)
        );
      const byRevision: Record<string, RevisionChangeRow[]> = {};
      for (const c of (changeRows as RevisionChangeRow[]) ?? []) {
        const key = c.revision_id ?? "";
        const list = byRevision[key] ?? [];
        list.push(c);
        byRevision[key] = list;
      }
      setRevisionChangesById((prev) => ({ ...prev, ...byRevision }));
    }

    // Full history across EVERY revision (not just the last 5 above) --
    // needed so a task added several revisions ago (e.g. V4) still shows
    // its later edits (e.g. an hours change made at V10) instead of a
    // stale "New task" tag. See changesByTaskId's own doc comment.
    if (revs.length > 0) {
      const { data: allChangeRows } = await supabase
        .from("project_revision_changes")
        .select("id,revision_id,task_id,task_name,change_type,field,previous_value,new_value,changed_at")
        .in(
          "revision_id",
          revs.map((r) => r.id)
        );
      const byTask: Record<string, RevisionChangeRow[]> = {};
      for (const c of (allChangeRows as RevisionChangeRow[]) ?? []) {
        const list = byTask[c.task_id] ?? [];
        list.push(c);
        byTask[c.task_id] = list;
      }
      setChangesByTaskId(byTask);
    } else {
      setChangesByTaskId({});
    }
  }

  // Feeds the task list's Changes/Notes columns and the Revision Summary
  // panel -- the latest APPLIED revision's own diff log, not a fresh
  // baseline-vs-current computation. Empty on Draft (no revisions yet)
  // and while a revision is still in_progress (nothing "latest and
  // applied" to show notes for until it's applied).
  // Design spec item 4 follow-up: full per-task snapshot of the ACTIVE
  // baseline, keyed by task_id -- feeds the task list's Changes/Notes
  // columns (current vs Baseline V<n>), separate from
  // loadLatestRevisionChanges() above (which only covers the latest
  // applied revision, used for the Revision Summary panel).
  async function loadBaselineTaskSnapshot() {
    if (!projectId) return;
    const { data: activeBl } = await supabase
      .from("project_baselines")
      .select("id")
      .eq("project_id", projectId)
      .eq("is_active", true)
      .maybeSingle();
    if (!activeBl) {
      setBaselineTasksById({});
      return;
    }
    const { data } = await supabase
      .from("project_baseline_tasks")
      .select("task_id,estimated_hours,assignee_name,depends_on,end_date_full,end_date_standard")
      .eq("baseline_id", (activeBl as { id: string }).id);
    const byId: Record<string, BaselineTaskFull> = {};
    for (const row of (data as BaselineTaskFull[]) ?? []) {
      byId[row.task_id] = row;
    }
    setBaselineTasksById(byId);
  }

  async function loadLatestRevisionChanges() {
    if (!projectId) return;
    // Phase 25 (2026-08-27) fix: this used to filter to status="applied",
    // which was correct back when the Phase 6 Start Revision/Apply
    // Revision flow existed. Re-baselining removal (91ccc4f) means a
    // project's revision now opens once on the first post-baseline edit
    // and stays "in_progress" forever -- record_wbs_edit(uuid, jsonb)
    // (phase25_migration.sql) recomputes its diff on every Save, but it
    // never transitions to "applied". Filtering on that status made this
    // query always return nothing, silently emptying the Revision
    // Summary panel below even though the diff was being captured (and
    // visible on the full Audit Trail page, which reads every revision
    // regardless of status -- see AuditTrail.tsx). Just take the latest
    // revision by number, matching AuditTrail.tsx's own query.
    const { data: latestRev } = await supabase
      .from("project_revisions")
      .select("id")
      .eq("project_id", projectId)
      .order("revision_number", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!latestRev) {
      setLatestRevisionChanges([]);
      return;
    }
    const { data } = await supabase
      .from("project_revision_changes")
      .select("id,task_id,task_name,change_type,field,previous_value,new_value")
      .eq("revision_id", (latestRev as { id: string }).id);
    setLatestRevisionChanges((data as RevisionChangeRow[]) ?? []);
  }

  async function toggleRevisionExpand(revisionId: string) {
    if (expandedRevisionId === revisionId) {
      setExpandedRevisionId(null);
      return;
    }
    setExpandedRevisionId(revisionId);
    if (!revisionChangesById[revisionId]) {
      const { data } = await supabase
        .from("project_revision_changes")
        .select("id,task_id,task_name,change_type,field,previous_value,new_value")
        .eq("revision_id", revisionId)
        .order("changed_at");
      setRevisionChangesById((prev) => ({ ...prev, [revisionId]: (data as RevisionChangeRow[]) ?? [] }));
    }
  }

  function dependsOnIdsFor(taskId: string): string[] {
    return dependencies.filter((d) => d.task_id === taskId).map((d) => d.depends_on_task_id);
  }

  // Sandra, 2026-07-24: found live that setting "Task 2 depends on Task 1"
  // didn't move Task 2's Start at all -- v1 (Round 9) deliberately kept
  // Start fully manual with only a warning. Round 10 tried auto-moving a
  // single shared Start field, but that broke down the moment BOTH modes
  // needed to be correct at once: Task 1 finishes on a different date
  // under Full Effort vs Conservative Effort, so one shared Start could
  // only ever be "right after" one of them. Round 11 fix (her own
  // diagnosis: "I think the toggle on top cause the issue"): Full Effort
  // and Conservative Effort now each get their OWN Start field
  // (`start_date_full`/`start_date_standard`), each auto-moved
  // independently -- this computes the latest "day after a predecessor's
  // own End" across ALL of a task's dependencies, for ONE given mode. Used
  // only as a one-time default the moment a dependency is added (not a
  // continuous rollup), so both fields stay completely normal, freely
  // editable afterward. If the user later edits either into a conflict,
  // `dependencyConflict` (mode-parameterized, checked against that SAME
  // mode's own Start field) catches it.
  // Bugfix (2026-08-27, Sandra -- screenshot showed Task 3's Theoretical
  // Start landing on the SAME day as Task 2's Theoretical End, flagged
  // with a dependency-conflict warning): this used to special-case
  // full_capacity by calling a same-day-packing heuristic
  // (packedFullEffortNextStart, removed) that could return the
  // predecessor's own End date unchanged whenever the new task's hours
  // "fit" in whatever leftover capacity it estimated was left that day --
  // but that estimate was scope-blind (it summed same-level SIBLING
  // tasks regardless of assignee, so it had nothing to do with whether
  // THIS task's own predecessor was actually done yet) and, more
  // fundamentally, a dependent task can never start before the working
  // day AFTER its predecessor's own End regardless of anyone's leftover
  // capacity that day -- that's the whole meaning of "depends on". The
  // real same-day packing feature (Phase 20's actual goal, for ordinary
  // same-person siblings with NO dependency between them) already lives
  // in theoreticalScheduleFor/packFullCapacityQueue above and is
  // untouched by this -- this function only ever computes the FLOOR a
  // real dependency imposes, which is always simply "next working day
  // after the predecessor's End", the same as every other mode and the
  // same as the Refresh dates button's own dependency-chaining branch
  // (`scheduledEntry` below) already does.
  function suggestedStartFor(depIds: string[], mode: Mode): string | null {
    let latest: string | null = null;
    for (const depId of depIds) {
      const entry = chainByMode[mode].get(depId);
      // Scheduling-engine audit (2026-08-31), Fix 8: same raw-End fallback
      // `dependencyConflict` already gained -- a predecessor with no
      // estimated hours (or any other reason its chain entry comes back
      // null) still has a real committed End on screen, and skipping it
      // here meant the warning triangle fired while the successor's Start
      // never actually moved.
      const depTask = tasks.find((x) => x.id === depId);
      const depEnd = entry?.end ?? depTask?.manual_end_date?.slice(0, 10) ?? depTask?.current_due_date?.slice(0, 10) ?? null;
      if (!depEnd) continue;
      const candidate = nextWorkingDayAfter(depEnd, holidaySet);
      if (!latest || candidate > latest) latest = candidate;
    }
    return latest;
  }

  // Scheduling-engine audit (2026-08-31), Fix 2 + Fix 3.
  //
  // Fix 3 -- cycle protection used to be DIRECT PAIRS ONLY ("does B
  // already depend on A?"). A -> B -> C -> A was accepted, and there is no
  // DB guard beyond a self-dependency CHECK, so the reactive dependency
  // auto-pilot effect below would then push each Start monotonically
  // forward on every commit and never converge -- React "Maximum update
  // depth exceeded". This walks the FULL transitive closure instead.
  function wouldCreateDependencyCycle(taskId: string, dependsOnId: string): boolean {
    if (taskId === dependsOnId) return true;
    const seen = new Set<string>();
    const stack = [dependsOnId];
    while (stack.length) {
      const cur = stack.pop() as string;
      if (cur === taskId) return true;
      if (seen.has(cur)) continue;
      seen.add(cur);
      for (const d of dependsOnIdsFor(cur)) stack.push(d);
    }
    return false;
  }

  // Fix 2 -- a parent <-> child dependency put two effects into a fight
  // over the same columns: the parent rollup effect writes
  // start_date_full/start_date_standard = min(children), while the
  // dependency auto-pilot effect writes the same columns from
  // nextWorkingDayAfter(predecessor.end). Each commit re-triggers the
  // other -> "Maximum update depth exceeded". A parent's span is by
  // definition the union of its children's, so a dependency between the
  // two is meaningless anyway; it's refused here and hidden from the
  // picker (DependsOnPicker's own candidate filter).
  function isRelatedTask(aId: string, bId: string): boolean {
    const a = tasks.find((t) => t.id === aId);
    const b = tasks.find((t) => t.id === bId);
    if (!a || !b) return false;
    return a.parent_task_id === b.id || b.parent_task_id === a.id;
  }

  async function addDependency(taskId: string, dependsOnId: string) {
    // Scheduling-engine audit (2026-08-31), Fix 2/Fix 3 -- see
    // wouldCreateDependencyCycle / isRelatedTask above for why these two
    // guards exist (both used to end in a "Maximum update depth exceeded"
    // page hang rather than a clean refusal).
    if (isRelatedTask(taskId, dependsOnId)) {
      await alert({
        title: "Can't add this dependency",
        message: "A parent task and its own sub-task can't depend on each other. The parent's dates already come from its sub-tasks.",
      });
      return;
    }
    if (wouldCreateDependencyCycle(taskId, dependsOnId)) {
      await alert({
        title: "Can't add this dependency",
        message: "That task already depends on this one, directly or through a chain, so this would create a loop.",
      });
      return;
    }
    setDependencies((prev) => [...prev, { task_id: taskId, depends_on_task_id: dependsOnId }]);
    const { error } = await supabase.from("task_dependencies").insert({ task_id: taskId, depends_on_task_id: dependsOnId });
    if (error) {
      await alert(friendlyError("add the dependency", error));
      loadAll();
      return;
    }
    const allDeps = [...dependsOnIdsFor(taskId), dependsOnId];
    const patch: Partial<TaskRow> = {};
    const suggestedFull = suggestedStartFor(allDeps, "full_capacity");
    if (suggestedFull) {
      patch.start_date_full = suggestedFull;
      patch.start_full_auto = true; // fresh dependency -- start tracking it live again
    }
    const suggestedStandard = suggestedStartFor(allDeps, "manual");
    if (suggestedStandard) {
      patch.start_date_standard = suggestedStandard;
      patch.start_standard_auto = true;
      // Scheduling-engine audit (2026-08-31), Fix 6 -- `manual_end_date`
      // was a ghost field: written by the Forecasted End cell, read ONLY
      // while start_standard_auto === false, and never cleared by
      // anything. Re-arming auto-pilot here (or in removeDependency
      // below) left a stale, now-unrelated End sitting in the row, ready
      // to resurrect the moment a Start was typed again and spread the
      // task's hours across a nonsense window. Auto-pilot and a committed
      // manual End are mutually exclusive states, so clear it here.
      patch.manual_end_date = null;
    }
    if (Object.keys(patch).length) saveTaskField(taskId, patch);
  }

  function requestRemoveDependency(taskId: string, dependsOnId: string) {
    const t = tasks.find((x) => x.id === taskId);
    const wtName = t?.work_type_id ? workTypes.find((w) => w.id === t.work_type_id)?.name ?? null : null;
    const isCheck = wtName === QA_WORK_TYPE || wtName === SIGNOFF_WORK_TYPE;
    const last = dependsOnIdsFor(taskId).filter((id) => id !== dependsOnId).length === 0;
    if (t && isCheck && last && (isLifecycle && isR1Project(project))) {
      setReviewUnlinkDlg({ taskId, depId: dependsOnId, isSignOff: wtName === SIGNOFF_WORK_TYPE, mode: "relink", choice: "", newWt: "", newOt: "" });
      return;
    }
    void removeDependency(taskId, dependsOnId);
  }
  async function removeDependency(taskId: string, dependsOnId: string) {
    setDependencies((prev) => prev.filter((d) => !(d.task_id === taskId && d.depends_on_task_id === dependsOnId)));
    const { error } = await supabase.from("task_dependencies").delete().eq("task_id", taskId).eq("depends_on_task_id", dependsOnId);
    if (error) {
      await alert(friendlyError("remove the dependency", error));
      loadAll();
      return;
    }
    // Bugfix (2026-08-27, Sandra -- screenshot: removing Task 3's "Depends
    // on: Task 2" left Depends On showing "None" but Theoretical Start
    // STAYED on the old dependency-derived date, still flagged with a
    // warning icon): start_date_full/start_date_standard are persisted
    // "floor" columns that addDependency (above) and the dependency
    // auto-pilot effect (below) only ever push FORWARD while a real
    // dependency exists -- neither one ever runs for a task with ZERO
    // dependencies, so nothing ever moved this back down once the
    // dependency was gone. Mirror addDependency's own one-time-write
    // shape here: if this task still has other dependencies left,
    // re-derive from those; otherwise fall back to exactly the same
    // "natural" no-predecessor default a brand-new task gets seeded with
    // (addTopLevelTask/addSubtask above) -- the project's own anchor
    // date for a root task, or its parent's own Start for a sub-task.
    const remainingDeps = dependsOnIdsFor(taskId).filter((id) => id !== dependsOnId);
    const t = tasks.find((x) => x.id === taskId);
    if (!t) return;
    const projectAnchor = project?.start_date ? project.start_date.slice(0, 10) : fallbackStartDate;
    const parent = t.parent_task_id ? tasks.find((x) => x.id === t.parent_task_id) : null;
    const naturalFull = parent?.start_date_full ? parent.start_date_full.slice(0, 10) : projectAnchor;
    const naturalStandard = parent?.start_date_standard ? parent.start_date_standard.slice(0, 10) : projectAnchor;
    const patch: Partial<TaskRow> = {};
    const nextFull = remainingDeps.length ? suggestedStartFor(remainingDeps, "full_capacity") : naturalFull;
    const currentFull = t.start_date_full ? t.start_date_full.slice(0, 10) : null;
    if (nextFull && nextFull !== currentFull) {
      patch.start_date_full = nextFull;
      patch.start_full_auto = true;
    }
    // Forecasted's Start can be a genuine human override (start_standard_auto
    // === false) -- only auto-revert it here if it's still on auto-pilot,
    // same guard the continuous dependency effect below already uses, so
    // this never clobbers a date Sandra typed in on purpose.
    if (t.start_standard_auto !== false) {
      const nextStandard = remainingDeps.length ? suggestedStartFor(remainingDeps, "manual") : naturalStandard;
      const currentStandard = t.start_date_standard ? t.start_date_standard.slice(0, 10) : null;
      if (nextStandard && nextStandard !== currentStandard) {
        patch.start_date_standard = nextStandard;
        patch.start_standard_auto = true;
        // Fix 6 (2026-08-31): re-arming auto-pilot must clear the ghost
        // manual End -- see addDependency above.
        if (t.manual_end_date) patch.manual_end_date = null;
      }
    }
    if (Object.keys(patch).length) saveTaskField(taskId, patch);
  }

  // Conflict check for the currently active mode: this task's own Start
  // (as scheduled under `mode`) falls on or before a predecessor's own End
  // under that SAME mode -- i.e. the predecessor isn't actually finished
  // yet by the time this task starts. Returns the worst-offending
  // predecessor (latest End) so the tooltip can name it.
  function dependencyConflict(t: TaskRow, mode: Mode): { name: string; end: string } | null {
    const ownEntry = chainByMode[mode].get(t.id);
    if (!ownEntry) return null;
    let worst: { name: string; end: string } | null = null;
    for (const depId of dependsOnIdsFor(t.id)) {
      const depEntry = chainByMode[mode].get(depId);
      // Bugfix (2026-08-28, Sandra: Task 3 manually typed to start the
      // SAME day Task 2's own Forecasted End falls on, with no warning):
      // `depEntry` only exists if the dependency itself currently has a
      // fully computed chain entry under this SAME mode (estimated hours +
      // assignee + a resolvable schedule) -- a real predecessor can still
      // have a perfectly real, currently-displayed End date (Done tasks'
      // current_due_date, or a committed manual_end_date) without one, if
      // its own chain computation comes back null for any reason. Falling
      // straight through with `continue` in that case silently skipped the
      // conflict check entirely, even though the predecessor's End date
      // was right there in the raw task row the whole time. Fix: fall back
      // to the dependency's own raw committed End (manual_end_date, then
      // current_due_date) whenever its chain entry is missing, so a real
      // on-screen End date is never invisible to this check.
      const depTask = tasks.find((x) => x.id === depId);
      const depEnd = depEntry?.end ?? depTask?.manual_end_date?.slice(0, 10) ?? depTask?.current_due_date?.slice(0, 10) ?? null;
      if (!depEnd) continue;
      if (ownEntry.start <= depEnd) {
        if (!worst || depEnd > worst.end) {
          worst = { name: depTask?.name ?? "a predecessor", end: depEnd };
        }
      }
    }
    return worst;
  }

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const holidaySet = buildHolidaySet(holidays.map((h) => h.date));
  const today = toISO(new Date());
  // Fallback only -- used to seed the very first task's default Start
  // (and the header display) before any task has its own Start date yet.
  const fallbackStartDate = project?.start_date ? project.start_date.slice(0, 10) : toISO(new Date());

  // Parent tasks first, each followed immediately by its own sub-tasks --
  // same 2-level nesting the Projects table uses elsewhere. Relies on
  // `tasks` already coming back sorted by sort_order from the query above
  // (Sandra, 2026-07-24: "when adding task the new untitled task gets in
  // the middle of the task list" -- the query had no explicit order
  // clause before, so Postgres returned rows in whatever physical order
  // they happened to be stored in, NOT creation order. Explicit
  // `.order("sort_order")` fixes this the same way Projects.tsx's own
  // Tasks query already does).
  // Round 20 (Sandra: "grip movement works but only reflects upon
  // refresh -- if I move the bottom task one row above, it doesn't move
  // real time"). Root cause: this used to rely entirely on `tasks`
  // already arriving pre-sorted by `sort_order` from the initial fetch
  // (`.order("sort_order")` in loadAll) -- true on page load, but
  // `reorderTask`'s own optimistic `setTasks((prev) => prev.map(...))`
  // only updates each row's `sort_order` VALUE in place, it doesn't
  // reorder the underlying array itself, so the on-screen row order
  // didn't change until the next full reload re-fetched (and re-sorted)
  // from the DB. Sorting explicitly by `sort_order` here -- exactly like
  // the Projects & Tasks page's own table already does -- makes the
  // drop feel instant instead of needing a refresh, and is harmless on
  // page load too (the fetch is already sorted, so this is a no-op then).
  function computeOrderedTasks(): (TaskRow & { depth: number })[] {
    const bySortOrder = (a: TaskRow, b: TaskRow) => (a.sort_order ?? 0) - (b.sort_order ?? 0);
    const phaseRank = (t: TaskRow) => {
      if (!isLifecycle) return 0;
      const k = taskPhaseById.get(t.id) ?? null;
      const ph = k ? lifecyclePhases.find((x) => x.key === k) : undefined;
      return ph ? ph.sort_order : 0; // unphased first, so they get noticed
    };
    const roots = tasks
      .filter((t) => !t.parent_task_id)
      .map((t) => (isLifecycle ? { ...t, wbs_phase: taskPhaseById.get(t.id) ?? null } : t))
      .sort((a, b) => phaseRank(a) - phaseRank(b) || bySortOrder(a, b));
    const out: (TaskRow & { depth: number })[] = [];
    for (const r of roots) {
      out.push({ ...r, depth: 0 });
      for (const c of tasks.filter((t) => t.parent_task_id === r.id).sort(bySortOrder)) out.push({ ...c, wbs_phase: isLifecycle ? r.wbs_phase ?? null : c.wbs_phase, depth: 1 });
    }
    return out;
  }
  const orderedTasks = computeOrderedTasks();

  function hasChildren(taskId: string): boolean {
    return tasks.some((t) => t.parent_task_id === taskId);
  }

  // Actual logged time (own + every descendant's), same rollup as the
  // Projects & Tasks page's Spent Hrs column.
  function spentHoursFor(taskId: string): number {
    return rollupHoursFor(taskId, timeEntries, (id) => tasks.filter((t) => t.parent_task_id === id).map((t) => t.id));
  }

  // Small status glyph shown next to the task Name in the WBS table --
  // Sandra, 2026-07-29: "even just symbols... gray circle not started,
  // in progress yellow arrow, green check if done."
  function statusGlyph(status: string | null) {
    if (status === "Done") return { Icon: CheckCircle2, color: "var(--success-text)", title: "Done" };
    if (status === "Cancelled") return { Icon: XCircle, color: "var(--danger-text)", title: "Cancelled" };
    if (status === "In Progress") return { Icon: Clock, color: "var(--warning-text)", title: "In Progress" };
    return { Icon: Circle, color: "var(--muted)", title: "Not Started" };
  }

  // Done AND Cancelled both freeze a task's schedule -- see the scheduler
  // exclusion + "read-only once stopped" requirement that came with
  // Cancelled's revival (2026-09-10). Every place that used to special-
  // case `status === "Done"` for "this task is frozen/out of the
  // scheduling walk" now goes through this helper instead, so Cancelled
  // gets identical treatment without hunting down each call site again.
  function isLockedStatus(status: string | null): boolean {
    return status === "Done" || status === "Cancelled";
  }

  // Same rollup rule as the Projects & Tasks page -- a parent task's own
  // Est. hrs is locked and always mirrors the sum of its direct
  // sub-tasks' Est. hrs, never typed directly. Duplicated here (rather
  // than imported from Projects.tsx) since this page has its own separate
  // `tasks` state/query.
  function subtaskHoursSum(parentId: string): number | null {
    const children = tasks.filter((t) => t.parent_task_id === parentId);
    const withEstimate = children.filter((t) => t.estimated_hours !== null && t.estimated_hours !== undefined);
    if (withEstimate.length === 0) return null;
    return Math.round(withEstimate.reduce((sum, t) => sum + (t.estimated_hours ?? 0), 0) * 100) / 100;
  }

  // Same idea, for Start date -- a parent's own Start is locked and
  // mirrors the EARLIEST of its direct sub-tasks' own Start dates (its
  // End mirrors the latest, computed live in buildChain below since End
  // isn't a stored field until Save). Round 11: Start is now three
  // separate fields (legacy `start_date` for the rest of the app, plus
  // `start_date_full`/`start_date_standard` for each mode's own draft) --
  // this rolls up whichever field is asked for.
  function subtaskStartMinField(parentId: string, field: "start_date" | "start_date_full" | "start_date_standard"): string | null {
    const children = tasks.filter((t) => t.parent_task_id === parentId);
    const withStart = children.filter((t) => !!t[field]);
    if (withStart.length === 0) return null;
    return withStart.reduce((min, t) => {
      const v = (t[field] as string).slice(0, 10);
      return v < min ? v : min;
    }, (withStart[0][field] as string).slice(0, 10));
  }

  // Parent-task Assignee rollup (Sandra, 2026-07-28): a parent's own
  // Assignee used to be a fully independent field, decoupled from its
  // children -- same gap Est. hrs had before its own rollup. That's a
  // real double-counting risk for utilization: if a parent happened to
  // carry its own Assignee+Effort, its points landed on top of its
  // children's, even though the parent's own span is just the union of
  // theirs. Fixed the same way Est. hrs already works: derived, locked,
  // never typed directly. "Multiple" is a display-only state (children
  // assigned to 2+ different people) -- never written to `assignee_id`
  // itself, which stays null in that case (or null for zero-assignee
  // children too).
  function parentAssigneeState(parentId: string): { id: string | null; multiple: boolean } {
    const children = tasks.filter((t) => t.parent_task_id === parentId);
    const ids = Array.from(new Set(children.map((t) => t.assignee_id).filter((id): id is string => !!id)));
    if (ids.length === 1) return { id: ids[0], multiple: false };
    if (ids.length > 1) return { id: null, multiple: true };
    return { id: null, multiple: false };
  }

  useEffect(() => {
    for (const t of tasks) {
      if (t.parent_task_id) continue;
      if (!hasChildren(t.id)) continue;
      // Bugfix (2026-08-27, Sandra: false "Done task locked" error on
      // Close Project / Request Baseline Approval): this rollup used to
      // run for every parent regardless of its own status. A Done parent
      // is locked server-side (enforce_done_task_lock trigger) against
      // writes to exactly these scoping fields -- if a Done parent's
      // computed rollup ever drifted from its stored value (e.g. a child
      // task's hours/start/assignee changed after the parent was marked
      // Done), this silently staged a patch into pendingTaskPatches that
      // the NEXT flushPendingEdits() call -- fired by totally unrelated
      // actions like Close Project or Request Baseline Approval -- would
      // then try to write, tripping the DB lock trigger even though
      // neither action needed to touch task fields at all. Skipping Done
      // parents here stops the patch from ever being staged in the first
      // place; this does not affect the normal Done-task edit lock UI,
      // which is enforced separately.
      if (isLockedStatus(t.status)) continue;
      const sum = subtaskHoursSum(t.id);
      const minLegacy = subtaskStartMinField(t.id, "start_date");
      const minFull = subtaskStartMinField(t.id, "start_date_full");
      const minStandard = subtaskStartMinField(t.id, "start_date_standard");
      const patch: Partial<TaskRow> = {};
      if (sum !== t.estimated_hours) patch.estimated_hours = sum;
      if (minLegacy !== (t.start_date ? t.start_date.slice(0, 10) : null)) patch.start_date = minLegacy;
      if (minFull !== (t.start_date_full ? t.start_date_full.slice(0, 10) : null)) patch.start_date_full = minFull;
      if (minStandard !== (t.start_date_standard ? t.start_date_standard.slice(0, 10) : null)) patch.start_date_standard = minStandard;
      const { id: rolledUpAssignee } = parentAssigneeState(t.id);
      if (rolledUpAssignee !== t.assignee_id) patch.assignee_id = rolledUpAssignee;
      if (Object.keys(patch).length > 0) stageTaskField(t.id, patch); // derived, not a user edit -- see stageTaskField
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks]);

  // Round 12 (Sandra): "when i change the est hours for a task ... the end
  // date of that task has moved, but the dependency date did not move
  // though a warning shown. Workaround for now was to manually tick and
  // untick the task dependency." Round 10/11's auto-move only ever fired
  // ONCE, at the moment a dependency was added -- editing the predecessor
  // afterward (more hours, a different Effort, its own Start moved) changed
  // ITS OWN End but never re-touched the dependent task's already-set
  // Start. Fixed by keeping each mode's Start "on auto-pilot"
  // (`start_full_auto`/`start_standard_auto`, migration 2026-07-24g) until
  // the user directly edits that field themselves (see `renderModeCells`'
  // onCommit below, which flips the flag off) -- while on auto-pilot, this
  // effect keeps re-deriving the suggested Start from the live chain (which
  // already recomputes on every render from current Est. hrs/Effort/Start)
  // and re-saves it the moment it drifts, no manual untick/retick needed
  // anymore. A task the user has manually overridden is left alone --
  // `dependencyConflict`'s existing warning icon is still the only signal
  // for that case, exactly as Sandra originally asked for.
  // Bugfix (2026-08-26, Sandra: WBS visibly flickering/glitching whenever
  // a dependency is set -- Task 2's Forecasted and Capacity-Based dates
  // rapidly alternated between two different answers): this loop used to
  // run for ALL THREE modes, but "standard" (Capacity-Based) has had NO
  // draft field of its own since Phase 12 -- Manual took over
  // start_date_standard/start_standard_auto as ITS OWN private override
  // columns (see computeEntry's big Phase 12 comment above). Nobody
  // updated this effect after that repurposing, so it was still writing
  // a "standard"-derived suggested Start into the exact same column
  // "manual" writes its OWN, DIFFERENT suggested Start into -- whenever a
  // task's predecessor had itself been manually touched (so its Manual-
  // chain end date differs from its Capacity-Based-chain end date, which
  // is exactly what happened in Sandra's repro: Task 1 was manually
  // overridden), the two mode passes computed two different candidates
  // and each render's write clobbered the other's, forever (mode
  // "standard" needs a *dependency-respecting floor* fed into the
  // capacity queue too, but it must come from Manual's own write -- see
  // `effectiveTasksForSched` above, which already reads
  // start_date_standard for exactly this purpose -- not a second,
  // independent write of its own). Restricting this loop to the two
  // modes that actually own a persisted field ("manual" and
  // "full_capacity") removes the collision entirely; Capacity-Based
  // still gets a dependency-aware floor for free via Manual's write to
  // the same shared column.
  useEffect(() => {
    for (const t of tasks) {
      // Same fix as the parent-rollup effect above (2026-08-27) -- a
      // Done task's Start is locked server-side, so this dependency
      // auto-pilot effect must never stage a patch for one, even if its
      // live-computed suggested Start still drifts from what's stored.
      if (isLockedStatus(t.status)) continue;
      // Scheduling-engine audit (2026-08-31), Fix 2: a PARENT's
      // start_date_full/start_date_standard are owned exclusively by the
      // rollup effect above (min of its children). If this effect ever
      // wrote them too -- which it did the moment anyone gave a parent a
      // "Depends on" link -- the two effects overwrote each other on every
      // commit and React threw "Maximum update depth exceeded". Parents
      // are now off-limits here; the picker also refuses to offer a
      // parent<->child link at all (isRelatedTask / DependsOnPicker).
      if (hasChildren(t.id)) continue;
      // phase176 HOTFIX (P-0031, 2026-10-08): ignore a link to the task's
      // OWN parent (or sub-task). Such a link (made before the task was moved
      // under that parent) made the forecast chase itself -- parent end =
      // max(children), child start = after parent end -- and the dates grew
      // on every render. The DB now refuses/drops these links too.
      const depIds = dependsOnIdsFor(t.id).filter((d) => !isRelatedTask(t.id, d));
      if (!depIds.length) continue;
      for (const mode of MODES.filter((m) => m !== "standard")) {
        const autoField = mode === "full_capacity" ? "start_full_auto" : "start_standard_auto";
        const startField = mode === "full_capacity" ? "start_date_full" : "start_date_standard";
        if (t[autoField] === false) continue; // manually overridden -- leave it, warning icon covers this
        const suggested = suggestedStartFor(depIds, mode);
        const current = t[startField] ? (t[startField] as string).slice(0, 10) : null;
        if (suggested && suggested !== current) {
          stageTaskField(t.id, { [startField]: suggested } as Partial<TaskRow>); // derived, not a user edit
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, dependencies]);

  // Capacity-aware scheduling infra for the "standard" mode (retired its
  // old flat 4h/day Conservative-Effort math 2026-08-21 -- see
  // [[project_capaciq_wbs_capacity_based_mode]]). Reuses Utilization.tsx's
  // own buildForwardSchedule (cross-project, real-remaining-capacity
  // engine), one schedule per assignee, memoized. Deliberately placed
  // BEFORE computeEntry/buildChain below since "standard" mode's due
  // dates now depend on it. This project's own rows anchor on the PLAIN
  // `start_date_standard` field (not a chain lookup) specifically to
  // avoid a circular dependency: buildChain("standard") calls
  // computeEntry, which needs a schedule, which needs this list built
  // first -- reading the stored field directly (same field the existing
  // dependency-auto-refresh machinery already keeps up to date) breaks
  // that cycle cleanly.
  const fixedWorkTypeIds = new Set(workTypes.filter((w) => w.is_fixed_schedule).map((w) => w.id));

  // Scheduling-engine audit (2026-08-31), Fix 4 -- "Refresh dates runs a
  // different scheduler than the table renders". Both schedulers below are
  // now reachable with an optional map of PROPOSED Start dates
  // (`StartOverrides`) layered over the stored ones, so `refreshDates` can
  // simulate a candidate schedule with the exact same engines the live
  // table uses instead of maintaining a parallel, subtly-different
  // implementation of its own (`entryWithOverride`, removed). `null`
  // overrides = the live, on-screen schedule.
  const effectiveProjectsForSched: SchedProjectRow[] = [
    ...allProjects
      .filter((p) => p.id !== projectId)
      .map((p) => ({ id: p.id, owner_id: p.owner_id, start_date: p.start_date, end_date: p.end_date, wbs_status: p.wbs_status })),
    {
      id: projectId ?? "",
      owner_id: project?.owner_id ?? null,
      start_date: project?.start_date ?? null,
      end_date: project?.end_date ?? null,
      // Bugfix (2026-09-02): this project's OWN entry in the list fed to
      // buildForwardSchedule must never report itself as "closed" here --
      // that flag is what makes the shared scheduler exclude a person's
      // future tasks from THEIR OWN project's forward queue once closed,
      // collapsing the WBS "Effort Comparison (by Duration)" Forecasted
      // bar down to whichever single task still resolves some other way.
      // The exclusion is still correct (and untouched) for every OTHER
      // project in this list, which is what Utilization.tsx relies on to
      // stop a closed project from claiming future capacity.
      wbs_status: project?.wbs_status === "closed" ? "baseline_locked" : project?.wbs_status ?? null,
    },
  ];
  const schedAvailability: SchedAvailabilityRow[] = availability.map((a) => ({ person_id: a.person_id, date: a.date, status: a.status }));
  // Cancelled behaves exactly like Done for scheduling purposes -- dropped
  // from the forward walk so dependents reflow around it (see the
  // isLockedStatus helper above for the read-only/frozen-date side of the
  // same equivalence).
  const isCompleteStatusForSched = (status: string | null) => status === "Done" || status === "Cancelled";

  function buildEffectiveTasksForSched(overrides: StartOverrides): SchedTaskRow[] {
    return [
      ...allTasks
        .filter((t) => t.project_id !== projectId)
        .map((t) => ({
          id: t.id,
          project_id: t.project_id,
          parent_task_id: t.parent_task_id ?? null,
          assignee_id: t.assignee_id,
          status: t.status,
          start_date: t.start_date,
          current_due_date: t.current_due_date,
          estimated_hours: t.estimated_hours ?? null,
          sort_order: t.sort_order ?? null,
          is_fixed_schedule: !!t.work_type_id && fixedWorkTypeIds.has(t.work_type_id),
        })),
      ...tasks.map((t) => ({
        id: t.id,
        project_id: t.project_id,
        parent_task_id: t.parent_task_id,
        assignee_id: t.assignee_id,
        status: t.status,
        // Bugfix (2026-08-24, Sandra: "why is the capacity based timelines
        // changing when i change the manual dates?"): start_date_standard
        // is Forecasted's own private override column now -- once a task
        // has been manually overridden (start_standard_auto === false) the
        // queue must fall back to the task's plain start_date, same as it
        // already does for every OTHER project's tasks above.
        start_date: overrides?.get(t.id) ?? (t.start_standard_auto === false ? t.start_date : (t.start_date_standard ?? t.start_date)),
        current_due_date: t.current_due_date,
        estimated_hours: t.estimated_hours,
        sort_order: t.sort_order,
        is_fixed_schedule: !!t.work_type_id && fixedWorkTypeIds.has(t.work_type_id),
      })),
    ];
  }

  // Theoretical/Full-Capacity same-person day-packing (2026-08-26,
  // Sandra: "if Jo still has 4.5 hours left for Aug 5, then this next
  // task can start on the same day with overflow to the following
  // day"). Deliberately project-scoped (unlike buildForwardSchedule
  // below, which is cross-project) -- Theoretical answers "what does
  // THIS project's own plan look like at a flat full day".
  //
  // Scheduling-engine audit (2026-08-31), Fix 1 -- THE QUEUE IS LEAVES,
  // NOT ROOTS. This used to filter `!t.parent_task_id` (root tasks only:
  // parents included, sub-tasks excluded), the exact inverse of what
  // buildForwardSchedule does for Forecasted (`parentTaskIds` drops
  // parents and schedules leaves). Two consequences, both live bugs:
  // (a) every sub-task missed the queue entirely and silently fell into
  // computeEntry's defensive solo flat-rate fallback, so Theoretical
  // day-packing simply did not exist inside a parent group; (b) a
  // parent's rolled-up hours (which are just the SUM of its children's)
  // were consumed by a phantom queue entry that buildChain then threw
  // away and re-derived from the children -- so a parent's hours were
  // charged against its assignee's Theoretical day capacity on top of
  // the children's own, pushing that person's other root tasks later
  // for no reason visible anywhere on screen. Both modes now schedule
  // the same set of tasks (leaves) and derive parents identically
  // (min/max across children, in buildChain).
  function buildTheoreticalTasksForSched(overrides: StartOverrides): FullCapacityQueueTask[] {
    const out: FullCapacityQueueTask[] = [];
    for (const t of tasks) {
      if (hasChildren(t.id)) continue; // parents are derived from children, never queued
      if (!t.assignee_id) continue;
      if (isLockedStatus(t.status)) continue;
      if ((t.estimated_hours ?? 0) <= 0) continue;
      const raw = overrides?.get(t.id) ?? (t.start_date_full ? t.start_date_full.slice(0, 10) : null);
      if (!raw) continue;
      const own = raw.slice(0, 10);
      out.push({
        id: t.id,
        estimatedHours: t.estimated_hours ?? 0,
        ownStartDateStr: own,
        // Bugfix (2026-08-26, Sandra: Joseph's Task 3/4 still weren't
        // packing after the first fix): only a task that's ACTUALLY
        // dependency-linked gets a real floor here -- an ordinary,
        // unconstrained sibling's stored start_date_full is just whatever
        // default it happened to get at creation time, not a genuine
        // constraint, so it must NOT block the live packer from pulling
        // it earlier. See FullCapacityQueueTask's doc comment.
        floorDateStr: dependsOnIdsFor(t.id).length > 0 ? own : undefined,
        sortOrder: t.sort_order ?? null,
        isFixedSchedule: !!t.work_type_id && fixedWorkTypeIds.has(t.work_type_id),
      });
    }
    return out;
  }

  function makeSchedContext(overrides: StartOverrides): SchedContext {
    const effTasks = buildEffectiveTasksForSched(overrides);
    return {
      effTasks,
      parentIds: new Set(effTasks.filter((t) => t.parent_task_id).map((t) => t.parent_task_id as string)),
      theoTasks: buildTheoreticalTasksForSched(overrides),
      forward: new Map(),
      theoretical: new Map(),
    };
  }

  function scheduleFor(ctx: SchedContext, personId: string): ReturnType<typeof buildForwardSchedule> {
    let sched = ctx.forward.get(personId);
    if (!sched) {
      const person = people.find((p) => p.id === personId);
      if (!person) return { perDay: new Map(), taskDueDates: new Map(), taskStartDates: new Map() };
      sched = buildForwardSchedule({
        personId,
        fromDateStr: today,
        tasks: ctx.effTasks,
        parentTaskIds: ctx.parentIds,
        isCompleteStatus: isCompleteStatusForSched,
        projects: effectiveProjectsForSched,
        person: { id: person.id, daily_capacity_hours: person.daily_capacity_hours },
        holidaySet,
        availability: schedAvailability,
        maxDaysGuard: 365,
        // Bugfix (2026-08-26, Sandra: Task 1 started 08/03 but Forecasted
        // End showed today instead of 08/04): WBS Planning's own
        // Forecasted table should schedule from a task's REAL Start date
        // even when it's in the past, unlike Utilization.tsx's "today and
        // future" grid (this scheduler's other caller, which keeps the old
        // floor-at-today behavior on purpose).
        floorEffectiveStartAtFromDate: false,
        rowOrderFirstProjectIds: isLifecycle && projectId ? new Set<string>([projectId]) : undefined,
        // phase127n: other projects' work is reserved exactly as the
        // Committed row shows it (even spread, overbooking stays put), so a
        // free day in Available bandwidth is a day this project can use.
        reserveAsSpread: (x) => x.project_id !== projectId,
        // phase127o: don't start a task in a sliver of a day (< 1h free).
        minStartFreeHours: 1,
      });
      ctx.forward.set(personId, sched);
    }
    return sched;
  }

  function theoreticalScheduleFor(ctx: SchedContext, personId: string): ReturnType<typeof packFullCapacityQueue> {
    let sched = ctx.theoretical.get(personId);
    if (!sched) {
      sched = packFullCapacityQueue(
        ctx.theoTasks.filter((t) => tasks.find((x) => x.id === t.id)?.assignee_id === personId),
        holidaySet,
        FULL_CAPACITY_DAILY_HOURS
      );
      ctx.theoretical.set(personId, sched);
    }
    return sched;
  }

  // The one context the on-screen table renders from.
  const liveSched = makeSchedContext(null);

  function nextWorkingDayAfter(dateStr: string, holidays: HolidaySet): string {
    let d = addDays(parseLocalDate(dateStr), 1);
    while (!isWorkingDay(d, holidays)) d = addDays(d, 1);
    return toISO(d);
  }

  // Per-task, per-mode End-date calculator -- a task's own Start date
  // (stored, freely editable) plus its Estimated hours, run through
  // whichever mode's flat daily rate. Manual and Capacity-Based are
  // deliberately independent of every other task (Sandra confirmed:
  // simpler, predictable, lets tasks genuinely overlap/parallelize --
  // the utilization heat-map below is where over-allocation actually
  // shows up, not a scheduling constraint here). Full Capacity /
  // Theoretical is the one exception (2026-08-26): it packs same-person,
  // same-project siblings into each other's same-day leftover capacity
  // via theoreticalScheduleFor above, since it's meant to represent the
  // optimistic "every available hour actually gets used" reference.
  // phase127f helpers for the Forecasted Start/End tooltips.
  function assigneeFirstName(t: TaskRow): string {
    const n = people.find((p) => p.id === t.assignee_id)?.name ?? "The assignee";
    return n.split(" ")[0];
  }
  function placementTooltip(t: TaskRow, entry: ChainEntry): string {
    if (!entry.placement?.length) return "Placed into the assignee's free hours after their other committed work.";
    const who = assigneeFirstName(t);
    const parts = entry.placement.map((p) => `${formatDate(p.date)}: ${p.hours}h`).join(", ");
    const waited = entry.floorStart && entry.floorStart < entry.start ? ` ${who} is fully booked from ${formatDate(entry.floorStart)} until ${formatDate(entry.start)}.` : "";
    return `Fits into ${who}'s free hours after other committed work (${parts}).${waited} Type an End date to spread hours evenly instead.`;
  }

  function computeEntry(t: TaskRow, mode: Mode, ctx: SchedContext): ChainEntry | null {
    // Phase 12 (2026-08-21): Sandra -- "add a table for Manual... the
    // manual timetable would basically reflect Capacity-Based by
    // default, meaning any changes can only be done in Manual... don't
    // allow edits in the start/end dates of Capacity-Based and Full
    // Effort." Capacity-Based is now a pure, always-computed reference
    // (no draft field, never overridable); Manual is the only place a
    // typed date wins, and it reuses the exact start_date_standard/
    // start_standard_auto columns that used to carry Capacity-Based's
    // in-place override (Phase 7) -- Capacity-Based never needed that
    // draft field for anything except the override it can no longer
    // have, so repurposing it here is zero-migration.
    if (mode === "manual") {
      // Done tasks: dates are historical fact, same as every mode.
      if (isLockedStatus(t.status) && t.current_due_date) {
        const start = (t.start_date_standard ?? t.current_due_date).slice(0, 10);
        const end = t.current_due_date.slice(0, 10);
        const durationDays = workingDaysBetween(parseLocalDate(start), parseLocalDate(end), holidaySet).length;
        return { start, end, durationDays };
      }
      const hours = t.estimated_hours;
      if (hours === null || hours === undefined) return null;
      if (!t.assignee_id) return null;
      const sched = scheduleFor(ctx, t.assignee_id);
      const schedStart = sched.taskStartDates.get(t.id);
      const schedEnd = sched.taskDueDates.get(t.id);
      // Touched -- the typed Start always wins, walked forward at a flat
      // daily rate (same math as Full Effort) rather than deferring to
      // the person's whole-queue position. Capacity-Based's own answer
      // is still carried along as suggestedStart/suggestedEnd purely so
      // the UI can flag the deviation.
      if (t.start_standard_auto === false && t.start_date_standard) {
        const start = t.start_date_standard.slice(0, 10);
        // Phase 19 (2026-08-24, Sandra: "15 planned hours but expected to
        // be done in 3 days -- should be spread across 5 hours for 3
        // days"): when an End date has also been typed, spread the
        // task's hours evenly across every working day from Start to
        // that End, instead of the flat 7.5h/day fallback below. This
        // needs no changes anywhere else -- Utilization's default
        // "Realistic" view already spreads a task's estimated hours
        // evenly across its own start_date/current_due_date window, so
        // once Save writes this End into current_due_date, the 5h/day
        // heat-map shows up automatically.
        // Fix 6 (2026-08-31): an End that predates the Start is never a
        // real window -- ignore it and fall through to the flat-rate calc
        // below rather than reporting a bogus 1-day duration. Belt-and-
        // braces alongside the two UI guards, since legacy rows written
        // before those guards existed can still hold one.
        if (t.manual_end_date && t.manual_end_date.slice(0, 10) >= start) {
          const end = t.manual_end_date.slice(0, 10);
          const durationDays = Math.max(1, workingDaysBetween(parseLocalDate(start), parseLocalDate(end), holidaySet).length);
          return {
            start,
            end,
            durationDays,
            avgHoursPerDay: Math.round((hours / durationDays) * 100) / 100,
            isOverridden: true,
            suggestedStart: schedStart,
            suggestedEnd: schedEnd,
          };
        }
        const r = fullCapacityScenario(hours, start, holidaySet);
        return {
          start,
          end: r.dueDate,
          durationDays: r.wholeDays,
          rawDays: r.rawDays,
          isOverridden: true,
          suggestedStart: schedStart,
          suggestedEnd: schedEnd,
        };
      }
      // Not yet touched -- mirror Capacity-Based's live suggestion
      // exactly, so Manual always "reflects Capacity-Based by default."
      if (!schedStart || !schedEnd) return null;
      const durationDays = workingDaysBetween(parseLocalDate(schedStart), parseLocalDate(schedEnd), holidaySet).length;
      const placement: { date: string; hours: number }[] = [];
      for (const [date, day] of sched.perDay) {
        const h = day.taskHours.get(t.id);
        if (h && h > 0) placement.push({ date, hours: Math.round(h * 100) / 100 });
      }
      placement.sort((a, b) => (a.date < b.date ? -1 : 1));
      const floorRaw = t.start_date_standard ?? t.start_date;
      return { start: schedStart, end: schedEnd, durationDays, floorStart: floorRaw ? floorRaw.slice(0, 10) : undefined, placement };
    }

    if (mode === "standard") {
      // Capacity-Based: ALWAYS this assignee's whole-queue forward walk
      // (memoized per person) -- read-only, never overridable. Manual
      // (above) is the only mode where a human date can win now.
      if (isLockedStatus(t.status) && t.current_due_date) {
        const end = t.current_due_date.slice(0, 10);
        const start = (t.start_date_standard ?? end).slice(0, 10);
        const durationDays = workingDaysBetween(parseLocalDate(start), parseLocalDate(end), holidaySet).length;
        return { start, end, durationDays };
      }
      const hours = t.estimated_hours;
      if (hours === null || hours === undefined) return null;
      if (!t.assignee_id) return null;
      const sched = scheduleFor(ctx, t.assignee_id);
      const schedStart = sched.taskStartDates.get(t.id);
      const schedEnd = sched.taskDueDates.get(t.id);
      if (!schedStart || !schedEnd) return null;
      const durationDays = workingDaysBetween(parseLocalDate(schedStart), parseLocalDate(schedEnd), holidaySet).length;
      return { start: schedStart, end: schedEnd, durationDays };
    }

    // full_capacity: flat daily rate from its own auto-derived Start
    // (start_date_full/start_full_auto) -- also read-only now; it only
    // ever moves via the dependency auto-sync effect, never a direct
    // edit, so there's no override concept to worry about here either.
    const start = t.start_date_full ? t.start_date_full.slice(0, 10) : null;
    if (!start) return null;
    // Fix (2026-09-03, Sandra): Theoretical is a fixed hypothetical model
    // ("how long would this take at full capacity"), NOT a tracker of what
    // actually happened -- unlike Forecasted/Capacity-Based above, it must
    // NOT collapse to a task's real actual dates once marked Done. Doing so
    // was silently changing a task's Theoretical duration after completion
    // (e.g. 1 day -> 3 days), which then showed up as a bogus "+Nd" Changes
    // vs Baseline tag with no real schedule change behind it. Theoretical
    // now always computes its own hypothetical duration, Done or not.
    const hours = t.estimated_hours;
    if (hours === null || hours === undefined) return null;
    // Bugfix (2026-08-26, Sandra): an unassigned task has no one to
    // share a queue with, so it keeps the old solo flat calc. Every
    // assigned task now packs into its assignee's shared same-project
    // queue instead (theoreticalScheduleFor above) -- a person's OWN
    // leftover same-day capacity gets used by their next task rather
    // than every task getting its own untouched day regardless of how
    // little of the previous day it actually needed.
    if (!t.assignee_id) {
      const r = fullCapacityScenario(hours, start, holidaySet);
      return { start, end: r.dueDate, durationDays: r.wholeDays, rawDays: r.rawDays };
    }
    const sched = theoreticalScheduleFor(ctx, t.assignee_id);
    const schedStart = sched.starts.get(t.id);
    const schedEnd = sched.ends.get(t.id);
    if (!schedStart || !schedEnd) {
      // Shouldn't normally happen (every task with hours+assignee+start
      // gets queued above) -- defensive fallback to the old solo calc
      // rather than silently going blank.
      const r = fullCapacityScenario(hours, start, holidaySet);
      return { start, end: r.dueDate, durationDays: r.wholeDays, rawDays: r.rawDays };
    }
    const durationDays = workingDaysBetween(parseLocalDate(schedStart), parseLocalDate(schedEnd), holidaySet).length;
    return { start: schedStart, end: schedEnd, durationDays };
  }

  // Builds the full per-mode map: leaf tasks computed directly from their
  // own Start date; a parent task's entry is then derived as the
  // min(start)/max(end) span across its own sub-tasks (never computed
  // from its own Start field directly, same as Est. hrs).
  function buildChain(mode: Mode, ctx: SchedContext = liveSched): Map<string, ChainEntry | null> {
    const result = new Map<string, ChainEntry | null>();
    for (const t of orderedTasks) {
      if (t.depth === 0 && hasChildren(t.id)) continue; // parents handled below
      result.set(t.id, computeEntry(t, mode, ctx));
    }
    for (const t of orderedTasks) {
      if (t.depth !== 0 || !hasChildren(t.id)) continue;
      const children = orderedTasks.filter((c) => c.depth === 1 && c.parent_task_id === t.id);
      const entries = children.map((c) => result.get(c.id)).filter((e): e is ChainEntry => !!e);
      if (entries.length === children.length && entries.length > 0) {
        const start = entries.reduce((min, e) => (e.start < min ? e.start : min), entries[0].start);
        const end = entries.reduce((max, e) => (e.end > max ? e.end : max), entries[0].end);
        const durationDays = workingDaysBetween(parseLocalDate(start), parseLocalDate(end), holidaySet).length;
        result.set(t.id, { start, end, durationDays });
      } else {
        result.set(t.id, null);
      }
    }
    return result;
  }

  const fullChain = buildChain("full_capacity");
  const standardChain = buildChain("standard");
  // Phase 12 (2026-08-21): Manual is now its own real Mode/column (not a
  // conditional override folded into Capacity-Based) -- see computeEntry
  // above for the mirror-then-freeze behavior.
  const manualChain = buildChain("manual");
  const chainByMode: Record<Mode, Map<string, ChainEntry | null>> = {
    full_capacity: fullChain,
    standard: standardChain,
    manual: manualChain,
  };
  // Phase 9/10 simplified by Phase 12: Capacity-Based is now ALWAYS the
  // pure queue-suggested chain (never overridable), so the Utilization
  // snapshot's "Capacity-Based" preview and "Manual" preview can just
  // point straight at chainByMode.standard/chainByMode.manual -- no
  // separate ignoreOverride variant needed anymore.
  function previewChainFor(m: UtilPreviewMode): Map<string, ChainEntry | null> | null {
    if (m === "actual") return null;
    if (m === "full_capacity") return fullChain;
    if (m === "standard_suggested") return standardChain;
    return manualChain; // "standard_committed"
  }


  // Phase 2 (2026-07-28): builds the exact per-task snapshot the
  // lock/apply/decide RPCs persist. Deliberately reuses the SAME
  // fullChain/standardChain maps already computed above for the on-screen
  // table -- rather than recomputing scheduling in SQL (which would
  // duplicate refreshDates'/computeEntry's real business logic in two
  // places and risk drift), the RPC just persists whatever is already
  // showing on screen at the moment of Lock/Apply/Close.
  // Phase 12 (2026-08-21): the baseline snapshot's JSON shape still only
  // has ONE non-Full-Effort slot (start_date_standard/end_date_standard --
  // no DB/RPC schema change made for this). When Manual is the active
  // Scoping Effort mode, that slot now carries Manual's own dates instead
  // of pure Capacity-Based's -- exactly mirroring how Manual reuses the
  // tasks table's start_date_standard/start_standard_auto columns
  // in-place rather than getting its own. decide_baseline_request's SQL
  // was updated to match (reads whichever mode is <> 'full_capacity' from
  // this same slot).
  function buildTaskSnapshotPayload() {
    const modeChain = activeMode === "manual" ? manualChain : standardChain;
    return orderedTasks.map((t) => {
      const fullEntry = fullChain.get(t.id);
      const modeEntry = modeChain.get(t.id);
      return {
        task_id: t.id,
        parent_task_id: t.parent_task_id,
        name: t.name,
        estimated_hours: t.estimated_hours,
        assignee_name: people.find((p) => p.id === t.assignee_id)?.name ?? null,
        effort: t.effort,
        depends_on: dependsOnIdsFor(t.id),
        start_date_full: fullEntry?.start ?? null,
        end_date_full: fullEntry?.end ?? null,
        start_date_standard: modeEntry?.start ?? null,
        end_date_standard: modeEntry?.end ?? null,
        status: t.status,
      };
    });
  }

  // Phase 6 (2026-08-21): replaces handleLockBaseline/handleStartRevision/
  // handleApplyRevision/handleDiscardRevision/handleRebaseline -- ONE
  // request type now covers both the first-ever baseline (from Draft) and
  // any later re-baseline (from Baseline Locked/Changed After Baseline).
  // No task snapshot built here -- decide_baseline_request needs a FRESH
  // snapshot taken at approval time (built by whoever clicks Approve, see
  // handleDecideBaselineRequest below), not at request time, same pattern
  // Close's request/decide split already uses.
  // phase157d (2026-10-06, Sandra): Draft dates are tentative, but once the
  // project starts they become commitments. Warn (owner can override) when
  // open tasks would start life already past their date.
  function pastDatedOpenTasks() {
    const modeChain = activeMode === "manual" ? manualChain : standardChain;
    const today = toISO(new Date());
    return orderedTasks.filter((t) => {
      if (hasChildren(t.id) || t.status === "Done" || t.status === "Cancelled") return false;
      const end = modeChain.get(t.id)?.end ?? t.current_due_date?.slice(0, 10) ?? null;
      return !!end && end < today;
    });
  }

  // 2026-10-08 (Sandra, item F): every Start Project check now runs at once
  // (lib/startProjectChecklist.ts) and shows in ONE checklist dialog instead
  // of a chain of one-at-a-time pop-ups. Same rules as before: the dated
  // history of each rule (project details, placeholder names / hours /
  // dependency conflicts with the Full Access override, leaf Assignee,
  // Output Type, past dates) now lives in that file. The approver runs the
  // same list (forApprover skips Description -- requester-only since
  // 2026-09-07 -- and lets the approver go past the override-able ones).
  function startChecklistGroups(forApprover: boolean): ChecklistGroup[] {
    if (!project) return [];
    return startProjectChecklist({
      project,
      tasks: orderedTasks,
      dependencyConflicts: orderedTasks.filter((t) => dependencyConflict(t, "full_capacity")).map((t) => t.name || "Untitled task"),
      pastDated: pastDatedOpenTasks().map((t) => t.name || "Untitled task"),
      hasUnsavedChanges: forApprover ? false : hasUnsavedChanges,
      forApprover,
      reviewTasksMissingDependency: (isLifecycle && isR1Project(project)) ? reviewTasksMissingDependency(orderedTasks, dependencies, workTypeNameMap(workTypes)) : [],
      extraGroups: forApprover ? [] : lifecycleChecklistGroups(),
    });
  }

  async function handleRequestBaseline() {
    if (!project) return;
    const groups = startChecklistGroups(false);
    if (groups.length) {
      const blocked = checklistBlocks(groups, isFullAccess);
      const choice = await showChecklist({
        title: blocked ? "Can't start the project yet" : "Start Project anyway?",
        message: blocked
          ? "Fix these before sending the Start Project request."
          : groups.some((g) => g.overridable)
          ? "Some tasks aren't ready yet. As a Full Access user you can start the project anyway."
          : "Re-plan the dates first, or request start anyway.",
        groups,
        canOverride: isFullAccess,
        proceedLabel: "Start anyway",
      });
      if (choice !== "proceed") return;
    }
    // 2026-08-27 (Sandra: rename Lock Baseline -> Start Project, remove
    // Re-baseline): this action is now only ever reachable from Draft
    // (see canRequestBaseline above), so the old isFirstBaseline branch
    // that handled a second/later re-baseline request no longer applies.
    if (
      !(await confirm({
        title: "Send Start Project request?",
        message: `Your supervisor will be asked to approve the ${MODE_LABEL[activeMode]} plan. Once approved, it becomes the project's official commitment.`,
        confirmLabel: "Send request",
      }))
    )
      return;
    // Same bugfix class as addTopLevelTask above -- flush staged edits
    // first so they are not silently discarded by this action's own
    // loadAll(), and so the baseline captures what is actually saved.
    const flushedBeforeRequest = await flushPendingEdits();
    if (!flushedBeforeRequest) return;
    setWorkflowBusy(true);
    const { error } = await supabase.rpc("request_baseline_approval", { p_project_id: project.id, p_reason: null });
    setWorkflowBusy(false);
    if (error) {
      await alert(friendlyError("send the Start Project request", error));
      return;
    }
    await loadAll();
  }

  async function handleDecideBaselineRequest(approve: boolean) {
    if (!project || !pendingBaselineRequest) return;
    if (!approve) {
      // 2026-09-08 (Sandra: predefined decline reasons + optional notes,
      // required only when "Other" is picked) -- a plain confirm() can't
      // hold form fields, so Reject now opens rejectDialogOpen's own
      // small modal instead of going straight to the RPC. That modal's
      // own submit button (submitRejectBaselineRequest below) is what
      // actually calls decide_baseline_request.
      setRejectReason("");
      setRejectNotes("");
      setRejectDialogOpen(true);
      return;
    }
    // 2026-10-08 (Sandra, item F): the approver now sees the SAME checklist
    // as the requester (it used to re-check only six project fields + past
    // dates). Description is still skipped here (2026-09-07: "required from
    // the project owner ... not the approver of baseline"); the
    // override-able task issues show as warnings the approver may accept.
    const groups = startChecklistGroups(true);
    if (groups.length) {
      const blocked = checklistBlocks(groups, true);
      const choice = await showChecklist({
        title: blocked ? "Can't approve yet" : "Approve anyway?",
        message: blocked ? "These need fixing in the plan before the project can start." : "Check these before you approve.",
        groups,
        canOverride: true,
        proceedLabel: "Approve anyway",
      });
      if (choice !== "proceed") return;
    }
    if (
      !(await confirm({
        title: "Approve Start Project?",
        message: "The current plan becomes the project's official commitment and the project is marked as started.",
        confirmLabel: "Approve",
        danger: false,
      }))
    )
      return;
    // Flush first -- same reasoning as handleRequestBaseline above: the
    // snapshot this sends should match what is actually saved, and this
    // action's own loadAll() must not discard unrelated staged edits.
    const flushedBeforeDecide = await flushPendingEdits();
    if (!flushedBeforeDecide) return;
    setWorkflowBusy(true);
    const { error } = await supabase.rpc("decide_baseline_request", {
      p_request_id: pendingBaselineRequest.id,
      p_approve: true,
      p_reason: null,
      p_mode: activeMode,
      p_tasks: buildTaskSnapshotPayload(),
    });
    setWorkflowBusy(false);
    if (error) {
      await alert(friendlyError("approve this request", error));
      return;
    }
    await loadAll();
  }

  // 2026-09-08: the Reject-dialog's own submit -- see handleDecideBaselineRequest
  // above for why this is separate from the approve path. rejectReason is
  // required (one of declineReasonOptions); rejectNotes is optional
  // EXCEPT when rejectReason is exactly "Other", where it's required
  // (Sandra: "always put notes as optional then require if others is
  // selected").
  async function submitRejectBaselineRequest() {
    if (!project || !pendingBaselineRequest) return;
    if (!rejectReason) {
      await alert({ title: "Pick a reason", message: "Choose a reason before you reject this request." });
      return;
    }
    if (rejectReason === "Other" && !rejectNotes.trim()) {
      await alert({ title: "Add a note", message: `Notes are required when the reason is "Other".` });
      return;
    }
    const flushedBeforeDecide = await flushPendingEdits();
    if (!flushedBeforeDecide) return;
    setWorkflowBusy(true);
    const { error } = await supabase.rpc("decide_baseline_request", {
      p_request_id: pendingBaselineRequest.id,
      p_approve: false,
      p_reason: rejectNotes.trim() || null,
      p_mode: activeMode,
      p_tasks: buildTaskSnapshotPayload(),
      p_decline_reason: rejectReason,
    });
    setWorkflowBusy(false);
    if (error) {
      await alert(friendlyError("reject this request", error));
      return;
    }
    setRejectDialogOpen(false);
    setRejectReason("");
    setRejectNotes("");
    await loadAll();
  }

  async function handleRequestClosure() {
    if (!project) return;
    // phase135 (Sandra 2026-10-04): a project with no tasks can't be closed
    // -- add the tasks if work happened, otherwise delete the project.
    if (!tasks.some((t) => !t.is_archived)) {
      const del = await confirm({
        title: "This project has no tasks",
        message: "A project can't be closed without tasks. If work happened, add the tasks first. If not, move the project to Archive.",
        confirmLabel: "Move to Archive",
        cancelLabel: "I'll add tasks",
        danger: true,
      });
      if (!del) return;
      const { blocked } = await splitByArchivePermission("project", [project.id]);
      if (blocked.length) {
        await alert({ title: "Can't move to Archive", message: blockedDeleteMessage("project", [project.name], 0) });
        return;
      }
      const { error } = await archiveItem("project", project.id);
      if (error) {
        await alert(friendlyError("move the project to Archive", error));
        return;
      }
      navigate("/projects?tab=projects");
      return;
    }
    // Actual Close Date defaults to the latest task completion date when
    // the requester hasn't picked one.
    if (!project.actual_close_date) {
      const d = defaultActualCloseDate();
      if (d) {
        const { error: acdErr } = await supabase.from("projects").update({ actual_close_date: d }).eq("id", project.id);
        if (!acdErr) {
          project.actual_close_date = d;
          setProject((prev) => (prev ? { ...prev, actual_close_date: d } : prev));
        }
      }
    }
    // Sandra, 2026-08-26: "before requesting to close -- all details are
    // encoded like project status, phase, category, priority, source and
    // complexity -- technically all that requires manual input." These
    // are all set on the Projects & Tasks list (not this page), so
    // there's no in-context prompt nudging someone to fill them in
    // before they get here -- gate closure on them explicitly instead of
    // letting a project close with silently-blank properties.
    const missingProjectFields: string[] = [];
    if (!project.status) missingProjectFields.push("Status");
    if (!project.category) missingProjectFields.push("Category");
    if (!project.priority) missingProjectFields.push("Priority");
    if (!project.source_id) missingProjectFields.push("Source");
    if (!project.effort_level) missingProjectFields.push("Complexity");
    // 2026-09-07 (Sandra: "for those baseline that are already locked
    // make it mandatory before closing a project") -- covers projects
    // that were baselined before this field existed and so never hit
    // the Start Project gate above.
    if (!project.description) missingProjectFields.push("Description");
    // 2026-09-07 (Sandra: "confirm when the project was actually closed"
    // + "ask for lesson learned, what worked and what did not work") --
    // same required-before-closure treatment as the fields above. Sign
    // Off date itself is NOT gated here -- it's stamped automatically at
    // approval (project_closeouts.closed_at), not something anyone fills
    // in.
    if (!project.actual_close_date) missingProjectFields.push("Actual Project Close Date");
    if (!project.lessons_learned_worked) missingProjectFields.push("Lessons Learned (What Worked)");
    if (!project.lessons_learned_not_worked) missingProjectFields.push("Lessons Learned (What Didn't Work)");
    if (missingProjectFields.length) {
      await alert({
        title: "Project details missing",
        message: "Fill these in on the Projects & Tasks list before sending the Close Project request.",
        items: missingProjectFields.map((f) => `**${f}**`),
      });
      return;
    }
    // Sandra, 2026-08-26: "output count will be required on project close
    // request and approval" -- unlike Output Type (required at Baseline),
    // Output Count is allowed to stay blank right up until closure.
    // 2026-09-07 (bugfix): parent/grouping rows are exempt, same as the
    // missingOutputType check above -- a parent's own output_count is
    // locked/blank by design (see the InlineNumber editable={canEditWbs
    // && !isParent} a few hundred lines down), so this was flagging every
    // baselined project's parent tasks as "missing" and permanently
    // blocking closure until this fix.
    const missingOutputCount = orderedTasks.filter(
      (t) =>
        // phase163: only counted output types need a number (1+); cancelled
        // tasks and "No Deliverable" types are skipped.
        t.status !== "Cancelled" &&
        outputTypes.find((o) => o.id === t.output_type_id)?.counts_deliverable !== false &&
        (t.output_count === null || t.output_count === undefined || t.output_count < 1) &&
        !(t.depth === 0 && hasChildren(t.id))
    );
    if (missingOutputCount.length) {
      await alert({
        title: "Tasks need an Output Count",
        message: `${missingOutputCount.length} task(s) need an **Output Count** of 1 or more before you can send the Close Project request.`,
        items: missingOutputCount.map((t) => t.name || "Untitled task"),
      });
      return;
    }
    // Hard gate (2026-09-21, Sandra: "how come this project was closed
    // when there are tasks that are still not tagged as complete?" --
    // found on P-0028, closed with 2 tasks stuck at Not Started).
    // Closing a project used to only check the project-level fields and
    // Output Count above -- task STATUS itself was never checked, so a
    // request could go out (and get approved) with real work still
    // undone. Same isCompleteStatusForSched predicate already used to
    // decide whether a task counts as "done" for scheduling purposes --
    // Done or Cancelled both count, since Cancelled is the app's
    // deliberate "this was scoped but abandoned" state, not incomplete
    // work.
    const notDoneTasks = orderedTasks.filter((t) => !isCompleteStatusForSched(t.status));
    if (notDoneTasks.length) {
      await alert({
        title: "Some tasks are still open",
        message: `${notDoneTasks.length} task(s) aren't Done or Cancelled yet. Finish or cancel them before closing the project.`,
        items: notDoneTasks.map((t) => t.name),
      });
      return;
    }
    if (
      !(await confirm({
        title: "Send Close Project request?",
        message: `Your supervisor will be asked to approve closing "${project.name}" with its current plan.`,
        confirmLabel: "Send request",
      }))
    )
      return;
    const flushedBeforeClosureRequest = await flushPendingEdits();
    if (!flushedBeforeClosureRequest) return;
    setWorkflowBusy(true);
    const { error } = await supabase.rpc("request_wbs_closure", { p_project_id: project.id });
    setWorkflowBusy(false);
    if (error) {
      await alert(friendlyError("send the Close Project request", error));
      return;
    }
    setClosureFormOpen(false);
    await loadAll();
  }

  async function handleDecideClosure(approve: boolean) {
    if (!project || !pendingClosure) return;
    if (approve) {
      // Same project-level field gate as handleRequestClosure above --
      // an approver shouldn't be able to wave through a closure that's
      // still missing required properties just because the request
      // itself slipped through before this gate existed.
      const missingProjectFields: string[] = [];
      if (!project.status) missingProjectFields.push("Status");
      if (!project.category) missingProjectFields.push("Category");
      if (!project.priority) missingProjectFields.push("Priority");
      if (!project.source_id) missingProjectFields.push("Source");
      if (!project.effort_level) missingProjectFields.push("Complexity");
      if (!project.description) missingProjectFields.push("Description");
      // Same gate as handleRequestClosure above.
      if (!project.actual_close_date) missingProjectFields.push("Actual Project Close Date");
      if (!project.lessons_learned_worked) missingProjectFields.push("Lessons Learned (What Worked)");
      if (!project.lessons_learned_not_worked) missingProjectFields.push("Lessons Learned (What Didn't Work)");
      if (missingProjectFields.length) {
        await alert({
          title: "Project details missing",
          message: "Fill these in on the Projects & Tasks list before approving the Close Project request.",
          items: missingProjectFields.map((f) => `**${f}**`),
        });
        return;
      }
      // Same parent-row exemption as handleRequestClosure above.
      const missingOutputCount = orderedTasks.filter(
      (t) =>
        // phase163: only counted output types need a number (1+); cancelled
        // tasks and "No Deliverable" types are skipped.
        t.status !== "Cancelled" &&
        outputTypes.find((o) => o.id === t.output_type_id)?.counts_deliverable !== false &&
        (t.output_count === null || t.output_count === undefined || t.output_count < 1) &&
        !(t.depth === 0 && hasChildren(t.id))
    );
      if (missingOutputCount.length) {
        await alert({
        title: "Tasks need an Output Count",
        message: `${missingOutputCount.length} task(s) need an **Output Count** of 1 or more before you can approve the Close Project request.`,
        items: missingOutputCount.map((t) => t.name || "Untitled task"),
      });
        return;
      }
      // 2026-09-21 (Sandra): the task-completion gate lives ONLY on the
      // request side (above, handleRequestClosure) -- "before requesting
      // for project close, ideally all of these should have been
      // captured and flagged, so the approver no longer has this gate."
      // A request can't even be SUBMITTED anymore unless every task is
      // already Done/Cancelled, so re-checking it here would just be a
      // redundant blocker on the approver for something the requester
      // already had to clear.
    }
    if (
      !(await confirm(
        // 2026-09-21: "no re-opening" softened to "not meant to be
        // reopened" now that Full Access has an actual Reopen path
        // (handleReopenProject below) -- the old wording was flatly
        // wrong the moment that shipped.
        approve
          ? {
              title: "Approve Close Project?",
              message: "The project is closed with its current plan. Closed projects aren't meant to be reopened casually.",
              confirmLabel: "Approve",
            }
          : {
              title: "Reject Close Project request?",
              message: "The project stays open and the request is sent back.",
              confirmLabel: "Reject",
              danger: true,
            }
      ))
    )
      return;
    const flushedBeforeClosureDecide = await flushPendingEdits();
    if (!flushedBeforeClosureDecide) return;
    setWorkflowBusy(true);
    const { error } = await supabase.rpc("decide_wbs_closure", {
      p_request_id: pendingClosure.id,
      p_approve: approve,
      p_reason: null,
      p_tasks: buildTaskSnapshotPayload(),
    });
    setWorkflowBusy(false);
    if (error) {
      await alert(friendlyError(approve ? "approve this request" : "reject this request", error));
      return;
    }
    await loadAll();
  }

  // 2026-09-21 (Sandra: "allow admin permission to re-open projects") --
  // Full Access only (see reopen_wbs_closure's own check, phase52_migration.sql;
  // deliberately narrower than canDecideClosure, since undoing a signed-off
  // Final Scope is a bigger deal than deciding a closure the first time).
  // Sets wbs_status back to baseline_locked server-side; this project's
  // Baseline/task data is untouched, and the original project_closeouts
  // row is kept as historical record.
  async function handleReopenProject() {
    if (!project) return;
    if (
      !(await confirm({
        title: "Reopen this project?",
        message: `"${project.name}" goes back to started and can be edited again. The original closure stays on record.`,
        confirmLabel: "Reopen project",
      }))
    )
      return;
    setWorkflowBusy(true);
    const { error } = await supabase.rpc("reopen_wbs_closure", { p_project_id: project.id });
    setWorkflowBusy(false);
    if (error) {
      await alert(friendlyError("reopen the project", error));
      return;
    }
    await loadAll();
  }

  // Round 11 (Sandra): the project's own Start date is now MANUAL again --
  // "the user can plot the start onset in the top bar. Start will no
  // longer depend on the earliest start of task." Reversing the earlier
  // "derived from earliest task Start" model was necessary once Full
  // Effort and Conservative Effort got their own independent Start
  // fields below -- there's no longer one single "earliest task start" to
  // derive from anyway (Full's earliest and Conservative's earliest can
  // differ). `project.start_date` is just a plain editable anchor now,
  // used as the fallback Start for the very first task in each mode's
  // chain when there's nothing earlier to chain from.
  const utilAnchorDate = fallbackStartDate;

  // Scroll today's column into view whenever it's part of the currently
  // shown window. Must run unconditionally on every render (React's Rules
  // of Hooks) -- this component has an early `if (loading) return ...`
  // further down, so this hook has to live BEFORE that gate, not next to
  // the `utilDays` variable it conceptually belongs with further down
  // (that placement caused a "Rendered more hooks than during the
  // previous render" crash the first time this shipped: 0 hooks ran on
  // the loading-gated first render, then 1 more once loading finished).
  // Recomputes the day window inline rather than depending on the later
  // `utilDays` variable, which isn't in scope yet at this point in the
  // component.
  useEffect(() => {
    const el = utilSnapshotScrollRef.current;
    if (!el) return;
    const windowStart = addDays(parseLocalDate(utilAnchorDate), utilWindowOffset * UTIL_WINDOW_DAYS);
    const days = Array.from({ length: UTIL_WINDOW_DAYS }, (_, i) => addDays(windowStart, i));
    const todayIso = toISO(new Date());
    const idx = days.findIndex((d) => toISO(d) === todayIso);
    if (idx === -1) return;
    // Bugfix (2026-08-26, Sandra: "when adjusting the person name [column
    // width] the scenario header moves too"): this effect used to also
    // re-run on every utilPersonColW change -- which fires on every
    // single mousemove while dragging the Person column's resize handle.
    // Each re-run redid the "is today's column still visible" check with
    // the mid-drag width and, whenever that check failed even for one
    // frame, forcibly reset el.scrollLeft -- yanking the whole date grid
    // horizontally as a side effect of resizing, which is what actually
    // looked like the Scenario column "moving." Reading the current
    // width from utilPersonColWRef (kept in sync below, but NOT a
    // dependency here) means this auto-scroll logic still uses an
    // up-to-date width whenever it legitimately runs (window navigation,
    // mount), without re-running mid-drag. Scenario visually sliding
    // along with Person's new width during the drag itself is correct,
    // intentional behavior (see the `left: utilPersonColW` styles below)
    // -- only the scroll-jumping was the bug.
    // Round 3 bugfix (2026-08-27, Sandra: "date columns are clipped --
    // looks like the Scenario column is too wide"): PERSON_COL_W/
    // SCENARIO_COL_W used to be the DECLARED widths (utilPersonColWRef,
    // and a bare 150 constant for Scenario) rather than what Chrome
    // actually renders those two sticky columns at -- confirmed live
    // that both render narrower than declared under this table's auto
    // layout (see the long comment above utilPersonThRef/
    // utilScenarioThRef). Using the REAL measured widths here keeps
    // this effect's sticky-offset math consistent with the actual
    // on-screen sticky footprint instead of a guess that's provably
    // off by ~13-14px.
    const PERSON_COL_W = utilPersonRenderedWRef.current;
    const SCENARIO_COL_W = utilScenarioRenderedWRef.current;
    const DAY_COL_W = 40;
    const targetLeft = PERSON_COL_W + SCENARIO_COL_W + idx * DAY_COL_W;
    // Bugfix (2026-08-26, Sandra: "Aug 3 can't be seen in the snapshot"):
    // this used to unconditionally re-center today's column every time,
    // which on THIS panel (anchored to the project's own start date, not
    // to today -- unlike Utilization.tsx/HoursOverview.tsx's grids,
    // which anchor to today itself) pushed the window's own leftmost
    // dates off-screen to the left whenever today sat deep into the
    // range, even though they were already comfortably visible at the
    // default scrollLeft of 0. Only scroll at all if today's column
    // ISN'T already fully visible at the current position -- keeps the
    // range's start in view whenever today already fits alongside it,
    // and still guarantees today is reachable when it genuinely doesn't.
    //
    // Round 2 bugfix (2026-08-26, Sandra: "at 90% [zoom]... when zooming
    // in it's being cut" -- a date column's own header text was visibly
    // clipped, not just scrolled out of view): PERSON_COL_W + SCENARIO_
    // COL_W (280px) is a STICKY overlay that always occupies the first
    // 280px of the VIEWPORT, regardless of scroll position -- a date
    // column can satisfy the numeric "targetLeft is within [scrollLeft,
    // scrollLeft+clientWidth)" check while actually rendering PARTLY (or
    // fully) underneath that sticky region, since sticky content draws
    // on top of whatever scrolls to those same viewport pixels. The
    // check must require the column to start AT OR AFTER the sticky
    // region's own width, not just at or after scrollLeft.
    const STICKY_OFFSET = PERSON_COL_W + SCENARIO_COL_W;
    const viewStart = el.scrollLeft + STICKY_OFFSET;
    const viewEnd = el.scrollLeft + el.clientWidth;
    if (targetLeft >= viewStart && targetLeft + DAY_COL_W <= viewEnd) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    // Same sticky-offset accounting as the visibility check above --
    // centering within the FULL clientWidth (old math) could land the
    // target column's viewport position back underneath the sticky
    // Person/Scenario columns; centering within the USABLE width
    // (clientWidth - STICKY_OFFSET) instead keeps it clear of them.
    const desired = targetLeft - el.clientWidth / 2 - STICKY_OFFSET / 2 + DAY_COL_W / 2;
    el.scrollLeft = Math.max(0, Math.min(desired, maxScroll));
  }, [utilAnchorDate, utilWindowOffset]);

  // Fixed 2026-07-24 (Sandra: "fix the glitch when adding task in WBS") --
  // the old default-Start logic for a new task only ever looked at the
  // LITERAL last task in the list, which is almost always the most
  // recently added "Untitled task" itself -- with no Est. hrs yet, its
  // chain entry is null, so every SUBSEQUENT new task silently fell back
  // to the project's own Start date instead of chaining after whichever
  // task actually has a real schedule. Walking backwards for the last
  // task that resolves to a real entry fixes this -- blank placeholder
  // rows in between no longer break the chain. Round 11: mode-parameterized
  // now that Full Effort and Conservative Effort each need their own
  // independent "what did the last real task end on" answer.
  async function addTopLevelTask(phaseKeyArg?: unknown) {
    if (!project) return;
    // Used directly as an onClick handler too, so ignore a click event.
    const phaseKey = isLifecycle && typeof phaseKeyArg === "string" ? phaseKeyArg : null;
    // Bugfix (2026-08-24, Sandra: "when adding a task -- all existing
    // tasks become untitled"): this used to call loadAll() right after
    // inserting the new row, which does a full fresh fetch and blows
    // away any edits still only staged in pendingTaskPatches/
    // pendingProjectPatch (name, hours, assignee, etc. typed but not yet
    // Saved) -- every unsaved field on every other task silently reverted
    // to whatever's actually in the DB, which for a freshly-added task is
    // still its literal insert defaults ("Untitled task", no hours). Now
    // flushes those staged edits first, same as Save does, so adding a
    // task can never discard in-progress work on other rows.
    const flushed = await flushPendingEdits();
    if (!flushed) return;
    // phase127f (Sandra: "always ask for a project start date before
    // adding new tasks") -- no Start date, no new task.
    const ensuredStart = await startDatePrompt.ensure(project);
    if (!ensuredStart) return;
    if (!project.start_date) setProject((prev) => (prev ? { ...prev, start_date: ensuredStart } : prev));
    const today = toISO(new Date());
    // phase197b (#23): in an ongoing container a new session starts today --
    // the container's own (locked) start/end dates are long past.
    const anchor = project.is_operational && ensuredStart < today ? today : ensuredStart;
    let defaultStartFull = anchor;
    let defaultStartStandard = anchor;
    // Bugfix (2026-08-26, Sandra: "why is Gemma and Fritzie's task start
    // dates plotted after prior's end date -- I thought if the resource
    // is different then assume parallel work unless tagged with
    // dependencies"): this used to seed a brand-new task's Theoretical
    // default Start via packedFullEffortNextStart(lastResolvedEntry(roots,
    // "full_capacity").end, 0, roots) -- but with newHours hardcoded to 0
    // (a brand-new task has no hours yet), that packing call ALWAYS just
    // returns predecessorEnd unchanged (0 hours always "fits" in whatever
    // room is left), so in practice this simply chained every new task's
    // default Start onto the literal previous root task's END date --
    // unconditionally, regardless of assignee, purely because of list
    // order. Once created with `start_full_auto: true`, nothing ever
    // re-evaluates that default (the dependency-auto-refresh effect above
    // only runs for tasks with a REAL tagged dependency), so it read
    // exactly like a permanent finish-to-start chain between two
    // different people's tasks that were never actually linked. Same
    // reasoning and same fix as the Phase 22 bugfix already applied to
    // Capacity-Based's own default below: stop artificially advancing
    // this floor at all -- every no-dependency task just anchors to the
    // same starting point (this project's own anchor date) like
    // Capacity-Based already does, and real per-person day-packing only
    // ever applies once a task has both a real assignee AND real hours
    // (handled live by the render-time chain computation, not this
    // one-time creation default).
    // Phase 22 bugfix (2026-08-24, Sandra: "How come ... the 4th task
    // [is placed] to start on Sept 2 when there is still available hours
    // remaining on Sept 1 ... given the overlap in the 7.5 hours?"):
    // Capacity-Based used to seed a brand-new task's start_date_standard
    // floor via nextWorkingDayAfter(previous sibling's end) -- ALWAYS the
    // next calendar day, with zero regard for whether that predecessor's
    // own day still had free capacity left. Unlike Full Effort (which has
    // no real per-person queue engine and needs the local
    // packedFullEffortNextStart heuristic above), Capacity-Based already
    // has a genuine one -- buildForwardSchedule -- which does correct
    // real per-day free-capacity packing AND breaks ties by this
    // project's own row order (sort_order) once effectiveStart floors
    // tie. The fix is to stop artificially advancing this floor at all:
    // every no-dependency sibling just anchors to the same starting
    // point (this project's own anchor date), and the real scheduler
    // (buildForwardSchedule, read via computeEntry's "standard" branch)
    // does 100% of the actual packing/placement work from there. See
    // [[project_capaciq_scheduler_tiebreak_fix]] for the same fix applied
    // to the Refresh dates button, which had this exact bug independently
    // duplicated in its own re-seeding logic.
    const defaultDue = project.is_operational ? (project.end_date && project.end_date > today ? project.end_date : today) : project.end_date ?? today;
    // phase126l: started project -> new task needs an Assignee up front.
    let newAssignee: string | null = null;
    if (project.wbs_status !== "draft") {
      newAssignee = await assigneePicker.pick("Assign the new task", me?.id, containerPickOpts());
      if (!newAssignee) return;
    }
    const { data: newTask, error } = await supabase.from("tasks").insert({
      project_id: project.id,
      assignee_id: newAssignee,
      name: "Untitled task",
      status: "Not Started",
      start_date: defaultStartFull, // legacy single field -- convenience placeholder for other pages until Save
      start_date_full: defaultStartFull,
      start_date_standard: defaultStartStandard,
      start_full_auto: true,
      start_standard_auto: true,
      original_due_date: defaultDue,
      current_due_date: defaultDue,
      sort_order: Date.now(),
      ...(phaseKey ? { wbs_phase: phaseKey } : {}),
    }).select("id").single();
    if (error) {
      await alert(friendlyError("create the task", error));
      return;
    }
    if (newTask?.id) setFocusTaskNameId(newTask.id as string);
    await loadAll(true);
  }

  // 2026-10-22 (Sandra): one module per deliverable in Design and Development --
  // no sub-tasks there, and never under a review / sign-off step.
  function subtasksAllowed(t: TaskRow) {
    if (isLifecycle) {
      const ph = taskPhaseById.get(t.parent_task_id ?? t.id) ?? t.wbs_phase ?? null;
      if (ph === "design" || ph === "development") return false;
    }
    return !isReviewStep(t, workTypeNameMap(workTypes));
  }
  async function addSubtask(parent: TaskRow & { depth: number }) {
    if (!subtasksAllowed(parent)) {
      await alert({ title: "No sub-tasks here", message: "Design and Development use one module per deliverable, and review or sign-off steps can't have sub-tasks. To add another deliverable, use Add module." });
      return;
    }
    if (parent.depth > 0) return; // only 2 layers total: parent + 1 sub-task level
    // Same bugfix as addTopLevelTask above -- flush staged edits before
    // this insert's own loadAll() can discard them.
    const flushed = await flushPendingEdits();
    if (!flushed) return;
    // phase127f: same Start-date gate as addTopLevelTask.
    const ensuredStart = await startDatePrompt.ensure(project);
    if (!ensuredStart) return;
    if (!project?.start_date) setProject((prev) => (prev ? { ...prev, start_date: ensuredStart } : prev));
    const projectAnchor = ensuredStart;
    let defaultStartFull = parent.start_date_full ? parent.start_date_full.slice(0, 10) : projectAnchor;
    let defaultStartStandard = parent.start_date_standard ? parent.start_date_standard.slice(0, 10) : projectAnchor;
    // 2026-08-26 bugfix -- same fix as addTopLevelTask above, scoped to
    // this parent's own children: no longer chains a new sub-task's
    // Theoretical default Start after the last sibling's end (list-order
    // based, assignee-blind); it anchors to the parent's own Start
    // instead, matching Capacity-Based's already-fixed behavior below.
    // Phase 22 bugfix -- same fix as addTopLevelTask above, scoped to
    // this parent's own children: no longer advances past a sibling's
    // end for Capacity-Based, since the real scheduler already packs
    // correctly once floors don't artificially skip ahead.
    let newAssignee: string | null = null;
    if (project && project.wbs_status !== "draft") {
      newAssignee = await assigneePicker.pick("Assign the new sub-task", parent.assignee_id, containerPickOpts());
      if (!newAssignee) return;
    }
    const { data: newTask, error } = await supabase.from("tasks").insert({
      project_id: parent.project_id,
      parent_task_id: parent.id,
      assignee_id: newAssignee,
      name: "Untitled sub-task",
      status: "Not Started",
      start_date: defaultStartFull,
      start_date_full: defaultStartFull,
      start_date_standard: defaultStartStandard,
      start_full_auto: true,
      start_standard_auto: true,
      original_due_date: parent.current_due_date,
      current_due_date: parent.current_due_date,
      sort_order: Date.now(),
      ...(isLifecycle && taskPhaseById.get(parent.id) ? { wbs_phase: taskPhaseById.get(parent.id) } : {}),
    }).select("id").single();
    if (error) {
      await alert(friendlyError("add the sub-task", error));
      return;
    }
    if (newTask?.id) setFocusTaskNameId(newTask.id as string);
    await loadAll(true);
  }

  async function addTaskBelow(anchor: TaskRow & { depth: number }) {
    if (!project) return;
    const flushed = await flushPendingEdits();
    if (!flushed) return;
    const ensuredStart = await startDatePrompt.ensure(project);
    if (!ensuredStart) return;
    const siblings = anchor.depth === 0
      ? orderedTasks.filter((x) => x.depth === 0)
      : orderedTasks.filter((x) => x.depth === 1 && x.parent_task_id === anchor.parent_task_id);
    const at = siblings.findIndex((x) => x.id === anchor.id);
    const next = siblings[at + 1];
    const sortOrder = next && anchor.sort_order != null && next.sort_order != null
      ? (anchor.sort_order + next.sort_order) / 2
      : (anchor.sort_order ?? Date.now()) + 500;

    let newAssignee: string | null = null;
    if (project.wbs_status !== "draft") {
      newAssignee = await assigneePicker.pick("Assign the new task", me?.id, containerPickOpts());
      if (!newAssignee) return;
    }
    const start = anchor.depth === 1
      ? (anchor.start_date_standard ?? ensuredStart).slice(0, 10)
      : ensuredStart;
    const { data: newTask, error } = await supabase.from("tasks").insert({
      project_id: project.id,
      parent_task_id: anchor.parent_task_id,
      assignee_id: newAssignee,
      name: anchor.depth === 0 ? "Untitled task" : "Untitled sub-task",
      status: "Not Started",
      start_date: start,
      start_date_full: start,
      start_date_standard: start,
      start_full_auto: true,
      start_standard_auto: true,
      original_due_date: anchor.current_due_date ?? project.end_date ?? toISO(new Date()),
      current_due_date: anchor.current_due_date ?? project.end_date ?? toISO(new Date()),
      sort_order: sortOrder,
      ...(isLifecycle && taskPhaseById.get(anchor.parent_task_id ?? anchor.id) ? { wbs_phase: taskPhaseById.get(anchor.parent_task_id ?? anchor.id) } : {}),
    }).select("id").single();
    if (error) {
      await alert(friendlyError("add the task", error));
      return;
    }
    if (newTask?.id) setFocusTaskNameId(newTask.id as string);
    await loadAll(true);
  }

  async function duplicateTask(t: TaskRow & { depth: number }) {
    if (!project || project.wbs_status === "closed" || isLockedStatus(t.status)) return;
    if (hasChildren(t.id)) {
      await alert({ title: "Can't duplicate a parent task", message: "Parent tasks can't be duplicated with their sub-tasks yet. Duplicate the sub-tasks one by one." });
      return;
    }
    const flushed = await flushPendingEdits();
    if (!flushed) return;
    let dupAssignee = t.assignee_id;
    const dupOpts = containerPickOpts();
    if (project.wbs_status !== "draft" && (!dupAssignee || (dupOpts?.allowedIds && !dupOpts.allowedIds.includes(dupAssignee)))) {
      dupAssignee = await assigneePicker.pick("Assign the duplicated task", me?.id, dupOpts);
      if (!dupAssignee) return;
    }
    const siblings = siblingsFor(t);
    const at = siblings.findIndex((x) => x.id === t.id);
    const next = siblings[at + 1];
    const sortOrder = next && t.sort_order != null && next.sort_order != null
      ? (t.sort_order + next.sort_order) / 2
      : (t.sort_order ?? Date.now()) + 500;
    const { data: newTask, error } = await supabase.from("tasks").insert({
      project_id: t.project_id,
      parent_task_id: t.parent_task_id,
      assignee_id: dupAssignee,
      name: `${t.name || "Untitled task"} copy`,
      status: "Not Started",
      start_date: t.start_date,
      start_date_full: t.start_date_full,
      start_date_standard: t.start_date_standard,
      start_full_auto: t.start_full_auto,
      start_standard_auto: t.start_standard_auto,
      manual_end_date: t.manual_end_date,
      original_due_date: t.current_due_date,
      current_due_date: t.current_due_date,
      estimated_hours: t.estimated_hours,
      work_type_id: t.work_type_id,
      output_type_id: t.output_type_id,
      output_count: t.output_count,
      sort_order: sortOrder,
      ...(isLifecycle && taskPhaseById.get(t.id) ? { wbs_phase: taskPhaseById.get(t.id) } : {}),
    }).select("id").single();
    if (error) {
      await alert(friendlyError("duplicate the task", error));
      return;
    }
    if (newTask?.id) setFocusTaskNameId(newTask.id as string);
    await loadAll(true);
  }

  // #14 (2026-10-14): on new-lifecycle projects, Move up / Move down stays
  // inside the task's phase (use "Move to phase" to change phase).
  function phaseSiblingsFor(t: TaskRow & { depth: number }) {
    const sibs = siblingsFor(t);
    if (!isLifecycle || t.depth > 0) return sibs;
    const ph = taskPhaseById.get(t.id) ?? null;
    return sibs.filter((x) => (taskPhaseById.get(x.id) ?? null) === ph);
  }
  async function moveTaskDirection(t: TaskRow & { depth: number }, direction: -1 | 1) {
    const siblings = phaseSiblingsFor(t);
    const at = siblings.findIndex((x) => x.id === t.id);
    const target = siblings[at + direction];
    if (!target) return;
    await reorderTask(t.id, target.id);
  }

  // 2026-10-04 (QA of the row-menu/bulk Move): one rule set for single and
  // bulk re-parenting so a move can't break the WBS rules --
  //  - closed projects are read-only; Done/Cancelled tasks are locked
  //  - target must be an open top-level task
  //  - a leaf target with logged time can't become a parent (its hours
  //    would be stranded on a roll-up row)
  //  - in a started project, moving the last sub-task out must not leave
  //    an unassigned leaf behind (Start rule: every leaf has an assignee)
  async function moveBlockReason(t: TaskRow & { depth: number }, parentId: string | null, movingIds: Set<string>): Promise<string | null> {
    if (!project || project.wbs_status === "closed") return "This project is closed, so its WBS is read-only.";
    if (isLockedStatus(t.status)) return `"${t.name}" is ${t.status} and locked.`;
    if (hasChildren(t.id)) return `"${t.name}" has sub-tasks. Move or remove its sub-tasks first.`;
    if (parentId === t.parent_task_id) return null;
    if (parentId) {
      const target = tasks.find((x) => x.id === parentId);
      if (!target || target.parent_task_id) return "Tasks can only be moved under a top-level task.";
      if (isLockedStatus(target.status)) return `"${target.name}" is ${target.status}, so nothing can be moved under it.`;
      if (!hasChildren(target.id)) {
        const logged = await loggedHoursOnTasks([target.id]);
        if (logged.entries > 0) return `"${target.name}" already has logged time, so it can't become a parent task.`;
      }
    }
    if (t.parent_task_id && project.wbs_status !== "draft") {
      const oldParent = tasks.find((x) => x.id === t.parent_task_id);
      const remaining = tasks.filter((x) => x.parent_task_id === t.parent_task_id && !movingIds.has(x.id));
      if (oldParent && remaining.length === 0 && !oldParent.assignee_id) {
        return `Moving this would leave "${oldParent.name}" as a task with no assignee. Assign it first.`;
      }
    }
    return null;
  }

  async function moveTaskToParent(t: TaskRow & { depth: number }, parentId: string | null) {
    const blockReason = await moveBlockReason(t, parentId, new Set([t.id]));
    if (blockReason) {
      await alert({ title: "Can't move this task", message: blockReason });
      return;
    }
    const flushedMove = await flushPendingEdits();
    if (!flushedMove) return;
    const nextOrder = Math.max(0, ...orderedTasks.filter((x) => x.parent_task_id === parentId).map((x) => x.sort_order ?? 0)) + 1000;
    const { error } = await supabase.from("tasks").update({ parent_task_id: parentId, sort_order: nextOrder }).eq("id", t.id);
    if (error) {
      await alert(friendlyError("move the task", error));
      return;
    }
    setMoveParentTaskId(null);
    await loadAll(true);
  }

  function selectedTasks(): (TaskRow & { depth: number })[] {
    return orderedTasks.filter((t) => selectedTaskIds.has(t.id));
  }

  async function bulkAssignSelected() {
    if (project?.wbs_status === "closed") return;
    const eligible = selectedTasks().filter((t) => !hasChildren(t.id) && !isLockedStatus(t.status) && t.status !== "Cancelled");
    if (!eligible.length) {
      await alert({ title: "Nothing to assign", message: "Select at least one open task without sub-tasks to assign." });
      return;
    }
    const personId = await assigneePicker.pick(`Assign ${eligible.length} selected task${eligible.length === 1 ? "" : "s"}`);
    if (!personId) return;
    for (const t of eligible) {
      const { error } = await supabase.from("tasks").update({ assignee_id: personId }).eq("id", t.id);
      if (error) {
        await alert(friendlyError(`assign "${t.name}"`, error));
        return;
      }
    }
    clearTaskSelection();
    await loadAll(true);
  }

  async function bulkDuplicateSelected() {
    if (project?.wbs_status === "closed") return;
    const chosen = selectedTasks();
    // Only open leaf tasks; in a started project the copy must carry an
    // assignee (Start rule), so unassigned sources are skipped.
    const started = project?.wbs_status !== "draft";
    const eligible = chosen.filter((t) => !hasChildren(t.id) && !isLockedStatus(t.status) && (!started || !!t.assignee_id));
    if (!eligible.length) {
      await alert({ title: "Nothing to duplicate", message: "Select at least one open task without sub-tasks to duplicate." });
      return;
    }
    const flushed = await flushPendingEdits();
    if (!flushed) return;
    for (const t of eligible) {
      const siblings = siblingsFor(t);
      const at = siblings.findIndex((x) => x.id === t.id);
      const next = siblings[at + 1];
      const sortOrder = next && t.sort_order != null && next.sort_order != null
        ? (t.sort_order + next.sort_order) / 2
        : (t.sort_order ?? Date.now()) + 500;
      const { error } = await supabase.from("tasks").insert({
        project_id: t.project_id,
        parent_task_id: t.parent_task_id,
        assignee_id: t.assignee_id,
        name: `${t.name || "Untitled task"} copy`,
        status: "Not Started",
        start_date: t.start_date,
        start_date_full: t.start_date_full,
        start_date_standard: t.start_date_standard,
        start_full_auto: t.start_full_auto,
        start_standard_auto: t.start_standard_auto,
        manual_end_date: t.manual_end_date,
        original_due_date: t.current_due_date,
        current_due_date: t.current_due_date,
        estimated_hours: t.estimated_hours,
        work_type_id: t.work_type_id,
        output_type_id: t.output_type_id,
        output_count: t.output_count,
        sort_order: sortOrder,
      });
      if (error) {
        await alert(friendlyError(`duplicate "${t.name}"`, error));
        return;
      }
    }
    clearTaskSelection();
    await loadAll(true);
    if (eligible.length < chosen.length) {
      await alert({
        title: `${chosen.length - eligible.length} task(s) not duplicated`,
        message: `Parent tasks with sub-tasks and Done or Cancelled tasks${started ? ", and tasks with no assignee," : ""} were skipped.`,
      });
    }
  }

  async function bulkDeleteSelected() {
    if (project?.wbs_status !== "draft") return;
    const chosen = selectedTasks();
    if (!chosen.length) return;
    const chosenIds = new Set(chosen.map((t) => t.id));
    let roots = chosen.filter((t) => !t.parent_task_id || !chosenIds.has(t.parent_task_id));
    const { blocked } = await splitByArchivePermission("task", roots.map((t) => t.id));
    if (blocked.length) {
      // 2026-10-07 fix: list only the blocked tasks, then carry on with the rest.
      const blockedIds = new Set(blocked.map((b) => b.id));
      const blockedNames = roots.filter((t) => blockedIds.has(t.id)).map((t) => t.name);
      await alert({ title: "Can't move some to Archive", message: blockedDeleteMessage("task", blockedNames, roots.length - blocked.length) });
      roots = roots.filter((t) => !blockedIds.has(t.id));
      if (roots.length === 0) return;
    }
    const allAffectedIds = Array.from(new Set(roots.flatMap((t) => [t.id, ...tasks.filter((x) => x.parent_task_id === t.id).map((x) => x.id)])));
    const logged = await loggedHoursOnTasks(allAffectedIds);
    const ok = await confirm({
      title: `Move ${roots.length} task${roots.length === 1 ? "" : "s"} to Archive?`,
      message: logged.entries > 0
        ? `${loggedTimeDeleteWarning("The selected tasks", logged.hours, logged.entries)}\n\nThey can be restored from the Archive.`
        : "Parent tasks go with their sub-tasks. You can restore them from the Archive.",
      confirmLabel: "Move to Archive",
      danger: true,
    });
    if (!ok) return;
    const flushed = await flushPendingEdits();
    if (!flushed) return;
    for (const t of roots) {
      const { error } = await archiveItem("task", t.id);
      if (error) {
        await alert(friendlyError(`move "${t.name}" to Archive`, error));
        return;
      }
    }
    setLastDeletedTask(roots.length === 1 ? { id: roots[0].id, name: roots[0].name } : null);
    clearTaskSelection();
    await loadAll(true);
  }

  async function bulkMoveSelected(parentId: string | null) {
    const chosen = selectedTasks().filter((t) => t.id !== parentId);
    const movingIds = new Set(chosen.map((t) => t.id));
    const eligible: (TaskRow & { depth: number })[] = [];
    const skipped: string[] = [];
    for (const t of chosen) {
      const why = await moveBlockReason(t, parentId, movingIds);
      if (why) skipped.push(why); else eligible.push(t);
    }
    if (!eligible.length) {
      await alert(
        skipped.length
          ? { title: "Nothing to move", message: "None of the selected tasks can be moved:", items: skipped }
          : { title: "Nothing to move", message: "Select at least one movable task without sub-tasks." }
      );
      return;
    }
    const flushedMove = await flushPendingEdits();
    if (!flushedMove) return;
    let nextOrder = Math.max(0, ...orderedTasks.filter((x) => x.parent_task_id === parentId).map((x) => x.sort_order ?? 0)) + 1000;
    for (const t of eligible) {
      if (parentId === t.id) continue;
      const { error } = await supabase.from("tasks").update({ parent_task_id: parentId, sort_order: nextOrder }).eq("id", t.id);
      if (error) {
        await alert(friendlyError(`move "${t.name}"`, error));
        return;
      }
      nextOrder += 1000;
    }
    setBulkMoveOpen(false);
    clearTaskSelection();
    await loadAll(true);
    if (skipped.length) {
      await alert({ title: `${skipped.length} task(s) not moved`, message: "The other tasks were moved. These were skipped:", items: skipped });
    }
  }

  async function bulkCancelSelected() {
    if (!project || project.wbs_status === "closed") return;
    const reason = bulkCancelReason.trim();
    if (!reason) return;
    const chosen = selectedTasks();
    const eligible = chosen.filter((t) => !hasChildren(t.id) && !isLockedStatus(t.status) && t.status !== "Cancelled");
    if (!eligible.length) {
      await alert({ title: "Nothing to cancel", message: "Select at least one open task without sub-tasks to cancel." });
      return;
    }
    const flushed = await flushPendingEdits();
    if (!flushed) return;
    for (const t of eligible) {
      const { error } = await supabase
        .from("tasks")
        .update({ status: "Cancelled", cancellation_reason: reason, submitted_on: null, submitted_by: null, actual_completion_date: null })
        .eq("id", t.id);
      if (error) {
        await alert(friendlyError(`cancel "${t.name}"`, error));
        return;
      }
    }
    setBulkCancelOpen(false);
    setBulkCancelReason("");
    clearTaskSelection();
    await loadAll(true);
  }

  // Sandra, 2026-07-24: "Allow deleting of tasks in WBS. Right now we can
  // add but no option to delete." Mirrors Projects.tsx's own bulk-delete
  // convention exactly -- same `delete_tasks_and_dependents` RPC (already
  // clears task_dependencies in both FK directions as of this same
  // round's migration, see [[project_capaciq_wbs_planning]]), same
  // "deleting a parent also deletes its own sub-tasks" bundling, same
  // hard-delete confirm copy (tasks are always hard-deleted on this page,
  // never soft-archived -- only Projects get the 30-day archive/restore
  // treatment).
  async function deleteTask(t: TaskRow & { depth: number }) {
    // phase117: flag it (with who to contact) if this person can't delete it.
    const { blocked } = await splitByArchivePermission("task", [t.id]);
    if (blocked.length) {
      await alert({ title: "Can't move to Archive", message: blockedDeleteMessage("task", [t.name], 0) });
      return;
    }
    const childIds = t.depth === 0 ? tasks.filter((x) => x.parent_task_id === t.id).map((x) => x.id) : [];
    // Sandra (2026-09-24): warn when the task (or its sub-tasks) has logged
    // time -- deleting pulls those hours out of Productivity/Utilization.
    const logged = await loggedHoursOnTasks([t.id, ...childIds]);
    if (logged.entries > 0) {
      const goAhead = await confirm({
        title: "This task has logged time",
        message: loggedTimeDeleteWarning(childIds.length ? "This task (with its sub-tasks)" : "This task", logged.hours, logged.entries),
        confirmLabel: "Move to Archive anyway",
        cancelLabel: "Keep task",
        danger: true,
      });
      if (!goAhead) return;
    }
    // One dialog only: the logged-time warning already asked.
    const ok = logged.entries > 0 || (await confirm({
      title: "Move task to Archive?",
      message: `"${t.name}"${childIds.length ? ` and its ${childIds.length} sub-task${childIds.length > 1 ? "s" : ""}` : ""} will be archived. ${ARCHIVE_MOVE_NOTE}`,
      confirmLabel: "Move to Archive",
      danger: true,
    }));
    if (!ok) return;
    // Same bugfix as addTopLevelTask/addSubtask -- flush staged edits on
    // OTHER tasks first, so deleting one task can't silently discard
    // unsaved edits sitting on a different row.
    const flushed = await flushPendingEdits();
    if (!flushed) return;
    // phase104: no hard deletes -- archives the task as one bundle with
    // its sub-tasks and their time entries (restorable from the Archive).
    const { error } = await archiveItem("task", t.id);
    if (error) {
      await alert(friendlyError("move the task to Archive", error));
      return;
    }
    setLastDeletedTask({ id: t.id, name: t.name });
    await loadAll(true);
  }

  // 2026-09-10 (Cancelled task status revived): a non-destructive
  // alternative to Delete, reachable right next to it -- same "flush
  // staged edits, then a direct immediate write" pattern as deleteTask
  // above (a status/lock change is out-of-band, not a field edit staged
  // for the next Save). Opens the shared reason dialog rather than
  // writing straight away, same as the Tasks page's cancel action.
  async function cancelTask(taskId: string, reason: string) {
    const flushed = await flushPendingEdits();
    if (!flushed) return;
    // 2026-09-22 (phase58): Actual Completion Date now drives Done, so
    // cancelling -- which also clears submitted_on/by -- clears it too,
    // same "reopening/undoing wipes the slate" convention as reopen_task.
    const { error } = await supabase
      .from("tasks")
      .update({ status: "Cancelled", cancellation_reason: reason, submitted_on: null, submitted_by: null, actual_completion_date: null })
      .eq("id", taskId);
    if (error) {
      await alert(friendlyError("cancel the task", error));
      return;
    }
    setCancelTaskDialogOpen(null);
    loadAll(true);
  }

  // Uncancel: exactly reopen_task -- the same RPC Done tasks already use
  // to reopen, per the spec ("mirror that flow rather than building a
  // separate one"). It resets status to In Progress and clears
  // cancellation_reason regardless of whether the task was Done or
  // Cancelled going in.
  async function uncancelTask(taskId: string) {
    const flushed = await flushPendingEdits();
    if (!flushed) return;
    const { error } = await supabase.rpc("reopen_task", { p_task_id: taskId });
    if (error) {
      await alert(friendlyError("restore the cancelled task", error));
      return;
    }
    loadAll(true);
  }

  // Drag-reorder within siblings only -- see draggedTaskId comment above.
  // Purely reassigns sort_order (evenly spaced so future inserts/drags
  // have room); never touches any date field.
  function siblingsFor(t: TaskRow & { depth: number }): (TaskRow & { depth: number })[] {
    return t.depth === 0 ? orderedTasks.filter((x) => x.depth === 0) : orderedTasks.filter((x) => x.depth === 1 && x.parent_task_id === t.parent_task_id);
  }

  async function reorderTask(draggedId: string, targetId: string) {
    if (draggedId === targetId) return;
    const dragged = orderedTasks.find((x) => x.id === draggedId);
    const target = orderedTasks.find((x) => x.id === targetId);
    if (!dragged || !target) return;
    if (dragged.depth !== target.depth || dragged.parent_task_id !== target.parent_task_id) return; // different group -- ignore
    const group = siblingsFor(dragged);
    const withoutDragged = group.filter((x) => x.id !== draggedId);
    const targetIndex = withoutDragged.findIndex((x) => x.id === targetId);
    const reordered = [...withoutDragged.slice(0, targetIndex), dragged, ...withoutDragged.slice(targetIndex)];
    const updates = reordered.map((x, i) => ({ id: x.id, sort_order: (i + 1) * 1000 }));
    setTasks((prev) =>
      prev.map((x) => {
        const u = updates.find((uu) => uu.id === x.id);
        return u ? { ...x, sort_order: u.sort_order } : x;
      })
    );
    for (const u of updates) {
      await supabase.from("tasks").update({ sort_order: u.sort_order }).eq("id", u.id);
    }
  }

  // "Refresh dates" (Sandra, 2026-07-28): the grip-handle reorder above is
  // purely visual -- it doesn't recompute anyone's Start. This button
  // re-seeds Start for every task still on "auto pilot" (not manually
  // overridden) to a fresh, internally-consistent schedule: a task with a
  // "Depends on" link starts the working day after that dependency's
  // (freshly recomputed) End; the very first task in schedule order anchors
  // on the project's own Start date.
  //
  // Scheduling-engine audit (2026-08-31), two fixes in one rewrite:
  //
  //  * Fix 4 -- Refresh used to run a PARALLEL scheduler of its own
  //    (`entryWithOverride`, removed: fullCapacityScenario for Theoretical,
  //    capacityBasedScenario for Forecasted) while the live table renders
  //    from packFullCapacityQueue / buildForwardSchedule. Downstream starts
  //    were therefore chained off End dates the page then re-rendered
  //    differently -- the "Refresh made it worse" pattern. The sweep below
  //    simulates each candidate schedule with `buildChain(mode,
  //    makeSchedContext(proposed))`, i.e. literally the same engines the
  //    table uses, so what Refresh predicts is exactly what renders once
  //    the patches are written. Single source of truth, no second copy.
  //
  //  * Fix 5 -- ordering used to be a topological sort over ROOT GROUPS
  //    only; inside a group, children were walked in raw row order, so a
  //    predecessor listed BELOW its dependent was simply absent from the
  //    `entries` map and that dependency was silently skipped for the whole
  //    pass. Ordering is now a true topological sort across every leaf
  //    task, with a row-order fallback so it can never hang.
  async function refreshDates() {
    const patches = new Map<string, Partial<TaskRow>>();
    function patchFor(id: string): Partial<TaskRow> {
      const existing = patches.get(id) ?? {};
      patches.set(id, existing);
      return existing;
    }
    // Leaves only -- a parent's Start/End are always DERIVED from its own
    // sub-tasks (buildChain), never scheduled or written directly, in
    // either mode (see Fix 1 on buildTheoreticalTasksForSched).
    const leaves = orderedTasks.filter((t) => !hasChildren(t.id));
    const leafIds = new Set(leaves.map((t) => t.id));
    // A "Depends on" link may point at a PARENT row; structurally that
    // means "after everything in that group", so expand it to the group's
    // own leaves for ordering purposes.
    function depLeafIdsOf(taskId: string): string[] {
      const out: string[] = [];
      for (const depId of dependsOnIdsFor(taskId)) {
        if (leafIds.has(depId)) out.push(depId);
        else for (const c of tasks.filter((x) => x.parent_task_id === depId)) out.push(c.id);
      }
      return out;
    }
    const scheduleOrder: (TaskRow & { depth: number })[] = [];
    const placed = new Set<string>();
    while (scheduleOrder.length < leaves.length) {
      let pick = leaves.find((t) => !placed.has(t.id) && depLeafIdsOf(t.id).every((d) => placed.has(d) || !leafIds.has(d)));
      if (!pick) pick = leaves.find((t) => !placed.has(t.id)); // unresolved cycle -- fall back to row order
      if (!pick) break;
      scheduleOrder.push(pick);
      placed.add(pick.id);
    }
    const projectAnchor = project?.start_date ? project.start_date.slice(0, 10) : fallbackStartDate;

    for (const mode of MODES) {
      const startField = mode === "full_capacity" ? "start_date_full" : "start_date_standard";
      const autoField = mode === "full_capacity" ? "start_full_auto" : "start_standard_auto";
      const proposed = new Map<string, string>();
      let chain = buildChain(mode, makeSchedContext(proposed));
      let prevEntry: ChainEntry | null = null;
      for (const t of scheduleOrder) {
        // Done tasks are historical fact -- Refresh never pushes their
        // Start to follow a predecessor's new End, same reasoning as the
        // Done-lock in computeEntry.
        if (isLockedStatus(t.status)) {
          prevEntry = chain.get(t.id) ?? prevEntry;
          continue;
        }
        const isAuto = t[autoField] !== false;
        const depIds = dependsOnIdsFor(t.id);
        let next: string | undefined;
        if (isAuto && depIds.length) {
          let latest: string | null = null;
          for (const depId of depIds) {
            const depEntry = chain.get(depId);
            // Same raw-End fallback dependencyConflict uses: a predecessor
            // with no computable chain entry can still have a perfectly
            // real committed End on screen.
            const depTask = tasks.find((x) => x.id === depId);
            const depEnd = depEntry?.end ?? depTask?.manual_end_date?.slice(0, 10) ?? depTask?.current_due_date?.slice(0, 10) ?? null;
            if (!depEnd) continue;
            const candidate = nextWorkingDayAfter(depEnd, holidaySet);
            if (!latest || candidate > latest) latest = candidate;
          }
          if (latest) next = latest;
        } else if (isAuto) {
          if (t.id === scheduleOrder[0]?.id) {
            // Round 19 (Sandra: "Refresh dates does not reset the first
            // task on the list to follow the start date set in the project
            // details") -- only the very first task in schedule order has
            // nothing earlier to chain from.
            next = projectAnchor;
          } else if (mode !== "full_capacity") {
            // phase127f (Sandra 2026-10-01): a task with no dependency is
            // NOT chained behind the row above it (that pushed Gemma's
            // task behind Fritzie's). It anchors to the project Start and
            // the capacity walk places it into its own assignee's free
            // hours; same-person tasks still queue behind each other there.
            next = projectAnchor;
          }
          // Theoretical (full_capacity) deliberately writes NOTHING for an
          // unconstrained sibling (2026-08-26): the live packer treats
          // start_date_full as a queue-ordering key and cannot pull a task
          // earlier than a pre-packed guess written here, so writing one
          // would fight the very same-day packing this mode exists for.
        }
        if (next && proposed.get(t.id) !== next) {
          proposed.set(t.id, next);
          // Re-run the REAL engines with this new floor in place so every
          // later task in the sweep chains off a live, final End date.
          chain = buildChain(mode, makeSchedContext(proposed));
        }
        prevEntry = chain.get(t.id) ?? prevEntry;
      }
      for (const [id, value] of proposed) {
        const t = tasks.find((x) => x.id === id);
        const stored = t && t[startField] ? (t[startField] as string).slice(0, 10) : null;
        if (value !== stored) (patchFor(id) as Record<string, unknown>)[startField] = value;
      }
    }
    if (patches.size === 0) {
      await alert({ title: "Nothing to refresh", message: "Every task's Start is either set by hand or already follows its dependency." });
      return;
    }
    for (const [id, patch] of patches) {
      await saveTaskField(id, patch);
    }
  }

  // Phase 6 (2026-08-21): field edits no longer write to Supabase
  // instantly -- they stage into pendingTaskPatches/pendingProjectPatch
  // (merged with any earlier unflushed edit to the same task) and mark
  // hasUnsavedChanges, same "editing session, explicit Save" model Sandra
  // asked for. The optimistic local setTasks/setProject update still
  // happens immediately so the UI reflects what you typed right away --
  // it just doesn't reach the database until Save (flushPendingEdits,
  // called from saveDraft below) runs. NOTE: this means DB-trigger-
  // computed columns (e.g. `effort`, derived from `estimated_hours` per
  // Phase 12) won't reflect the new value in the UI until Save actually
  // writes it and this page reloads -- an accepted tradeoff of staging,
  // not a regression (see [[project_capaciq_wbs_effort_staleness_fix]]
  // for the older, now-superseded instant-write version of this concern).
  function saveTaskField(taskId: string, patch: Partial<TaskRow>) {
    // phase197 (#23/#25): explain a blocked edit instead of failing at Save.
    {
      const t = tasks.find((x) => x.id === taskId);
      const ownerSup = !!project && !!me && people.find((p) => p.id === project.owner_id)?.reports_to === me.id;
      const manager = isFullAccess || project?.owner_id === me?.id || ownerSup;
      if (t && me && project && !manager) {
        const planKeys = ["name", "start_date", "start_date_full", "start_date_standard", "original_due_date", "current_due_date", "estimated_hours", "assignee_id", "parent_task_id", "project_id"];
        const msg = project.is_operational
          ? (t.assignee_id === me.id
              ? null
              // phase238 (2026-11-20): anyone may reassign; other details stay with the assignee.
              : Object.keys(patch).every((k) => k === "assignee_id") && !!patch.assignee_id
                ? null
                : "On ongoing projects you can reassign anyone's task, but only the assignee, the project owner, their supervisor or Full Access can change its other details.")
          : t.assignee_id !== me.id
            ? "Only the project owner, their supervisor or Full Access can edit this task."
            : Object.keys(patch).some((k) => planKeys.includes(k))
              ? "Only the project owner, their supervisor or Full Access can change this task's plan (name, dates, hours or assignee)."
              : null;
        if (msg) {
          void alert({ title: "Can't save this change", message: msg });
          return;
        }
      }
    }
    // phase198 (#24): warn before a past date goes onto a task that isn't Done.
    {
      const t = tasks.find((x) => x.id === taskId);
      const newDue = (patch.current_due_date ?? null) as string | null;
      if (t && newDue && newDue.slice(0, 10) < toISO(new Date()) && (patch.status ?? t.status) !== "Done") {
        void confirm({
          title: "This date has already passed",
          message: "This date has already passed. If the session already happened, mark it Done and it will be logged as Logged late. Otherwise it will be tagged as Extended.",
          confirmLabel: "Keep this date",
        }).then((ok) => {
          if (!ok) return;
          stageTaskField(taskId, patch);
          setHasUnsavedChanges(true);
        });
        return;
      }
    }
    stageTaskField(taskId, patch);
    setHasUnsavedChanges(true);
  }

  // Scheduling-engine audit (2026-08-31), Fix 8: the parent-rollup and
  // dependency auto-pilot effects both run on mount and both stage patches
  // whenever the stored value has drifted from the derived one -- so simply
  // OPENING a project could light up "unsaved changes" (and arm the
  // leave-without-saving prompt) before the user had touched anything.
  // These are derived values, not edits: they still stage into
  // pendingTaskPatches so the next real Save persists them, they just no
  // longer claim the user has unsaved work of their own.
  function stageTaskField(taskId: string, patch: Partial<TaskRow>) {
    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, ...patch } : t)));
    const existing = pendingTaskPatches.current.get(taskId) ?? {};
    pendingTaskPatches.current.set(taskId, { ...existing, ...patch });
  }

  // 2026-09-24 (Sandra: "by default pull the latest task [completion
  // date], but still allow the requester to select/confirm Actual Close
  // Date"): the latest Actual Completion Date among Done leaf tasks.
  function defaultActualCloseDate(): string | null {
    const parentIds = new Set(tasks.filter((t) => t.parent_task_id).map((t) => t.parent_task_id as string));
    const dates = tasks
      .filter((t) => t.status === "Done" && !parentIds.has(t.id) && t.actual_completion_date)
      .map((t) => (t.actual_completion_date as string).slice(0, 10));
    if (!dates.length) return null;
    dates.sort();
    return dates[dates.length - 1];
  }

  function saveProjectField(patch: Partial<ProjectRow>) {
    if (!project) return;
    setProject((prev) => (prev ? { ...prev, ...patch } : prev));
    pendingProjectPatch.current = { ...pendingProjectPatch.current, ...patch };
    setHasUnsavedChanges(true);
  }

  // Flushes every staged field edit to Supabase -- called at the top of
  // saveDraft (the page's one Save button) before it does its own
  // schedule-computation writes. Returns false (and alerts) on failure so
  // saveDraft can bail rather than compute/snapshot dates on top of a
  // half-saved edit. Re-selects each touched task afterward for the same
  // DB-trigger-computed-column reason saveTaskField's old instant-write
  // version used to (see comment above).
  async function flushPendingEdits(): Promise<boolean> {
    const taskEntries = Array.from(pendingTaskPatches.current.entries());
    for (const [taskId, patch] of taskEntries) {
      // Bugfix (2026-08-31, Phase 27 -- completes Phase 26's Fix 2):
      // `start_date_standard` (Forecasted's own persisted Start floor) is
      // guarded server-side by enforce_start_date_lock, which raises as
      // soon as projects.timelines_locked is true. Phase 26 made that
      // flag permanent once a project is started and routed saveDraft's
      // OWN date write through wbs_save_task_schedule -- but this flush
      // runs FIRST, at the top of the same Save, and the dependency
      // auto-pilot effect stages a start_date_standard patch for every
      // task whose predecessor moved. So on any started project with a
      // dependency chain, Save died here with "this task's Start date is
      // part of the project's baseline..." before Phase 26's fix was
      // ever reached. Same reasoning as that fix: WBS Planning is the
      // authoritative scheduling surface and its Save is recorded in the
      // Audit Trail, so it goes through wbs_save_task_start
      // (phase27_migration.sql) -- can_manage_wbs only, this one column
      // only, closed projects and Done tasks still refused. A draft
      // locks nothing, so it keeps taking the plain update below.
      const rest: Partial<TaskRow> = { ...patch };
      // 2026-10-23 (Sandra, BBB): a date/plan patch staged while a task was
      // still open must not be written once it is Done -- the Done lock
      // refused it and the whole Save (incl. the new dependency's dates)
      // stopped. Done/Cancelled tasks keep their plan; drop those fields.
      {
        const cur = tasks.find((x) => x.id === taskId);
        if (cur && isLockedStatus(cur.status) && !("status" in rest)) {
          for (const k of ["name", "estimated_hours", "effort", "work_type_id", "assignee_id", "start_date", "start_date_full", "start_date_standard", "start_full_auto", "start_standard_auto", "manual_end_date", "current_due_date", "original_due_date"]) {
            delete (rest as Record<string, unknown>)[k];
          }
        }
      }
      const movesStandardStart = project !== null && project.wbs_status !== "draft" && "start_date_standard" in rest;
      const nextStandardStart = (rest.start_date_standard ?? null) as string | null;
      if (movesStandardStart) delete rest.start_date_standard;

      if (movesStandardStart) {
        const { error } = await supabase.rpc("wbs_save_task_start", { p_task_id: taskId, p_start_standard: nextStandardStart });
        if (error) {
          await alert(friendlyError("save your changes", error));
          loadAll();
          return false;
        }
      }

      if (Object.keys(rest).length === 0) continue;
      const { data, error } = await supabase.from("tasks").update(rest).eq("id", taskId).select().single();
      if (error) {
        await alert(friendlyError("save your changes", error));
        loadAll();
        return false;
      }
      if (data) {
        setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, ...(data as Partial<TaskRow>) } : t)));
      }
    }
    if (project && Object.keys(pendingProjectPatch.current).length > 0) {
      const { error } = await supabase.from("projects").update(pendingProjectPatch.current).eq("id", project.id);
      if (error) {
        await alert(friendlyError("save your changes", error));
        loadAll();
        return false;
      }
    }
    pendingTaskPatches.current = new Map();
    pendingProjectPatch.current = {};
    setHasUnsavedChanges(false);
    return true;
  }

  // 2026-10-08 (item F): softIssues() (placeholder names, missing Estimated
  // hours, dependency conflicts) moved into lib/startProjectChecklist.ts.

  // Total effort for the whole project -- summed from top-level tasks
  // only (a parent's own Est. hrs already mirrors the sum of its
  // sub-tasks via the rollup effect above).
  const totalEffortHours = Math.round(
    orderedTasks
      .filter((t) => t.depth === 0)
      .reduce((sum, t) => sum + (t.estimated_hours ?? 0), 0) * 100
  ) / 100;

  // Project-level projected span under a given mode: earliest Start /
  // latest End among every task's entry in that mode's chain.
  function chainOverallSummary(chain: Map<string, ChainEntry | null>): { start: string | null; end: string | null; durationDays: number; complete: boolean } {
    let start: string | null = null;
    let end: string | null = null;
    let complete = true;
    for (const t of orderedTasks) {
      const entry = chain.get(t.id);
      if (!entry) {
        complete = false;
        continue;
      }
      if (!start || entry.start < start) start = entry.start;
      if (!end || entry.end > end) end = entry.end;
    }
    const durationDays = start && end ? workingDaysBetween(parseLocalDate(start), parseLocalDate(end), holidaySet).length : 0;
    return { start, end, durationDays, complete };
  }

  async function saveDraft() {
    if (!project || !projectId) return;

    const wasInitialProjectInfoSave = project.is_unsaved;

    if (project.is_unsaved) {
      const missing = [
        !project.name?.trim() ? "Project Name" : null,
        !project.owner_id ? "Owner" : null,
        !project.start_date ? "Start Date" : null,
      ].filter((x): x is string => !!x);

      if (missing.length) {
        await alert({
          title: "Project Information missing",
          message: "Fill in these required fields before you continue.",
          items: missing.map((f) => `**${f}**`),
        });
        return;
      }
    }

    const chosenChain = chainByMode[activeMode];
    const unresolved = orderedTasks.filter((t) => !chosenChain.get(t.id));
    if (unresolved.length) {
      await alert({
        title: `Can't save ${MODE_LABEL[activeMode]} yet`,
        message: `${unresolved.length} task(s) have no schedule yet. Add a **Start** date and **Estimated hours** to every task first.`,
        items: unresolved.map((t) => t.name || "Untitled task"),
      });
      return;
    }

    // Sandra, 2026-08-26: "allow saving even WBS data is not complete
    // yet -- only push to fill in all needed info when requesting for
    // Baseline Approval." softIssues() (placeholder names, missing
    // Effort/hours, dependency-date conflicts) used to hard-block Save
    // itself; that gate now lives on handleRequestBaseline instead, so a
    // draft can be saved at any stage of completeness. See
    // [[project_capaciq_wbs_planning]].

    const verb = MODE_LABEL[activeMode];
    // Phase 6 (2026-08-21): replaces the old "applyingRevision" branch --
    // there's no more manual Start Revision, so the only status-specific
    // behavior Save needs is: if this project is Baseline Locked and
    // you're editing it (exactly what Phase 6 now allows without an
    // extra click), Save is what actually records that an edit happened
    // and flips status to Changed After Baseline (record_wbs_edit below).
    const wasBaselineLocked = project.wbs_status === "baseline_locked";
    const confirmMsg = project.is_unsaved
      ? {
          title: "Save Project Information?",
          message: "This saves the project details and opens the WBS planning sections. You can still edit them while the project is in Draft.",
          confirmLabel: "Save",
        }
      : wasBaselineLocked
      ? {
          title: `Save timelines using ${verb}?`,
          message: "Every task's End date is saved. The change is recorded in the project's Audit Trail because it was edited after it started.",
          confirmLabel: "Save timelines",
        }
      : {
          title: `Save timelines using ${verb}?`,
          message: `Every task's End date is saved for reporting.${
            project.wbs_status === "draft" ? " Nothing is committed yet. Use Start Project above when you're ready." : ""
          }`,
          confirmLabel: "Save timelines",
        };
    // 2026-10-23 (Sandra): no confirm on the first save -- "Save draft & continue" is already explicit.
    // 2026-10-23 (Sandra): no extra click while the project is a Draft either.
    if (!project.is_unsaved && project.wbs_status !== "draft" && !(await confirm(confirmMsg))) return;

    setSaving(true);
    try {
      // Flush every staged field edit (name/hours/assignee/etc. -- see
      // saveTaskField/saveProjectField above) before this Save's own
      // schedule-computation writes below.
      const flushed = await flushPendingEdits();
      if (!flushed) return;

      // Bugfix (2026-08-24, found in post-ship audit): every write in this
      // loop used to be fire-and-forget -- if one task's date write failed
      // partway through (RLS hiccup, network blip), the screen still
      // showed the new dates via setTasks while the DB silently kept the
      // old ones. This is the exact "silent bad save" failure mode the
      // 2026-08-20 quality audit flagged as the single most dangerous
      // pattern in the app (Day Planner's edit/clear-hours had the same
      // bug and was fixed then) -- it just hadn't been checked here.
      // Every write below now surfaces its error and stops the loop
      // rather than continuing to optimistically update local state.
      const batchId = crypto.randomUUID();
      // phase134 (Sandra: "it should be reflective of the approved extension
      // only"): on a started project a locked task keeps its due date --
      // only an approved extension moves it. Collected to tell the owner.
      const keptDue: { name: string; plan: string; kept: string }[] = [];
      for (const t of orderedTasks) {
        const chosen = chosenChain.get(t.id);
        if (!chosen) continue;

        // Bugfix (2026-08-26, Sandra: "I'm trying to save output count
        // but getting [this task is Done -- its scoping fields... are
        // locked]"): this loop used to unconditionally rewrite EVERY
        // task's start_date/current_due_date on every Save, including
        // Done tasks -- so any Save at all (even one only meant to
        // persist an Output Count edit staged via saveTaskField/
        // flushPendingEdits above) collaterally tripped
        // enforce_done_task_lock the moment the freshly recomputed
        // schedule date for a Done task differed from its frozen DB
        // value. A Done task's start date is supposed to be historical
        // -- same reasoning as the rest of the scoping-field lock -- so
        // skip the actual date WRITE for Done tasks. The schedule chain
        // still computed `chosen` from their (frozen) dates for any
        // downstream dependency math, we just don't write it back; the
        // snapshot/Audit Trail recording below is unaffected either way.
        if (!isLockedStatus(t.status)) {
          const dueLocked = project.wbs_status !== "draft" && !!(t as { due_locked?: boolean }).due_locked && !!t.current_due_date;
          const curDue = (t.current_due_date ?? "").slice(0, 10);
          const finalDue = dueLocked ? curDue : chosen.end;
          const finalStart = dueLocked && chosen.start > finalDue ? finalDue : chosen.start;
          if (dueLocked && chosen.end !== curDue) keptDue.push({ name: t.name, plan: chosen.end, kept: curDue });
          const patch: Partial<TaskRow> = { start_date: finalStart, current_due_date: finalDue };
          // Bugfix (2026-08-28, Phase 26): on a STARTED project this
          // write used to fail outright with "current_due_date can only
          // be changed via an approved extension request" --
          // enforce_due_date_lock (policies.sql) fires on any
          // current_due_date change while projects.timelines_locked is
          // true, and there was no bypass on this path. It only ever
          // went unnoticed because record_wbs_edit (called further down,
          // i.e. AFTER this loop) used to clear timelines_locked as a
          // side effect, so the very first schedule-shifting Save after
          // Start Project was hard-blocked and every later one slipped
          // through a flag that should never have been cleared. That
          // trigger exists to force AD-HOC due-date edits (Projects &
          // Tasks page) through the Extension Request flow -- the WBS
          // plan itself is the authoritative scheduling surface, and its
          // Save is recorded in the Audit Trail. So while the project is
          // still a draft nothing is locked and the plain update below
          // is used unchanged; once it's started, the write goes through
          // wbs_save_task_schedule (phase26_migration.sql), which sets
          // app.bypass_due_date_lock for exactly these two columns and
          // is restricted to can_manage_wbs (Full Access / project
          // owner), so no new bypass is reachable from the Tasks page.
          const { error: taskDateError } =
            project.wbs_status === "draft"
              ? await supabase.from("tasks").update(patch).eq("id", t.id)
              : await supabase.rpc("wbs_save_task_schedule", { p_task_id: t.id, p_start: finalStart, p_due: finalDue });
          if (taskDateError) {
            await alert({
              ...friendlyError(`save "${t.name}"'s dates`, taskDateError),
              items: ["Saving stopped here. The page will reload to show what was saved."],
            });
            await loadAll();
            return;
          }
          setTasks((prev) => prev.map((x) => (x.id === t.id ? { ...x, ...patch } : x)));
        }

        const snapshotRows = MODES.map((m) => ({ m, entry: chainByMode[m].get(t.id) }))
          .filter((x): x is { m: Mode; entry: ChainEntry } => !!x.entry)
          .map(({ m, entry }) => ({
            task_id: t.id,
            finalize_batch_id: batchId,
            mode: m,
            applied: m === activeMode,
            target_start_date: entry.start,
            person_id: null,
            raw_days: entry.rawDays ?? null,
            whole_days: entry.durationDays,
            computed_due_date: entry.end,
            computed_by: me?.id ?? null,
          }));
        if (snapshotRows.length) {
          const { error: snapshotError } = await supabase.from("task_planning_snapshots").insert(snapshotRows);
          if (snapshotError) {
            // Lower stakes than the date write above (this only feeds the
            // Audit Trail's history, not live dates) -- warn but don't
            // abort the rest of the Save.
            console.error("Couldn't record planning snapshot for task", t.id, snapshotError);
          }
        }
      }
      // phase127k: an explicit Save is what makes a new project "real".
      const { error: scopingModeError } = await supabase
        .from("projects")
        .update(project.is_unsaved ? { scoping_effort_mode: activeMode, is_unsaved: false } : { scoping_effort_mode: activeMode })
        .eq("id", project.id);
      if (!scopingModeError && project.is_unsaved) {
        setProject((prev) => (prev ? { ...prev, is_unsaved: false } : prev));
      }
      if (scopingModeError) {
        await alert({
          ...friendlyError("update the Scoping Effort setting", scopingModeError),
          title: "Timelines saved, one setting didn't",
        });
        await loadAll();
        return;
      }

      // Bugfix (2026-08-27, Phase 25 -- Audit Trail gap reintroduced by
      // 91ccc4f's re-baseline removal): decide_baseline_request's
      // re-baseline branch used to be the only place project_revision_
      // changes diff rows ever got written, and it's now unreachable
      // from the UI (canRequestBaseline is draft-only). record_wbs_edit
      // now has a 2-arg overload that both opens/reuses the revision AND
      // recomputes the full diff against its source snapshot every time
      // -- call it on every Save while baseline_locked OR
      // changed_after_baseline (not just the one-time transition
      // wasBaselineLocked alone would catch), passing the same fresh
      // task snapshot shape decide_baseline_request itself always used.
      if (wasBaselineLocked || project.wbs_status === "changed_after_baseline") {
        const { error } = await supabase.rpc("record_wbs_edit", { p_project_id: project.id, p_tasks: buildTaskSnapshotPayload() });
        if (error) {
          await alert({
            ...friendlyError("update the project status", error),
            title: "Timelines saved, status didn't update",
          });
          await loadAll();
          return;
        }
      }

      // Bugfix (2026-08-26, Sandra: "there seems to be a bug when we are
      // updating the WBS, the scenarios view always ends up being the
      // same") -- loadAll()'s default (non-silent) mode flips `loading`
      // true/false, which unmounts this whole page behind the bare
      // "Loading..." early-return guard and remounts it fresh once data
      // arrives. That wiped every local UI-only toggle back to its
      // useState default on every single Save -- visibleScenarios (the
      // Forecasted/Capacity-Based checkboxes) chief among them, since
      // whatever Sandra had picked before Save always reset to "all
      // shown" after. Same root cause and same fix already established
      // for add/delete task (see loadAll's own comment above) -- pass
      // silent=true so state still refreshes underneath without the
      // full unmount/remount.
      await loadAll(true);
      // R3 (2026-10-22, Sandra): a new lifecycle project starts with its
      // Analysis & Scoping tasks. Design and Build modules are added once
      // scoping is done and signed off; Implementation and Evaluation tasks
      // come from their phase menus / templates.
      const analysisMs = milestones.find((m) => m.phase_key === "analysis" && m.is_included);
      // 2026-10-23 (Sandra): ask first. No = skip the phase (greyed out like
      // any other skipped phase, can be added back from its ⋯ menu).
      const wantsScoping = !!analysisMs && wasInitialProjectInfoSave && isLifecycle && !isSessionProject && !project.is_operational && tasks.length === 0
        ? await new Promise<boolean>((resolve) => setScopeAsk({ resolve }))
        : null;
      if (wantsScoping === false && analysisMs) {
        setMilestones((prev) => prev.map((x) => (x.id === analysisMs.id ? { ...x, is_included: false } : x)));
        const { error: skipErr } = await supabase.from("project_milestones").update({ is_included: false }).eq("id", analysisMs.id);
        if (skipErr) await alert(friendlyError("skip Analysis & Scoping", skipErr));
        else showScopeToast({ title: "Analysis & Scoping skipped", body: "You can add this phase later from the phase menu." });
        await loadAll(true);
      }
      if (wantsScoping) {
        const { error: tplError } = await supabase.rpc("r2_apply_template", { p_project_id: project.id, p_template_key: "scoping" });
        if (tplError) await alert(friendlyError("add the Analysis & Scoping tasks", tplError));
        else {
          await loadAll(true);
          showScopeToast({ title: "Analysis & Scoping added", body: "5 standard tasks have been added to your project." });
        }
      }
      // First save only establishes Project Information and unlocks WBS planning.
      // The page transition itself is enough feedback; do not show the legacy
      // "Timelines have been saved" modal before the user has even built a WBS.
      if (!wasInitialProjectInfoSave && project.wbs_status === "draft") {
        showScopeToast({ title: "Draft saved", body: "Your changes to this draft are saved." });
      } else if (!wasInitialProjectInfoSave) {
        await alert(
          project.wbs_status === "draft"
            ? { title: "Draft saved", message: "Your changes to this draft are saved." }
            : keptDue.length
            ? {
                title: "Timelines saved",
                message: "On a started project, due dates only change through an approved Extension. These kept their current due date; request an Extension if a task needs more time.",
                items: keptDue.map((k) => `**${k.name}**: plan says ${formatDate(k.plan)}, kept ${formatDate(k.kept)}`),
              }
            : project.is_operational
            ? { title: "Changes saved", message: "Your changes are saved." }
            : { title: "Changes saved", message: "This project has already started, so the change is tracked against its original plan." }
        );
      }
    } finally {
      setSaving(false);
    }
  }

  // Must run unconditionally (Rules of Hooks) -- before the loading/
  // not-found early returns below.
  useUnsavedChangesGuard(hasUnsavedChanges || !!project?.is_unsaved);

  // phase127k (Sandra 2026-10-01): leaving a brand-new project that was never
  // saved asks Save / Discard / Keep editing, instead of silently leaving an
  // "Untitled" project behind. HashRouter has no useBlocker, so in-app links
  // are intercepted in the capture phase; the browser Back button and closed
  // tabs fall through to the 24h server-side purge of unsaved projects.
  // Preview: operational / Training Delivery projects can add sessions directly from WBS.
  const [showAddSession, setShowAddSession] = useState(false);
  const [showBulkUploadSessions, setShowBulkUploadSessions] = useState(false);
  const [leaveTarget, setLeaveTarget] = useState<string | null>(null);
  const [leaveBusy, setLeaveBusy] = useState(false);
  const isUnsavedProject = !!project?.is_unsaved;
  useEffect(() => {
    if (!isUnsavedProject) return;
    function onClickCapture(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank") return;
      const href = a.getAttribute("href") ?? "";
      if (!href.startsWith("#/")) return;
      if (href === window.location.hash) return;
      e.preventDefault();
      e.stopPropagation();
      setLeaveTarget(href.slice(1));
    }
    document.addEventListener("click", onClickCapture, true);
    return () => document.removeEventListener("click", onClickCapture, true);
  }, [isUnsavedProject]);

  async function keepAndLeave() {
    if (!project || !leaveTarget) return;
    setLeaveBusy(true);
    const flushed = await flushPendingEdits();
    if (!flushed) {
      setLeaveBusy(false);
      return;
    }
    const { error } = await supabase.from("projects").update({ is_unsaved: false }).eq("id", project.id);
    setLeaveBusy(false);
    if (error) {
      await alert(friendlyError("save the project", error));
      return;
    }
    setHasUnsavedChanges(false);
    setProject((prev) => (prev ? { ...prev, is_unsaved: false } : prev));
    const to = leaveTarget;
    setLeaveTarget(null);
    navigate(to);
  }

  async function discardAndLeave() {
    if (!project || !leaveTarget) return;
    setLeaveBusy(true);
    const { error } = await supabase.rpc("discard_unsaved_project", { p_id: project.id });
    setLeaveBusy(false);
    if (error) {
      await alert(friendlyError("discard the project", error));
      return;
    }
    pendingTaskPatches.current.clear();
    pendingProjectPatch.current = {};
    setHasUnsavedChanges(false);
    const to = leaveTarget;
    setLeaveTarget(null);
    navigate(to);
  }

  if (loading) return <div style={{ padding: 14, color: "var(--muted)", fontSize: 12.5 }}>Loading…</div>;
  if (!project) return <div style={{ padding: 14, color: "var(--muted)", fontSize: 12.5 }}>Project not found.</div>;
  // phase245: Notion history has no WBS (N- numbers are stored as negatives).
  if (project.project_number < 0) return <Navigate to={`/projects/${project.id}`} replace />;

  // Computed once here (rather than re-called with the same args at every
  // banner/JSX read site below) -- see wbsStatusMetaFor's own doc comment
  // for the Awaiting Approval / Declined overlay rules this drives.
  // phase178: "Plan changed" is back-end only (Sandra 10-08) -- display it like a locked baseline.
  const wbsMeta = wbsStatusMetaFor(
    project.wbs_status === "changed_after_baseline" ? "baseline_locked" : project.wbs_status,
    !!pendingBaselineRequest,
    !pendingBaselineRequest && !!declinedBaselineRequest,
    declinedBaselineRequest?.decline_reason,
    !!project.is_operational
  );
  // 2026-10-09 (Sandra, team ask): a task added AFTER Start Project can have
  // its Start/End typed until its first Save Changes (due_locked = false);
  // that save sets its Due date and it locks like every other task.
  // 2026-10-09 quick fix (Sandra): on a started project, a task that hasn't
  // started yet can still move its Start (not its Due -- that needs an
  // extension). Every change is kept in the Audit Trail by the WBS save.
  const isFlexibleStartTask = (t: TaskRow) =>
    project.wbs_status !== "draft" && project.wbs_status !== "closed" && t.status === "Not Started";
  const isUncommittedNewTask = (t: TaskRow) =>
    project.wbs_status !== "draft" && project.wbs_status !== "closed" && !(t as { due_locked?: boolean }).due_locked && !isLockedStatus(t.status);
  // phase178: one lifecycle -- the page shows the project's Stage.
  const stageLabel: string = pendingBaselineRequest && project.wbs_status === "draft"
    ? "Awaiting Start"
    : project.wbs_status === "draft"
      ? (declinedBaselineRequest ? "Draft · Start declined" : "Draft")
      : projectStageOf(project);
  const isOperationalStarted = !!project.is_operational && project.wbs_status !== "draft" && project.wbs_status !== "closed";
  // phase161: session behaviour (Add Session, bulk upload, reschedule without
  // approval) is a Project Type feature (Training Delivery). An "Ongoing
  // container" BAU project is operational for Health but keeps normal tasks.
  const projectTypeRow = projectTypeOptions.find((t) => t.id === project.project_type_id);
  const isSessionProject = !!project.is_operational && !!projectTypeRow?.uses_sessions;
  const typeIsOperational = !!projectTypeRow?.is_operational;

  // Phase 2/3 authorization -- mirrors can_manage_wbs()/can_decide_closure()
  // on the DB side (flat tiering, Sandra 2026-07-28): Full Access or the
  // project's own owner can drive Lock/Revision/Closure-request.
  // 2026-09-21 (Sandra, after finding Gemmabelle Aragon -- owner of
  // P-0028, access_level 'limited', can_approve_closures false --
  // had approved her own project's closure: "how come Gemma was able to
  // approve project close when she does not have the permission to do
  // so?"): closure DECISIONS no longer auto-qualify the project owner --
  // only Full Access or anyone explicitly flagged can_approve_closures
  // (phase53_migration.sql updates the matching DB-side
  // can_decide_closure() the same way). An owner can still REQUEST their
  // own project's closure (canManageWbs, unchanged) -- just not approve
  // it themselves.
  const canManageWbs = isFullAccess || me?.id === project.owner_id;
  const canDecideClosure = isFullAccess || !!me?.can_approve_closures;
  // Phase 6 (2026-08-21): deciding a pending Baseline Approval request is
  // STRICTLY gated on can_approve_rebaseline -- Sandra's explicit choice,
  // unlike Close's canDecideClosure above. Owner/Full Access do NOT
  // auto-qualify here; a project with no one flagged simply has no
  // eligible approver yet.
  const canDecideBaselineRequest = !!me?.can_approve_rebaseline;
  // Sandra, 2026-08-21 (Phase 6): removed the requirement to click "Start
  // Revision" before editing a Baseline-Locked/Changed-After-Baseline
  // project -- editing is open the whole time a baseline exists, exactly
  // as it always was in Draft. Only Closed is genuinely read-only now.
  // (Editability itself has never been permission-gated on this page --
  // canEditWbs was always purely a status check, same as before.)
  const canEditWbs = project.wbs_status !== "closed";
  // 2026-10-14 (Sandra): only show "add task" controls to people the
  // database lets add tasks (tasks_insert, phase190b): Full Access, the
  // project owner, or anyone on an ongoing container.
  const canAddTasks = isFullAccess || project.owner_id === me?.id || !!project.is_operational || (!!me && people.find((p) => p.id === project.owner_id)?.reports_to === me.id);
  // 2026-11-20 (Sandra): ongoing containers are "free for all" -- anyone can move any
  // task to any active person (phase238). The Assignee cell stays open; normal projects
  // keep their phase197 rules (saveTaskField explains a refused change).
  const assigneeLocked = false;
  const assigneeLockedTip = "";

  // Project Information completeness (2026-10-13).
  const basicsMissing = [!project.name?.trim() || project.name === "Untitled" ? "Project Name" : null, !project.owner_id ? "Owner" : null, !project.start_date ? "Start Date" : null].filter((x): x is string => !!x);
  const PROJECT_DETAIL_FIELDS: [string, unknown][] = [
    ["Priority", project.priority],
    ["Category", project.category],
    ["Source", project.source_id],
    ["Planning Type", project.planning_type_id],
    ["Project Type", project.project_type_id],
    ["Complexity", project.effort_level],
    ["Description", project.description],
  ];
  const detailsMissing = PROJECT_DETAIL_FIELDS.filter(([, v]) => !v).map(([k]) => k);
  // 2026-10-13 (Sandra): a new draft shows only the 3 fields needed to save;
  // the other details (all required before Start Project) appear after.
  const showProjectDetails = !project.is_unsaved;

  // ---- R2.1 L&D lifecycle: phases + milestones (new projects only) ----
  const isDraftProject = (project.wbs_status ?? "draft") === "draft";
  const includedMilestones = milestones.filter((m) => m.is_included);
  const phaseOfRoot = (t: TaskRow) => (t.wbs_phase && includedMilestones.some((m) => m.phase_key === t.wbs_phase) ? t.wbs_phase : null);
  const wbsPreset: WbsPreset = wbsPresetChoice ?? (isDraftProject ? "full" : "essential");

  const wbsPresetCols = WBS_PRESET_COLS[wbsPreset];
  const wbsVisibleCols = WBS_TASK_COLUMN_ORDER.filter((k) => !wbsPresetCols || wbsPresetCols.includes(k));
  const colOn = (k: string) => wbsVisibleCols.includes(k);
  const dateOn = WBS_PRESET_DATES[wbsPreset];
  const wbsVisibleDateWidths = WBS_DATE_COLUMN_WIDTHS.filter((_, i) => dateOn[i]);
  const WBS_TOTAL_COLS = 1 + wbsVisibleCols.length + wbsVisibleDateWidths.length;
  // Keeps only the Start / End / Duration cells this preset shows.
  const pickDateCells = (frag: React.ReactElement, mask: boolean[]) => (
    <>{Children.toArray((frag.props as { children?: React.ReactNode }).children).filter((_, i) => mask[i])}</>
  );
  const taskModuleOf = (t: TaskRow & { depth: number }) => taskModuleById.get(t.depth === 0 ? t.id : t.parent_task_id ?? "") ?? taskModuleById.get(t.id) ?? null;
  const wbsSearchQ = wbsSearch.trim().toLowerCase();
  const wbsFiltersActive = !!(wbsSearchQ || wbsFilterPhase || wbsFilterModule || wbsFilterStatus || wbsFilterAssignee || wbsFilterWorkType);
  // Filters are view-only: they never change data, permissions or what the
  // database lets anyone see. Edits on rows hidden by a filter still save.
  const wbsVisibleIds: Set<string> | null = (() => {
    if (!wbsFiltersActive) return null;
    const ctxMatch = (t: TaskRow & { depth: number }) =>
      (!wbsFilterPhase || phaseOfRoot(t) === wbsFilterPhase) && (!wbsFilterModule || taskModuleOf(t) === wbsFilterModule);
    const ownMatch = (t: TaskRow & { depth: number }) =>
      (!wbsSearchQ || (t.name ?? "").toLowerCase().includes(wbsSearchQ)) &&
      (!wbsFilterStatus || (t.status ?? "Not Started") === wbsFilterStatus) &&
      (!wbsFilterAssignee || (wbsFilterAssignee === "__none" ? !t.assignee_id : t.assignee_id === wbsFilterAssignee)) &&
      (!wbsFilterWorkType || t.work_type_id === wbsFilterWorkType);
    const out = new Set<string>();
    const onlySearch = !wbsFilterStatus && !wbsFilterAssignee && !wbsFilterWorkType;
    for (const t of orderedTasks) {
      const isParentRow = t.depth === 0 && hasChildren(t.id);
      if (!ctxMatch(t)) continue;
      if (isParentRow) {
        // A parent whose own name matches the search shows with all its sub-tasks.
        if (wbsSearchQ && onlySearch && (t.name ?? "").toLowerCase().includes(wbsSearchQ)) {
          out.add(t.id);
          for (const c of orderedTasks) if (c.parent_task_id === t.id) out.add(c.id);
        }
        continue;
      }
      if (ownMatch(t)) {
        out.add(t.id);
        if (t.parent_task_id) out.add(t.parent_task_id); // keep the parent for context
      }
    }
    return out;
  })();
  // Phase progress: real tasks only (no parent rows, no milestones, no cancelled).
  const phaseKpis = isLifecycle
    ? lifecyclePhases
        .filter((ph) => includedMilestones.some((m) => m.phase_key === ph.key))
        .map((ph) => {
          const leaves = orderedTasks.filter((t) => phaseOfRoot(t) === ph.key && !(t.depth === 0 && hasChildren(t.id)) && t.status !== "Cancelled");
          const done = leaves.filter((t) => t.status === "Done").length;
          const active = leaves.filter((t) => t.status === "In Progress").length;
          return { key: ph.key, label: ph.label, done, active, total: leaves.length, pct: leaves.length ? Math.round((done * 100) / leaves.length) : 0 };
        })
    : [];
  // R3: modules (Design + Build) open once Analysis & Scoping is 100% done (incl. Scope Sign-Off).
  const analysisIncluded = includedMilestones.some((m) => m.phase_key === "analysis");
  const analysisKpi = phaseKpis.find((k) => k.key === "analysis");
  // 2026-10-22 (Sandra): "Let's do the locking later" -- gate switched off for now.
  // To turn it back on: const scopeConfirmed = !analysisIncluded || (!!analysisKpi && analysisKpi.total > 0 && analysisKpi.done === analysisKpi.total);
  const SCOPE_GATE_ON = true; // 2026-10-22 (Sandra): phase lock on for launch
  const scopeConfirmed = !SCOPE_GATE_ON || !analysisIncluded || (!!analysisKpi && analysisKpi.total > 0 && analysisKpi.done === analysisKpi.total);
  type WbsItem =
    | { kind: "task"; t: TaskRow & { depth: number } }
    | { kind: "phase"; key: string; label: string; count: number; hours: number; excluded?: boolean; modules?: number }
    | { kind: "unphased"; count: number }
    | { kind: "milestone"; m: ProjectMilestone }
    | { kind: "module"; name: string; done: number; total: number; stage: string; hours: number; phaseKey?: string; status: ModuleStatus }
    | { kind: "addmodule" }
    | { kind: "modsection"; count: number };
  // phase194: "Group by Module" -- each module reads top to bottom from design
  // to sign-off. Phases, milestones and dates are unchanged underneath.
  const hasModules = isLifecycle && orderedTasks.some((t) => taskModuleById.has(t.id) && !t.is_archived);
  // R3: one layout -- Analysis & Scoping as a whole, Design + Development by module.
  // 2026-10-22: Phase view (default) = Design and Development as phases, modules inside each;
  // Module view = each module's whole Design -> Development chain together. Milestones stay on the phases.
  const groupByModule = isLifecycle;
  const moduleView = hasModules && wbsGroupMode === "module";
  // Module view shows "Design / storyboard" instead of "Design / storyboard · M1 ..."
  // -- the module header already says which module. The full name is kept
  // everywhere else (My Tasks, dashboard), and edits keep the suffix.
  const moduleSuffix = (t: TaskRow) => {
    const n = taskModuleById.get(t.id);
    return n ? ` · ${n}` : "";
  };
  const shortNameInModuleView = (t: TaskRow) => {
    const suf = moduleSuffix(t);
    // 2026-10-14 (Sandra): show the full name, module included, everywhere --
    // owners and developers should always see which module a task belongs to.
    void suf;
    return t.name;
  };
  const fullNameFromModuleView = (t: TaskRow, v: string) => {
    const suf = moduleSuffix(t);
    void suf;
    return v;
  };
  const wbsItems: WbsItem[] = (() => {
    if (!isLifecycle) return orderedTasks.map((t) => ({ kind: "task" as const, t }));
    const rootPhase = new Map<string, string | null>();
    for (const t of orderedTasks) if (t.depth === 0) rootPhase.set(t.id, phaseOfRoot(t));
    const phaseOf = (t: TaskRow & { depth: number }) => rootPhase.get(t.depth === 0 ? t.id : t.parent_task_id ?? "") ?? null;
    const items: WbsItem[] = [];
    const unphased = orderedTasks.filter((t) => phaseOf(t) === null);
    if (unphased.length) {
      items.push({ kind: "unphased", count: unphased.filter((t) => t.depth === 0).length });
      for (const t of unphased) items.push({ kind: "task", t });
    }
    const moduleOf = (t: TaskRow & { depth: number }) => taskModuleById.get(t.depth === 0 ? t.id : t.parent_task_id ?? "") ?? null;
    const moduleStatusOf = (n: string): ModuleStatus => {
      const chain = orderedTasks.filter((t) => moduleOf(t) === n && (phaseOf(t) === "design" || phaseOf(t) === "development") && !(t.depth === 0 && hasChildren(t.id)) && t.status !== "Cancelled");
      if (!chain.length) return "Not Started";
      if (chain.every((t) => t.status === "Done")) return "Complete";
      if (chain.some((t) => t.status === "In Progress" && (t.revision_count ?? 0) > 0)) return "Sent back";
      const design = chain.filter((t) => phaseOf(t) === "design");
      if (design.length && design.every((t) => t.status === "Done")) return "In Development";
      if (!design.length && chain.some((t) => t.status !== "Not Started")) return "In Development";
      return chain.some((t) => t.status !== "Not Started") ? "In Design" : "Not Started";
    };
    // R3 (2026-10-22, Sandra): Design and Development stay separate phases, each
    // worked module by module -- the ID storyboards a module in Design; once its
    // storyboard is signed off, the same module moves to Development.
    for (const ph of lifecyclePhases) {
      const m = includedMilestones.find((x) => x.phase_key === ph.key);
      if (!m) {
        if (milestones.some((x) => x.phase_key === ph.key)) items.push({ kind: "phase", key: ph.key, label: ph.label, count: 0, hours: 0, excluded: true });
        continue;
      }
      const moduleable = ph.key === "design" || ph.key === "development";
      if (moduleView && moduleable) {
        // Module view: non-module tasks stay under their phase; modules are placed once, after the last of Design / Development.
        const loose = orderedTasks.filter((t) => phaseOf(t) === ph.key && !moduleOf(t));
        if (loose.length) {
          const lh = loose.filter((t) => !(t.depth === 0 && hasChildren(t.id))).reduce((sum, t) => sum + (t.estimated_hours ?? 0), 0);
          items.push({ kind: "phase", key: ph.key, label: ph.label, count: loose.filter((t) => t.depth === 0).length, hours: lh });
          if (wbsFiltersActive || !collapsedPhases.has(ph.key)) for (const t of loose) items.push({ kind: "task", t });
        }
        const lastModPhase = includedMilestones.some((x) => x.phase_key === "development") ? "development" : "design";
        if (ph.key === lastModPhase) {
          const names: string[] = [];
          for (const t of orderedTasks) { const n = moduleOf(t); const pk = phaseOf(t); if (n && (pk === "design" || pk === "development") && !names.includes(n)) names.push(n); }
          items.push({ kind: "modsection", count: names.length });
          for (const n of names) {
            const mrows = orderedTasks.filter((t) => moduleOf(t) === n && (phaseOf(t) === "design" || phaseOf(t) === "development"));
            const leaves = mrows.filter((t) => !(t.depth === 0 && hasChildren(t.id)));
            const done = leaves.filter((t) => t.status === "Done" || t.status === "Cancelled").length;
            const next = leaves.find((t) => t.status !== "Done" && t.status !== "Cancelled");
            const stage = next ? `now: ${next.name.split(" · ").slice(0, next.name.split(" · ").length > 2 ? 2 : 1).join(" · ")}` : "complete";
            items.push({ kind: "module", name: n, phaseKey: "all", done, total: leaves.length, stage, hours: leaves.reduce((sum, t) => sum + (t.estimated_hours ?? 0), 0), status: moduleStatusOf(n) });
            if (wbsFiltersActive || !collapsedPhases.has(`mod:all:${n}`)) for (const t of mrows) items.push({ kind: "task", t });
          }
          for (const mk of ["design", "development"]) {
            const mm = includedMilestones.find((x) => x.phase_key === mk);
            if (mm && orderedTasks.some((t) => phaseOf(t) === mk)) items.push({ kind: "milestone", m: mm });
          }
        }
        continue;
      }
      const rows = orderedTasks.filter((t) => phaseOf(t) === ph.key);
      const leafHours = rows.filter((t) => !(t.depth === 0 && hasChildren(t.id))).reduce((sum, t) => sum + (t.estimated_hours ?? 0), 0);
      const names: string[] = [];
      if (moduleable) for (const t of rows) { const n = moduleOf(t); if (n && !names.includes(n)) names.push(n); }
      items.push({ kind: "phase", key: ph.key, label: ph.label, count: rows.filter((t) => t.depth === 0).length, hours: leafHours, modules: moduleable ? names.length : undefined });
      const open = wbsFiltersActive || !collapsedPhases.has(ph.key);
      if (open) {
        for (const n of names) {
          const mrows = rows.filter((t) => moduleOf(t) === n);
          const leaves = mrows.filter((t) => !(t.depth === 0 && hasChildren(t.id)));
          const done = leaves.filter((t) => t.status === "Done" || t.status === "Cancelled").length;
          const next = leaves.find((t) => t.status !== "Done" && t.status !== "Cancelled");
          const stage = next ? `now: ${next.name.split(" · ").slice(0, next.name.split(" · ").length > 2 ? 2 : 1).join(" · ")}` : "complete";
          items.push({ kind: "module", name: n, phaseKey: ph.key, done, total: leaves.length, stage, hours: leaves.reduce((sum, t) => sum + (t.estimated_hours ?? 0), 0), status: moduleStatusOf(n) });
          if (wbsFiltersActive || !collapsedPhases.has(`mod:${ph.key}:${n}`)) for (const t of mrows) items.push({ kind: "task", t });
        }
        for (const t of rows) if (!moduleable || !moduleOf(t)) items.push({ kind: "task", t });
      }
      if (rows.length && open) items.push({ kind: "milestone", m });
    }
    return items;
  })();
  // While filtering: only matching tasks, each under its phase / module
  // header; milestone and Add module rows are hidden.
  const wbsModuleNames: string[] = [];
  for (const t of orderedTasks) {
    const n = taskModuleOf(t);
    if (n && !wbsModuleNames.includes(n)) wbsModuleNames.push(n);
  }
  const wbsAssigneeOptions = people
    .filter((p) => orderedTasks.some((t) => t.assignee_id === p.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  const wbsWorkTypeOptions = workTypes.filter((w) => orderedTasks.some((t) => t.work_type_id === w.id)).sort((a, b) => a.name.localeCompare(b.name));
  const wbsShownItems: WbsItem[] = !wbsVisibleIds
    ? wbsItems
    : (() => {
        const out: WbsItem[] = [];
        let header: WbsItem | null = null;
        for (const it of wbsItems) {
          if (it.kind === "task") {
            if (!wbsVisibleIds.has(it.t.id)) continue;
            if (header) {
              out.push(header);
              header = null;
            }
            out.push(it);
          } else if (it.kind === "phase" || it.kind === "module" || it.kind === "unphased") {
            header = it;
          }
        }
        return out;
      })();
  wbsShownTaskIdsRef.current = wbsShownItems.flatMap((it) => (it.kind === "task" ? [it.t.id] : []));

  function lifecycleChecklistGroups(): ChecklistGroup[] {
    if (!isLifecycle) return [];
    const issues = lifecycleStartIssues(milestones, milestoneDeps, orderedTasks.filter((t) => t.depth === 0), lifecyclePhases);
    const out: ChecklistGroup[] = [];
    if (issues.noPhases) out.push({ key: "lc_phases", label: "No phases chosen", hint: "Turn on at least one phase for this project (above the WBS).", items: [], blocking: true });
    if (issues.tasksWithoutPhase.length)
      out.push({ key: "lc_task_phase", label: "Tasks not in a phase", hint: "Put each task in one of this project's phases (row menu → Move to phase).", items: issues.tasksWithoutPhase, blocking: true, overridable: true });
    // R3: Design / Development milestones get their tasks when modules are added after scope sign-off.
    const moduleMs = new Set(milestones.filter((m) => m.phase_key === "design" || m.phase_key === "development").map((m) => m.name));
    const missing = hasModules ? issues.milestonesWithoutTasks : issues.milestonesWithoutTasks.filter((n) => !moduleMs.has(n));
    if (missing.length)
      out.push({ key: "lc_milestone_tasks", label: "Milestones without linked tasks", hint: "Link each milestone to the tasks that must be finished to reach it.", items: missing, blocking: true, overridable: true });
    return out;
  }

  async function togglePhaseIncluded(m: ProjectMilestone) {
    if (!canEditWbs) return;
    const next = !m.is_included;
    const label0 = lifecyclePhases.find((x) => x.key === m.phase_key)?.label ?? "this phase";
    const phaseRoots = !next ? orderedTasks.filter((t) => t.depth === 0 && phaseOfRoot(t) === m.phase_key) : [];
    if (phaseRoots.length && isDraftProject) {
      const ids = phaseRoots.flatMap((t) => [t.id, ...tasks.filter((x) => x.parent_task_id === t.id).map((x) => x.id)]);
      const logged = await loggedHoursOnTasks(ids);
      const ok = await confirm({
        title: `Remove ${label0} from this project?`,
        message: `Its ${phaseRoots.length} task${phaseRoots.length > 1 ? "s" : ""} move to the Archive and the phase is skipped.${m.phase_key === "analysis" ? " Design and the other phases open straight away." : ""}${logged.entries > 0 ? ` ${logged.hours.toFixed(2)}h of logged time goes with them.` : ""} You can add the phase back later from its ⋯ menu.`,
        confirmLabel: "Remove phase",
        danger: true,
      });
      if (!ok) return;
      const flushed = await flushPendingEdits();
      if (!flushed) return;
      for (const t of phaseRoots) {
        const { error } = await archiveItem("task", t.id, `${label0} removed from the project`);
        if (error) {
          await alert(friendlyError("move the phase's tasks to the Archive", error));
          await loadAll(true);
          return;
        }
      }
      setMilestones((prev) => prev.map((x) => (x.id === m.id ? { ...x, is_included: false } : x)));
      const { error } = await supabase.from("project_milestones").update({ is_included: false }).eq("id", m.id);
      if (error) await alert(friendlyError("remove this phase", error));
      await loadAll(true);
      return;
    }
    // phase204 (2026-10-22): after Start Project a phase can still be brought
    // back (or an empty one skipped); the change goes into the Audit Trail.
    if (!isDraftProject) {
      const label = lifecyclePhases.find((x) => x.key === m.phase_key)?.label ?? "this phase";
      const ok = await confirm({
        title: next ? `Add ${label} to this project?` : `Remove ${label} from this project?`,
        message: next
          ? `${label} and its milestone (${m.name}) are added to this project's plan. The change is recorded in the Audit Trail.`
          : `${label} and its milestone (${m.name}) are removed from this project's plan. The change is recorded in the Audit Trail.`,
        confirmLabel: next ? "Add phase" : "Remove phase",
      });
      if (!ok) return;
    }
    setMilestones((prev) => prev.map((x) => (x.id === m.id ? { ...x, is_included: next } : x)));
    const { error } = await supabase.from("project_milestones").update({ is_included: next }).eq("id", m.id);
    if (error) {
      await alert(friendlyError(next ? "add this phase" : "remove this phase", error));
      await loadLifecycle(tasks.map((t) => t.id));
    }
  }

  async function moveTaskToPhase(task: TaskRow & { depth: number }, phaseKey: string) {
    const ids = [task.id, ...tasks.filter((x) => x.parent_task_id === task.id).map((x) => x.id)];
    setTaskPhaseById((prev) => {
      const next = new Map(prev);
      for (const id of ids) next.set(id, phaseKey);
      return next;
    });
    const { error } = await supabase.from("tasks").update({ wbs_phase: phaseKey }).in("id", ids);
    if (error) {
      await alert(friendlyError("move the task to that phase", error));
      await loadLifecycle(tasks.map((t) => t.id));
    }
  }

  // phase184: add the Analysis & Scoping template (ordinary tasks -- the owner
  // can rename, delete or change hours afterwards).
  // phase193: delivery / evaluation templates use the same RPC.
  const PHASE_TEMPLATES: Record<string, { key: string; title: string; message: string; label: string }> = {
    analysis: { key: "scoping", title: "Add the Analysis & Scoping template?", message: "Adds 5 standard scoping tasks (about 20 hours) with their dependencies. You can rename, delete or change hours on any of them afterwards.", label: "Use scoping template (5 tasks)" },
    delivery: { key: "delivery", title: "Add the Implementation template?", message: "Adds 10 delivery activities in order (pilot, LMS upload, scheduling, launch, monitoring, handover). Delete the ones this project doesn't need; the chain closes up around them.", label: "Use delivery template (10 tasks)" },
    evaluation: { key: "evaluation", title: "Add the Evaluation & Closure template?", message: "Adds 9 evaluation and close-out activities in order (L1 to L4, completion records, report, lessons learned). Delete the ones this project doesn't need.", label: "Use evaluation template (9 tasks)" },
  };
  async function applyScopingTemplate(phaseKey = "analysis") {
    if (!project) return;
    const tpl = PHASE_TEMPLATES[phaseKey];
    if (!tpl) return;
    const ok = await confirm({
      title: tpl.title,
      message: tpl.message,
      confirmLabel: "Add tasks",
    });
    if (!ok) return;
    const flushed = await flushPendingEdits();
    if (!flushed) return;
    if (!(await startDatePrompt.ensure(project))) return;
    const { error } = await supabase.rpc("r2_apply_template", { p_project_id: project.id, p_template_key: tpl.key });
    if (error) {
      await alert(friendlyError("add the template", error));
      return;
    }
    await loadAll(true);
  }

  // phase193: Add module -- one module's Design -> Review -> Sign-off ->
  // Build -> Review -> Sign-off chain. Delete any step the project doesn't need.
  async function submitAddModule() {
    if (!project || !moduleDlg) return;
    if (!moduleDlg.name.trim()) { setModuleDlg({ ...moduleDlg, error: "Give the module a name, e.g. \"M1 Hygiene basics\"." }); return; }
    const flushed = await flushPendingEdits();
    if (!flushed) return;
    if (!(await startDatePrompt.ensure(project))) return;
    setModuleDlg({ ...moduleDlg, busy: true, error: "" });
    const modName = moduleDlg.name.trim();
    const designer = moduleDlg.maker || null;
    const developer = moduleDlg.dev || null;
    const { error } = await supabase.rpc("r2_add_module", { p_project_id: project.id, p_module_name: modName, p_maker_id: designer });
    if (error) {
      setModuleDlg({ ...moduleDlg, busy: false, error: friendlyError("add the module", error).message ?? "Couldn't add the module." });
      return;
    }
    // 2026-10-22 (Sandra): the designer (ID) and the developer are usually two
    // different people, both optional. The module function assigns one maker;
    // set Build (and its review) to the developer, and leave a step open when
    // nobody was picked (Draft only -- a started project keeps an assignee).
    {
      const isDraft = (project.wbs_status ?? "draft") === "draft";
      const { data: modTasks } = await supabase.from("tasks").select("id,name").eq("project_id", project.id).eq("module_name", modName).eq("is_archived", false);
      const byPrefix = (pre: string) => (modTasks ?? []).find((x: { id: string; name: string }) => x.name.startsWith(pre));
      const patches: { id: string; assignee_id: string | null }[] = [];
      const design = byPrefix("Design / Storyboard · ");
      const build = byPrefix("Build · ");
      const reviewBuild = byPrefix("Review · Build · ");
      if (design && !designer && isDraft) patches.push({ id: design.id, assignee_id: null });
      if (build && developer) patches.push({ id: build.id, assignee_id: developer });
      else if (build && !developer && isDraft) patches.push({ id: build.id, assignee_id: null });
      const devSup = developer ? people.find((pp) => pp.id === developer)?.reports_to ?? null : null;
      if (reviewBuild && devSup) patches.push({ id: reviewBuild.id, assignee_id: devSup });
      for (const pt of patches) {
        const { error: upErr } = await supabase.from("tasks").update({ assignee_id: pt.assignee_id }).eq("id", pt.id);
        if (upErr) { await alert(friendlyError("assign the module steps", upErr)); break; }
      }
    }
    // 2026-10-22 (Sandra): a module's storyboard waits for the scope sign-off,
    // so it doesn't show "Ready" before Analysis & Scoping is done.
    {
      const { data: modTasks2 } = await supabase.from("tasks").select("id,name").eq("project_id", project.id).eq("module_name", modName).eq("is_archived", false);
      const design = (modTasks2 ?? []).find((x: { id: string; name: string }) => x.name.startsWith("Design / Storyboard · "));
      const analysisTasks = tasks.filter((x) => !x.is_archived && x.status !== "Cancelled" && (taskPhaseById.get(x.id) ?? x.wbs_phase) === "analysis");
      const signOff =
        analysisTasks.find((x) => /scope sign-?off/i.test(x.name)) ??
        analysisTasks.filter((x) => !tasks.some((c) => c.parent_task_id === x.id)).sort((a, b) => (b.sort_order ?? 0) - (a.sort_order ?? 0))[0];
      if (design && signOff) {
        const { error: depErr } = await supabase.from("task_dependencies").insert({ task_id: design.id, depends_on_task_id: signOff.id });
        if (depErr && !/duplicate/i.test(depErr.message)) await alert(friendlyError("link the module to the scope sign-off", depErr));
      }
    }
    setModuleDlg(null);
    await loadAll(true);
  }

  // Layer 1 (2026-10-22): "After this task" -> Review / Review + Sign-off.
  // Adds "Review · {task}" (and "Sign-Off · {task}") right below the task,
  // in the same phase and module, linked in order. Anything that waited on the
  // task (later tasks, a milestone) now waits on the last new step instead.
  function taskReviewSteps(taskId: string) {
    return dependencies
      .filter((d) => d.depends_on_task_id === taskId)
      .map((d) => tasks.find((x) => x.id === d.task_id))
      .filter((x): x is TaskRow => !!x && !x.is_archived && x.status !== "Cancelled" && isReviewStep(x, workTypeNameMap(workTypes)));
  }
  function isReviewStepTask(t: TaskRow) {
    return isReviewStep(t, workTypeNameMap(workTypes)) && dependencies.some((d) => d.task_id === t.id);
  }
  // Tasks a review / sign-off can point at: same project, open leaf tasks, not itself.
  function reviewTargetsFor(taskId: string) {
    return orderedTasks.filter((x) => x.id !== taskId && !x.is_archived && x.status !== "Cancelled" && !hasChildren(x.id));
  }
  async function confirmReviewLink() {
    if (!reviewLinkDlg) return;
    const { taskId, patch, choice } = reviewLinkDlg;
    if (!choice) return;
    setReviewLinkDlg(null);
    const blocked = isRelatedTask(taskId, choice) || wouldCreateDependencyCycle(taskId, choice);
    await addDependency(taskId, choice); // explains a blocked link itself
    if (!blocked) saveTaskField(taskId, patch);
  }
  function openReviewDlg(t: TaskRow) {
    if (!project) return;
    const sup = t.assignee_id ? people.find((pp) => pp.id === t.assignee_id)?.reports_to ?? null : null;
    setReviewDlg({ taskId: t.id, mode: "review", reviewer: sup ?? project.owner_id ?? "", approver: project.owner_id ?? "", busy: false, error: "" });
  }
  async function submitReviewSteps() {
    if (!project || !reviewDlg) return;
    const t = tasks.find((x) => x.id === reviewDlg.taskId);
    if (!t) { setReviewDlg(null); return; }
    const baseName = (t.name ?? "").trim();
    if (!baseName || /^untitled( sub-)?task$/i.test(baseName)) {
      setReviewDlg({ ...reviewDlg, error: "Name the task first, so the review steps can carry its name." });
      return;
    }
    const isDraft = (project.wbs_status ?? "draft") === "draft";
    const withSignOff = reviewDlg.mode === "review_signoff";
    if (!isDraft && (!reviewDlg.reviewer || (withSignOff && !reviewDlg.approver))) {
      setReviewDlg({ ...reviewDlg, error: "Pick who reviews" + (withSignOff ? " and who signs off" : "") + " -- the project has started." });
      return;
    }
    const flushed = await flushPendingEdits();
    if (!flushed) return;
    setReviewDlg({ ...reviewDlg, busy: true, error: "" });
    const siblings = tasks
      .filter((x) => !x.is_archived && (x.parent_task_id ?? null) === (t.parent_task_id ?? null) && (x.sort_order ?? 0) > (t.sort_order ?? 0))
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    const lo = t.sort_order ?? Date.now();
    const hi = siblings[0]?.sort_order ?? lo + 1000;
    const qaWt = workTypes.find((w) => w.name === QA_WORK_TYPE)?.id ?? null;
    const soWt = workTypes.find((w) => w.name === SIGNOFF_WORK_TYPE)?.id ?? qaWt;
    const qaOut = outputTypes.find((o) => o.name === "QA Record")?.id ?? null;
    const noOut = outputTypes.find((o) => o.name === "No Deliverable/Activity Only")?.id ?? null;
    const phase = taskPhaseById.get(t.parent_task_id ?? t.id) ?? t.wbs_phase ?? null;
    const start = (t.start_date_standard ?? t.start_date_full ?? project.start_date ?? toISO(new Date())).slice(0, 10);
    const due = t.current_due_date ?? project.end_date ?? start;
    const steps = [
      { name: `Review · ${baseName}`, assignee: reviewDlg.reviewer || null, hours: 1, out: qaOut, count: 1, wt: qaWt },
      ...(withSignOff ? [{ name: `Sign-Off · ${baseName}`, assignee: reviewDlg.approver || null, hours: 0.5, out: noOut, count: 0, wt: soWt }] : []),
    ];
    const created: string[] = [];
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i];
      const { data, error } = await supabase.from("tasks").insert({
        project_id: project.id,
        parent_task_id: t.parent_task_id ?? null,
        assignee_id: st.assignee,
        name: st.name,
        status: "Not Started",
        start_date: start, start_date_full: start, start_date_standard: start,
        start_full_auto: true, start_standard_auto: true,
        original_due_date: due, current_due_date: due,
        estimated_hours: st.hours,
        work_type_id: st.wt,
        output_type_id: st.out,
        output_count: st.count,
        sort_order: lo + ((hi - lo) * (i + 1)) / (steps.length + 1),
        ...(phase ? { wbs_phase: phase } : {}),
        ...(taskModuleById.get(t.id) ? { module_name: taskModuleById.get(t.id) } : {}),
      }).select("id").single();
      if (error || !data?.id) {
        setReviewDlg({ ...reviewDlg, busy: false, error: friendlyError("add the review steps", error).message ?? "Couldn't add the review steps." });
        await loadAll(true);
        return;
      }
      created.push(data.id as string);
      const { error: depErr } = await supabase.from("task_dependencies").insert({ task_id: data.id, depends_on_task_id: i === 0 ? t.id : created[i - 1] });
      if (depErr && !/duplicate/i.test(depErr.message)) { await alert(friendlyError("link the review steps", depErr)); break; }
    }
    // Whatever waited on the task now waits on the last review step.
    const last = created.at(-1);
    if (last) {
      const waiting = dependencies.filter((d) => d.depends_on_task_id === t.id && !created.includes(d.task_id));
      for (const d of waiting) {
        await supabase.from("task_dependencies").delete().eq("task_id", d.task_id).eq("depends_on_task_id", t.id);
        await supabase.from("task_dependencies").insert({ task_id: d.task_id, depends_on_task_id: last });
      }
      const ms = milestoneDeps.filter((d) => d.task_id === t.id);
      for (const d of ms) {
        await supabase.from("milestone_dependencies").delete().eq("milestone_id", d.milestone_id).eq("task_id", t.id);
        await supabase.from("milestone_dependencies").insert({ milestone_id: d.milestone_id, task_id: last });
      }
    }
    setReviewDlg(null);
    await loadAll(true);
  }

  async function toggleMilestoneTask(m: ProjectMilestone, taskId: string) {
    const linked = milestoneDeps.some((d) => d.milestone_id === m.id && d.task_id === taskId);
    setMilestoneDeps((prev) => (linked ? prev.filter((d) => !(d.milestone_id === m.id && d.task_id === taskId)) : [...prev, { milestone_id: m.id, task_id: taskId }]));
    const { error } = linked
      ? await supabase.from("milestone_dependencies").delete().eq("milestone_id", m.id).eq("task_id", taskId)
      : await supabase.from("milestone_dependencies").insert({ milestone_id: m.id, task_id: taskId });
    if (error) await alert(friendlyError(linked ? "unlink the task" : "link the task", error));
    await loadLifecycle(tasks.map((t) => t.id));
  }

  function milestoneStatus(m: ProjectMilestone): { label: string; tone: string } {
    if (m.reached_at) return { label: `Reached ${formatDate(m.reached_at.slice(0, 10))}`, tone: "success" };
    if (m.kind === "start") return { label: isDraftProject ? "Reached at Start Project" : "Pending", tone: "neutral" };
    if (m.kind === "close") return { label: "Reached at Close Project", tone: "neutral" };
    const n = milestoneDeps.filter((d) => d.milestone_id === m.id).length;
    if (!n) return { label: "No tasks linked yet", tone: "warning" };
    const done = milestoneDeps.filter((d) => d.milestone_id === m.id && ["Done", "Cancelled"].includes(tasks.find((t) => t.id === d.task_id)?.status ?? "")).length;
    return { label: `${done} of ${n} linked tasks done`, tone: "accent" };
  }

  function renderPhaseSetupBar() {
    if (!isLifecycle || milestones.length === 0) return null;
    const editable = isDraftProject && canEditWbs;
    return (
      <div className="card" style={{ padding: "10px 12px", margin: "0 0 8px", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ fontSize: 11.5, fontWeight: 700, color: "var(--navy)" }}>Phases for this project</span>
        {lifecyclePhases.map((ph) => {
          const m = milestones.find((x) => x.phase_key === ph.key);
          if (!m) return null;
          const c = PHASE_COLORS[ph.key] ?? PHASE_COLORS.analysis;
          const current = !isDraftProject && project?.phase === ph.project_phase;
          return (
            <button
              key={ph.key}
              type="button"
              disabled={!editable}
              onClick={() => void togglePhaseIncluded(m)}
              title={editable ? (m.is_included ? "Click to skip this phase for this project" : "Click to include this phase") : m.is_included ? (current ? "Current phase" : "") : "Not included in this project"}
              style={{
                display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 10px", borderRadius: 999, fontSize: 11.5, fontWeight: 600,
                border: `1px ${m.is_included ? "solid" : "dashed"} ${m.is_included ? c.fg : "#cbd5e1"}`,
                background: m.is_included ? (current ? c.fg : c.bg) : "#f8fafc",
                color: m.is_included ? (current ? "#fff" : c.fg) : "#94a3b8",
                textDecoration: m.is_included ? "none" : "line-through",
                cursor: editable ? "pointer" : "default",
              }}
            >
              {m.reached_at && m.is_included ? <CheckCircle2 size={12} /> : <span style={{ width: 8, height: 8, transform: "rotate(45deg)", background: m.is_included ? (current ? "#fff" : c.fg) : "#cbd5e1", display: "inline-block" }} />}
              {ph.label}
            </button>
          );
        })}
        <span style={{ fontSize: 10.5, color: "var(--muted)", marginLeft: "auto" }}>
          {editable ? "Choose the phases this project needs. They lock at Start Project." : "Set at Start Project. Phase moves forward as milestones are reached."}
        </span>
      </div>
    );
  }

  function renderLifecycleRow(it: Exclude<WbsItem, { kind: "task" }>) {
    const sticky: React.CSSProperties = { position: "sticky", left: 0, width: "min(100%, calc(100vw - 250px))", boxSizing: "border-box", display: "flex", alignItems: "center", gap: 10 };
    if (it.kind === "unphased") {
      return (
        <tr key="lc-unphased">
          <td colSpan={WBS_TOTAL_COLS} style={{ padding: 0, background: "#fffbeb", borderTop: "1px solid #fde68a" }}>
            <div style={{ ...sticky, padding: "7px 12px" }}>
              <AlertTriangle size={13} color="#b45309" />
              <strong style={{ fontSize: 12, color: "#92400e" }}>Not in a phase yet ({it.count})</strong>
              <span style={{ fontSize: 11, color: "#92400e" }}>Use the row menu (⋯) → Move to phase.</span>
            </div>
          </td>
        </tr>
      );
    }
    if (it.kind === "module") {
      const key = `mod:${it.phaseKey ?? ""}:${it.name}`;
      const collapsed = collapsedPhases.has(key);
      const c = PHASE_COLORS[it.phaseKey === "all" ? "development" : it.phaseKey ?? "design"] ?? PHASE_COLORS.design;
      return (
        <tr key={`lc-mod-${it.phaseKey}-${it.name}`} className="wbs-module-row">
          <td colSpan={WBS_TOTAL_COLS} style={{ boxShadow: `inset 3px 0 0 ${c.fg}` }}>
            <div style={{ ...sticky }} className="wbs-module-inner">
              <button type="button" className="wbs-phase-chev" aria-expanded={!collapsed} aria-label={`${collapsed ? "Expand" : "Collapse"} ${it.name}`} onClick={() => setCollapsedPhases((prev) => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; })} style={{ color: c.fg }}>
                {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
              </button>
              <span className="wbs-module-tag" style={{ color: c.fg, borderColor: c.border, background: c.bg }}>Module</span>
              <strong className="wbs-module-name">{it.name}</strong>
              <span className="wbs-phase-meta">{it.done} of {it.total} done · {Math.round(it.hours * 10) / 10} hrs</span>
              {(() => { const tone = MODULE_STATUS_TONE[it.status]; return (
                <span title="Module status, read from its design and development steps" style={{ fontSize: 10.5, fontWeight: 700, padding: "1px 8px", borderRadius: 999, color: tone.fg, background: tone.bg, border: `1px solid ${tone.border}`, whiteSpace: "nowrap" }}>{it.status}</span>
              ); })()}
              {it.status !== "Complete" && <span className="wbs-module-stage">{it.stage}</span>}
            </div>
          </td>
        </tr>
      );
    }
    if (it.kind === "modsection") {
      const cd = PHASE_COLORS.design, cv = PHASE_COLORS.development;
      const dm = milestones.find((x) => x.phase_key === "design" && x.is_included);
      const vm = milestones.find((x) => x.phase_key === "development" && x.is_included);
      const numOf = (k: string) => lifecyclePhases.findIndex((x) => x.key === k) + 1;
      return (
        <tr key="lc-modsection" className={`wbs-phase-row${!scopeConfirmed && it.count === 0 ? " is-locked" : ""}`}>
          <td colSpan={WBS_TOTAL_COLS} style={!scopeConfirmed && it.count === 0 ? undefined : { background: `linear-gradient(90deg, ${cd.bg}, ${cv.bg})`, borderTop: `1px solid ${cv.border}` }}>
            <div style={{ ...sticky }} className="wbs-phase-inner">
              <span className="wbs-phase-chev" aria-hidden="true" />
              <span className="wbs-phase-num" style={{ background: cd.fg }}>{numOf("design")}</span>
              <span className="wbs-phase-num" style={{ background: cv.fg, marginLeft: -4 }}>{numOf("development")}</span>
              <span className="wbs-phase-name" style={{ cursor: "default", textDecoration: "none" }}>
                <span style={{ color: cd.fg }}>Design</span> <span style={{ color: "var(--muted)" }}>&amp;</span> <span style={{ color: cv.fg }}>Development</span>
              </span>
              <span className="wbs-phase-meta">by module · {it.count} module{it.count === 1 ? "" : "s"}</span>
              {!scopeConfirmed && (
                <span className="wbs-mod-gate" title="Design and Build start once Analysis & Scoping is complete and signed off.">
                  Opens when Analysis &amp; Scoping is 100% done and signed off{analysisKpi && analysisKpi.total ? ` (${analysisKpi.done} of ${analysisKpi.total})` : ""}
                </span>
              )}
              {scopeConfirmed && canEditWbs && canAddTasks && !isSessionProject && (
                <button type="button" className={it.count === 0 ? "btn-secondary wbs-mod-add wbs-mod-add-first" : "btn-secondary wbs-mod-add"} onClick={() => { clearWbsFilters(); setModuleDlg({ name: "", maker: "", dev: "", busy: false, error: "" }); }}>
                  <Plus size={13} /> Add deliverable
                </button>
              )}
              <span className="wbs-phase-ms">
                {dm && <><span className="wbs-ms-diamond" style={{ background: dm.reached_at ? "#16a34a" : "#f59e0b" }} />{dm.name}</>}
                {vm && <><span className="wbs-ms-diamond" style={{ background: vm.reached_at ? "#16a34a" : "#f59e0b", marginLeft: 8 }} />{vm.name}</>}
              </span>
              <span className="wbs-phase-more-spacer" />
            </div>
          </td>
        </tr>
      );
    }
    if (it.kind === "addmodule") {
      return (
        <tr key="lc-addmodule">
          <td colSpan={WBS_TOTAL_COLS} style={{ padding: 0, borderTop: "1px solid var(--border)" }}>
            <div style={{ ...sticky, padding: "6px 10px" }}>
              <button type="button" onClick={() => setModuleDlg({ name: "", maker: "", dev: "", busy: false, error: "" })} style={{ border: "1px dashed #94a3b8", background: "#fff", color: "#334155", borderRadius: 6, padding: "3px 10px", fontSize: 11.5, fontWeight: 600, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4 }}>
                <ListPlus size={12} /> Add module
              </button>
            </div>
          </td>
        </tr>
      );
    }
    if (it.kind === "phase") {
      // WBS UI Refresh 2.0: one compact row per phase. The left chevron is the
      // only expand/collapse control; the phase name filters the WBS to it;
      // the milestone name sits on the right; other actions live in the menu.
      const c = PHASE_COLORS[it.key] ?? PHASE_COLORS.analysis;
      const collapsed = collapsedPhases.has(it.key);
      const ph = lifecyclePhases.find((x) => x.key === it.key);
      const num = lifecyclePhases.findIndex((x) => x.key === it.key) + 1;
      const pm = milestones.find((x) => x.phase_key === it.key);
      const kpi = phaseKpis.find((k) => k.key === it.key);
      const filtered = wbsFilterPhase === it.key;
      const current = !isDraftProject && !it.excluded && !!ph && project?.phase === ph.project_phase;
      const toggle = () => setCollapsedPhases((prev) => { const n = new Set(prev); if (n.has(it.key)) n.delete(it.key); else n.add(it.key); return n; });
      if (it.excluded) {
        return (
          <tr key={`lc-ph-${it.key}`} className="wbs-phase-row is-off">
            <td colSpan={WBS_TOTAL_COLS}>
              <div style={{ ...sticky }} className="wbs-phase-inner">
                <span className="wbs-phase-chev" aria-hidden="true" />
                <span className="wbs-phase-num" style={{ background: "#cbd5e1" }}>{num}</span>
                <span className="wbs-phase-name off">{it.label}</span>
                <span className="wbs-phase-meta">Not included in this project</span>
                <span className="wbs-phase-ms off"><span className="wbs-ms-diamond" />{pm?.name}</span>
                {canEditWbs && canManageWbs && pm ? (
                  <button type="button" className="wbs-phase-more" aria-label={`${it.label} actions`} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setWbsPhaseMenu({ key: it.key, x: r.right, y: r.bottom + 4 }); }}>
                    <MoreHorizontal size={14} />
                  </button>
                ) : <span className="wbs-phase-more-spacer" />}
              </div>
            </td>
          </tr>
        );
      }
      // R3 (2026-10-22): phases after Analysis & Scoping stay greyed until scoping is done and signed off.
      const locked = !scopeConfirmed && it.key !== "analysis" && it.count === 0;
      return (
        <tr key={`lc-ph-${it.key}`} className={`wbs-phase-row${filtered ? " is-filtered" : ""}${locked ? " is-locked" : ""}`}>
          <td colSpan={WBS_TOTAL_COLS} style={locked ? undefined : { background: c.bg, borderTop: `1px solid ${c.border}` }}>
            <div style={{ ...sticky }} className="wbs-phase-inner">
              <button type="button" className="wbs-phase-chev" onClick={toggle} aria-expanded={!collapsed && it.count > 0} aria-label={`${collapsed ? "Expand" : "Collapse"} ${it.label}`} style={{ color: c.fg }}>
                {collapsed || it.count === 0 ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
              </button>
              <span className="wbs-phase-num" style={{ background: c.fg }}>{num}</span>
              <button
                type="button"
                className="wbs-phase-name"
                style={{ color: c.fg }}
                aria-pressed={filtered}
                title={filtered ? "Show all phases" : `Show only ${it.label}`}
                onClick={() => setWbsFilterPhase(filtered ? "" : it.key)}
              >
                {it.label}
              </button>
              <span className="wbs-phase-meta">{locked ? (it.key === "design" ? "Opens when Analysis & Scoping is 100% done and signed off" : "Opens after Analysis & Scoping") : it.modules !== undefined ? `${it.modules} module${it.modules === 1 ? "" : "s"} · ${Math.round(it.hours * 10) / 10} hrs` : `${it.count} task${it.count === 1 ? "" : "s"} · ${Math.round(it.hours * 10) / 10} hrs`}</span>
              {!locked && it.key === "development" && it.modules === 0 && (
                <span className="wbs-phase-meta" style={{ fontStyle: "italic" }}>Each module moves here once its storyboard is signed off</span>
              )}
              {!locked && it.key === "design" && scopeConfirmed && canEditWbs && canAddTasks && !isSessionProject && (
                <button type="button" className={(it.modules ?? 0) === 0 ? "btn-secondary wbs-mod-add wbs-mod-add-first" : "btn-secondary wbs-mod-add"} onClick={() => { clearWbsFilters(); setModuleDlg({ name: "", maker: "", dev: "", busy: false, error: "" }); }}>
                  <Plus size={13} /> Add deliverable
                </button>
              )}
              {kpi && kpi.total > 0 && (
                <span className="wbs-phase-pct" title={`${kpi.done} of ${kpi.total} tasks done${kpi.active ? `, ${kpi.active} in progress` : ""}`}>
                  <span className="wbs-phase-pct-bar"><span style={{ width: `${kpi.pct}%`, background: c.fg }} /></span>
                  {kpi.pct}%
                </span>
              )}
              {current && <span className="wbs-phase-current" style={{ color: c.fg, borderColor: c.border }}>Current phase</span>}
              {filtered && <span className="wbs-phase-current" style={{ color: c.fg, borderColor: c.border }}>Filtered</span>}
              {pm && (
                <span className="wbs-phase-ms" title={pm.reached_at ? `${pm.name}: reached` : `${pm.name}: not reached yet`}>
                  <span className="wbs-ms-diamond" style={{ background: pm.reached_at ? "#16a34a" : "#f59e0b" }} />
                  {pm.name}
                  {pm.reached_at && <CheckCircle2 size={12} color="#16a34a" />}
                </span>
              )}
              <button type="button" className="wbs-phase-more" aria-label={`${it.label} actions`} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setWbsPhaseMenu({ key: it.key, x: r.right, y: r.bottom + 4 }); }}>
                <MoreHorizontal size={14} />
              </button>
            </div>
          </td>
        </tr>
      );
    }
    const m = it.m;
    const c = PHASE_COLORS[m.phase_key] ?? PHASE_COLORS.analysis;
    const st = milestoneStatus(m);
    const linked = milestoneDeps.filter((d) => d.milestone_id === m.id).map((d) => tasks.find((t) => t.id === d.task_id)?.name ?? "").filter(Boolean);
    return (
      <tr key={`lc-ms-${m.id}`}>
        <td colSpan={WBS_TOTAL_COLS} style={{ padding: 0, background: "#fffdf5", borderBottom: "1px solid var(--border)" }}>
          <div style={{ ...sticky, padding: "6px 12px 6px 30px" }}>
            <span style={{ width: 11, height: 11, transform: "rotate(45deg)", background: m.reached_at ? "#16a34a" : "#f59e0b", display: "inline-block", flexShrink: 0 }} />
            <strong style={{ fontSize: 12, color: "#0f172a" }}>{m.name}</strong>
            <span style={{ fontSize: 10.5, color: c.fg, fontWeight: 600 }}>Milestone · 0 hrs</span>
            <span className={`status-pill ${st.tone}`}>{st.label}</span>
            {m.kind === "deliverables" && (
              <span style={{ fontSize: 11, color: "var(--muted)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={linked.join(", ")}>
                {linked.length ? `Waits for: ${linked.join(", ")}` : ""}
              </span>
            )}
            {m.kind === "deliverables" && canEditWbs && (
              <button
                type="button"
                onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMilestonePicker({ milestoneId: m.id, x: r.left, y: r.bottom + 4 }); }}
                style={{ border: "1px solid var(--border)", background: "#fff", borderRadius: 6, padding: "2px 8px", fontSize: 11, fontWeight: 600, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}
              >
                <Link2 size={12} /> Link tasks
              </button>
            )}
          </div>
        </td>
      </tr>
    );
  }

  function renderMilestonePicker() {
    if (!milestonePicker) return null;
    const m = milestones.find((x) => x.id === milestonePicker.milestoneId);
    if (!m) return null;
    const inPhase = orderedTasks.filter((t) => (t.depth === 0 ? phaseOfRoot(t) : phaseOfRoot(orderedTasks.find((r) => r.id === t.parent_task_id) ?? t)) === m.phase_key);
    const list = (inPhase.length ? inPhase : orderedTasks).filter((t) => !(t.depth === 0 && hasChildren(t.id)));
    return createPortal(
      <>
        <div style={{ position: "fixed", inset: 0, zIndex: 1180 }} onClick={() => setMilestonePicker(null)} />
        <div className="card" style={{ position: "fixed", left: Math.min(milestonePicker.x, window.innerWidth - 340), top: Math.min(milestonePicker.y, window.innerHeight - 320), zIndex: 1181, width: 320, maxHeight: 300, overflowY: "auto", padding: 8, boxShadow: "0 8px 24px rgba(15,41,66,.18)" }}>
          <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--navy)", margin: "2px 4px 6px" }}>{m.name} is reached when these are done</div>
          {list.length === 0 && <div style={{ fontSize: 11.5, color: "var(--muted)", padding: 6 }}>Add tasks to this phase first.</div>}
          {list.map((t) => {
            const checked = milestoneDeps.some((d) => d.milestone_id === m.id && d.task_id === t.id);
            return (
              <label key={t.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "5px 6px", fontSize: 12, cursor: "pointer", paddingLeft: 6 + t.depth * 14 }}>
                <input type="checkbox" checked={checked} onChange={() => void toggleMilestoneTask(m, t.id)} />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.name || "Untitled task"}</span>
              </label>
            );
          })}
        </div>
      </>,
      document.body
    );
  }
  // Sandra, 2026-07-29: "if one task has been completed... shall we
  // still allow changing of project start date?" -- no. Once any task
  // is Done, the project has genuinely started, so the project's own
  // Start date becomes historical fact too, same reasoning as the
  // per-task Done-lock above. Locked regardless of canEditWbs/revision
  // status.
  const anyTaskDone = tasks.some((t) => t.status === "Done");
  // 2026-12-04 (Sandra): once a project has started, Project Information only
  // allows Name, Priority, Category, Source, Project Type, Planning Type,
  // Complexity and Description without approval. Owner moves via Request ›
  // Transfer Ownership; dates via extensions / re-baseline.
  const projectStarted = project.wbs_status !== "draft";

  // Design spec item 7 (Sandra, 2026-07-29): group the latest applied
  // revision's changes by task_id for the task list's Changes/Notes
  // columns, and reduce them into aggregate counts for the Revision
  // Summary panel -- see loadLatestRevisionChanges() above for how this
  // is fetched. change_type values come straight from the
  // project_revision_changes CHECK constraint (phase1_migration.sql):
  // task_added/task_removed/hours_changed/date_changed/
  // dependency_changed/assignee_changed.
  const CHANGE_DOT_COLOR: Record<string, string> = {
    task_added: "#3f9d6e",
    hours_increased: "#3f9d6e",
    hours_decreased: "#c1443c",
    date_changed: "#b8860b",
    dependency_changed: "#7b4fb0",
    assignee_changed: "#2e75b6",
    type_changed: "#7b4fb0",
    phase_changed: "#2e75b6",
  };
  const CHANGE_TYPE_SHORT_LABEL: Record<string, string> = {
    task_added: "New task",
    hours_increased: "Increased",
    hours_decreased: "Decreased",
    date_changed: "Date changed",
    dependency_changed: "Dependency changed",
    assignee_changed: "Assignee changed",
    type_changed: "Work / Output Type changed",
    phase_changed: "Phase added / removed",
  };
  function taskChangeKind(c: RevisionChangeRow): keyof typeof CHANGE_DOT_COLOR | null {
    if (c.change_type === "task_added") return "task_added";
    if (c.change_type === "hours_changed") {
      const prev = Number(c.previous_value ?? 0);
      const next = Number(c.new_value ?? 0);
      return next > prev ? "hours_increased" : "hours_decreased";
    }
    if (c.change_type === "date_changed") return "date_changed";
    if (c.change_type === "dependency_changed") return "dependency_changed";
    if (c.change_type === "assignee_changed") return "assignee_changed";
    return null;
  }
  // Design spec item 4 (Sandra, 2026-07-29 follow-up): per-task diff
  // against the active Baseline V<n> snapshot -- this is what actually
  // drives the task list's Changes/Notes columns now (see her reference
  // mockup screenshot: "Changes vs Baseline V1" + a Notes column, NOT the
  // latest-revision log). Reuses the same CHANGE_DOT_COLOR palette/legend
  // as the revision-log-based Revision Summary panel below for visual
  // consistency, even though the two now read from different sources.
  function taskBaselineDiff(t: TaskRow & { depth: number }, isParent: boolean): { isNew: boolean; kinds: (keyof typeof CHANGE_DOT_COLOR)[]; notes: string[] } {
    const baseline = baselineTasksById[t.id];
    if (!baseline) {
      // Bugfix (2026-08-26, Sandra: "when I try to add hours, it's no
      // longer capturing it in the changes vs baseline -- I don't also
      // see added hours in a New Task after baseline. Yes it captures it
      // in the variance but not in the Change vs Baseline"): the
      // ownChanges check below (this task's own history in
      // project_revision_changes) only ever gets populated when a
      // RE-BASELINE is actually approved (see decide_baseline_request in
      // phase15/phase24_migration.sql) -- between baseline events it's
      // always empty, so this branch always fell back to a bare "New
      // task" with hours nowhere to be seen, exactly the gap Sandra
      // hit. Fixed to always show the task's current hours directly --
      // live, not dependent on the revision log -- alongside "New task":
      // there's no baseline row for a brand-new task, so its full
      // current hours ARE the "new" amount by definition, no diffing
      // needed. ownChanges is kept below (now excluding hours, which the
      // line above already covers) so anything the revision log DOES
      // capture once re-baselining is actually used again -- an
      // assignee/date/dependency change on a still-new task -- still
      // shows, instead of dropping that case entirely.
      const kinds: (keyof typeof CHANGE_DOT_COLOR)[] = ["task_added"];
      const notes: string[] = ["New task"];
      if (!isParent && (t.estimated_hours ?? 0) > 0) {
        kinds.push("hours_increased");
        notes.push(`+${t.estimated_hours}h`);
      }
      const ownChanges = (changesByTaskId[t.id] ?? [])
        .filter((c) => c.change_type !== "task_added" && c.change_type !== "hours_changed")
        .sort((a, b) => (b.changed_at ?? "").localeCompare(a.changed_at ?? ""));
      if (ownChanges.length > 0) {
        const latest = ownChanges[0];
        const kind = taskChangeKind(latest);
        if (kind) {
          kinds.push(kind);
          notes.push(CHANGE_TYPE_SHORT_LABEL[kind] ?? kind.replace(/_/g, " "));
        }
      }
      return { isNew: true, kinds, notes };
    }
    const kinds: (keyof typeof CHANGE_DOT_COLOR)[] = [];
    const notes: string[] = [];

    if (!isParent) {
      const currentHours = t.estimated_hours ?? 0;
      const baseHours = baseline.estimated_hours ?? 0;
      if (currentHours !== baseHours) {
        const delta = currentHours - baseHours;
        if (delta > 0) {
          kinds.push("hours_increased");
          notes.push(`+${delta}h`);
        } else {
          kinds.push("hours_decreased");
          notes.push(`${delta}h`);
        }
      }
    }

    const currentEnd = chainByMode.full_capacity.get(t.id)?.end;
    if (currentEnd && baseline.end_date_full && currentEnd !== baseline.end_date_full) {
      const deltaDays = Math.round((parseLocalDate(currentEnd).getTime() - parseLocalDate(baseline.end_date_full).getTime()) / 86400000);
      kinds.push("date_changed");
      notes.push(`${deltaDays > 0 ? "+" : ""}${deltaDays}d`);
    }

    const currentAssigneeName = people.find((p) => p.id === t.assignee_id)?.name ?? null;
    if ((currentAssigneeName ?? null) !== (baseline.assignee_name ?? null)) {
      kinds.push("assignee_changed");
      notes.push("Assignee changed");
    }

    const currentDeps = [...dependsOnIdsFor(t.id)].sort();
    const baseDeps = [...(baseline.depends_on ?? [])].sort();
    if (JSON.stringify(currentDeps) !== JSON.stringify(baseDeps)) {
      kinds.push("dependency_changed");
      notes.push("Dependency changed");
    }

    return { isNew: false, kinds, notes };
  }

  const revisionSummary = {
    tasksAdded: latestRevisionChanges.filter((c) => c.change_type === "task_added").length,
    tasksRemoved: latestRevisionChanges.filter((c) => c.change_type === "task_removed").length,
    hoursIncreased: latestRevisionChanges.filter((c) => taskChangeKind(c) === "hours_increased").length,
    hoursDecreased: latestRevisionChanges.filter((c) => taskChangeKind(c) === "hours_decreased").length,
    datesChanged: latestRevisionChanges.filter((c) => c.change_type === "date_changed").length,
    dependenciesChanged: latestRevisionChanges.filter((c) => c.change_type === "dependency_changed").length,
    assigneesChanged: latestRevisionChanges.filter((c) => c.change_type === "assignee_changed").length,
    totalAddedHours: latestRevisionChanges
      .filter((c) => c.change_type === "hours_changed")
      .reduce((sum, c) => sum + (Number(c.new_value ?? 0) - Number(c.previous_value ?? 0)), 0),
  };

  // Phase 10 (2026-08-21): Sandra -- "color code each: Full Effort blue,
  // Capacity-Based green, Manual yellow" so the same scheduling method
  // always reads as the same color everywhere on the page (task table
  // columns AND the snapshot rows below, via UTIL_PREVIEW_COLOR). This is
  // now a persistent identity tint, not tied to any selected/toggled
  // mode -- there's no single "active" preview anymore since all 4
  // scenarios render as simultaneous rows.
  function modeColStyle(m: Mode): CSSProperties {
    // Phase 12 (2026-08-21): now 3 real columns -- Full Effort blue,
    // Capacity-Based green, Manual yellow -- matching UTIL_PREVIEW_COLOR
    // everywhere else on the page (snapshot rows, override pin).
    const color =
      m === "full_capacity"
        ? UTIL_PREVIEW_COLOR.full_capacity
        : m === "standard"
        ? UTIL_PREVIEW_COLOR.standard_suggested
        : UTIL_PREVIEW_COLOR.standard_committed;
    return { background: `${color}14` }; // ~8% opacity tint, hex alpha suffix
  }

  // Column resizing (see WBS_TASK_COLUMN_DEFAULTS above). wbsColWidth
  // reads from the ref during/after a drag; wbsColWidthsVersion exists
  // purely to force a rerender while dragging (the ref mutation itself
  // doesn't trigger one).
  function wbsColWidth(key: string): number {
    void wbsColWidthsVersion;
    return wbsColWidthsRef.current[key] ?? WBS_TASK_COLUMN_DEFAULTS[key] ?? 120;
  }
  function startWbsColResize(key: string, e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    const startWidth = wbsColWidth(key);
    wbsResizeState.current = { key, startX: e.clientX, startWidth };
    function onMove(ev: MouseEvent) {
      if (!wbsResizeState.current) return;
      const delta = ev.clientX - wbsResizeState.current.startX;
      const newWidth = Math.max(WBS_MIN_COL_WIDTH, wbsResizeState.current.startWidth + delta);
      wbsColWidthsRef.current = { ...wbsColWidthsRef.current, [wbsResizeState.current.key]: newWidth };
      setWbsColWidthsVersion((n) => n + 1);
    }
    function onUp() {
      if (wbsResizeState.current) {
        try {
          localStorage.setItem(WBS_COL_WIDTHS_STORAGE_KEY, JSON.stringify(wbsColWidthsRef.current));
        } catch {
          // ignore -- private browsing / storage full, resizing still
          // works for the rest of this session, it just won't persist
        }
      }
      wbsResizeState.current = null;
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    }
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }
  // One resizable header cell -- rowSpan=2 (spans both header rows, same
  // as the plain <th>s it replaces), a drag handle on its right edge.
  // Freeze-pane sticky positioning, generalized to any resizable column
  // (2026-08-27) -- a column is sticky whenever a freeze point is set
  // AND this column sits at or before it in WBS_TASK_COLUMN_ORDER (the
  // table's current, fixed display order -- there's no column drag-
  // reorder on this page, unlike task rows). `left` is the cumulative
  // width of the gutter plus every earlier resizable column, so it
  // tracks live resizing exactly like the old Task-only freeze did.
  // Only the pinned column itself (the rightmost sticky one) gets the
  // boundary boxShadow; earlier sticky columns don't need their own,
  // same as before.
  function wbsColStickyStyle(colKey: string, isTd: boolean, rowLocked?: boolean): CSSProperties | undefined {
    const idx = wbsVisibleCols.indexOf(colKey);
    const frozenIdx = wbsFreezeColKey ? wbsVisibleCols.indexOf(wbsFreezeColKey) : -1;
    if (frozenIdx < 0 || idx < 0 || idx > frozenIdx) return undefined;
    let left = wbsFrozenGutterW;
    for (let i = 0; i < idx; i++) left += wbsColWidth(wbsVisibleCols[i]);
    return {
      position: "sticky",
      left,
      zIndex: isTd ? 2 : 3,
      background: rowLocked ? "var(--hover-bg)" : isTd ? "var(--surface)" : "#f8fbff",
      ...(idx === frozenIdx ? { boxShadow: "1px 0 0 0 var(--border)" } : {}),
    };
  }
  // Same idea for the row-gutter column itself (always index -1, i.e.
  // "before" every resizable column) -- sticky whenever ANY column is
  // pinned, never carries the boundary boxShadow itself (that belongs to
  // whichever real column is actually the pinned one).
  function wbsGutterStickyStyle(isTd: boolean, rowLocked?: boolean): CSSProperties | undefined {
    if (!wbsFreezeColKey) return undefined;
    return { position: "sticky", left: 0, zIndex: isTd ? 2 : 3, background: rowLocked ? "var(--hover-bg)" : "var(--surface)" };
  }
  function ResizableTh({ colKey, title, children }: { colKey: string; title?: string; children: React.ReactNode }) {
    const w = wbsColWidth(colKey);
    // `position:relative` on an unfrozen header would break
    // `position:sticky` freezing that relies on the nearest scrolling
    // ancestor being the `.card` container, so it's only applied when
    // actually needed for the resize-handle overlay below (still fine to
    // combine with sticky -- sticky elements can be positioning contexts
    // too).
    const sticky = wbsColStickyStyle(colKey, false);
    return (
      <th
        rowSpan={2}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setWbsHeaderMenu({ x: e.clientX, y: e.clientY, colKey });
        }}
        style={{
          width: w,
          minWidth: WBS_MIN_COL_WIDTH,
          maxWidth: w,
          position: sticky ? "sticky" : "relative",
          ...(sticky ?? {}),
        }}
        title={title}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          {children}

        </span>
        <span
          onMouseDown={(e) => startWbsColResize(colKey, e)}
          title="Drag to resize"
          style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: 8, cursor: "col-resize", zIndex: 1 }}
        />
      </th>
    );
  }

  // A visible box around the header's editable fields (Project name,
  // Owner) -- Sandra: "make it evident that thos fields needs to be
  // filled." Plain `.inline-cell` inputs only show a border on
  // hover/focus, so an empty one (no Owner picked yet) looked
  // indistinguishable from static text. A permanent, subtle border makes
  // clear these are fillable fields even at rest; an unfilled field gets
  // a dashed border in the muted/warning tone as a nudge to fill it in.
  // 2026-10-13 (Sandra): Project Information fields stay light blue until
  // filled, then turn white -- a quiet "still to do" signal.
  function infoFieldBoxStyle(isFilled: boolean, minWidth = 110, locked = false): CSSProperties {
    const base = fieldBoxStyle(isFilled, minWidth, locked);
    if (locked || isFilled) return base;
    return { ...base, background: "#eaf3ff", border: "1px solid #b9d4f5" };
  }

  function fieldBoxStyle(isFilled: boolean, minWidth = 110, locked = false): CSSProperties {
    if (locked) {
      return {
        border: "1px solid var(--border)",
        borderRadius: 6,
        padding: "1px 4px",
        minWidth,
        background: "var(--surface-muted, #f3f4f6)",
        color: "var(--muted)",
      };
    }
    return {
      border: "1px solid var(--border)",
      borderRadius: 8,
      padding: "1px 4px",
      minWidth,
      background: "var(--surface)",
      boxShadow: isFilled ? "none" : "inset 0 0 0 1px rgba(148,163,184,.06)",
    };
  }

  // Round 11: each mode now renders its OWN Start cell (editable, with its
  // own conflict warning) alongside End/Duration -- replaces the old
  // single shared Start column entirely. `field` picks which of the two
  // per-mode columns this cell reads/writes.
  // Phase 12 (2026-08-21): Sandra -- "the manual time table would
  // basically reflect the capacity based by default, meaning any changes
  // can only be done in the manual... don't allow edits in the start
  // dates and end dates of capacity based [or full effort]." Full Effort
  // and Capacity-Based Start cells are now plain read-only display (no
  // InlineDate, no conflict-edit affordance); only Manual keeps the old
  // editable behavior (reusing the same start_date_standard/
  // start_standard_auto columns Capacity-Based used to own -- see
  // computeEntry's "manual" branch, which mirrors Capacity-Based until
  // touched, then freezes).
  function renderModeCells(t: TaskRow & { depth: number }, mode: Mode, isParent: boolean) {
    const entry = chainByMode[mode].get(t.id);
    const conflict = dependencyConflict(t, mode);
    const style = { fontSize: 12, ...modeColStyle(mode) };

    if (mode !== "manual") {
      return (
        <>
          {/* Bugfix (2026-08-26, round 2 -- Sandra's follow-up screenshot
              showed the SAME overlap after round 1's fix, now clearly
              landing in the END-date column's space): the real cause was
              never the date TEXT squeezing against the icon -- it's that
              a `<td>` has no overflow clipping of its own, and while a
              Start cell is being actively edited, `InlineDate` renders a
              native `<input type="date">` with a browser-enforced
              ~150px min-width (see InlineCell.tsx's own comment on this)
              that's WIDER than this column's actual width (~110px
              default). With nothing clipping it, that overflow -- input
              AND whatever icon(s) sit after it in the flex row -- spills
              rightward past this cell's own boundary and visually lands
              on top of the NEXT column (End Date), which is exactly what
              looked like "icon overlapping the End date". `overflow:
              hidden` on the `<td>` itself (not just an inner span) is
              what actually stops that bleed. */}
          <td className="wbs-readonly-cell" style={{ ...style, overflow: "hidden", ...(conflict ? { background: "var(--danger-bg)", boxShadow: "inset 3px 0 0 var(--danger-text)" } : {}) }} title={conflict ? `Starts on or before "${conflict.name}" finishes (${formatDate(conflict.end)}) -- move this Start after that date, or click Refresh dates.` : undefined}>
            <span
              title={
                isParent
                  ? `Computed from this task's own sub-tasks (earliest Start under ${MODE_LABEL[mode]})`
                  : conflict
                  ? `Starts on or before "${conflict.name}" finishes (${formatDate(conflict.end)}) -- move this Start after that date, or click Refresh dates.`
                  : `${MODE_LABEL[mode]} is read-only -- edit dates under Forecasted instead.`
              }
              style={{ display: "flex", alignItems: "center", gap: 4, minWidth: 0, maxWidth: "100%" /* phase127l: cap at the cell width so the warning/pin icons are never clipped off the right edge */ }}
            >
              {/* Bugfix (2026-08-26, Sandra: warning/pin icons overlapping
                  the date text in a narrow column): the date text had no
                  minWidth:0/overflow handling of its own, so a flex-item
                  squeeze (icon(s) + a full date string all fighting for a
                  ~100px date column) rendered as visual overlap instead of
                  the icon(s) reliably keeping their own space and the date
                  truncating gracefully if it ever runs out of room. */}
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
                {entry ? formatDate(entry.start) : "—"}
              </span>
              {/* phase127m: conflict shown as a red cell fill + hover note, no icon */}
            </span>
          </td>
          <td className="wbs-readonly-cell" style={entry ? style : { ...style, color: "var(--muted)" }}>{entry ? formatDate(entry.end) : "—"}</td>
          <td className="wbs-readonly-cell" style={entry ? style : { ...style, color: "var(--muted)" }}>{entry ? entry.durationDays : "—"}</td>
        </>
      );
    }

    const field = "start_date_standard";
    const autoField = "start_standard_auto";
    return (
      <>
        <td className={canEditWbs && !isParent && !project!.timelines_locked ? "wbs-editable-cell" : "wbs-readonly-cell"} style={{ ...style, overflow: "hidden", ...(conflict ? { background: "var(--danger-bg)", boxShadow: "inset 3px 0 0 var(--danger-text)" } : {}) /* phase127m: red fill on dependency conflict */ }} title={conflict ? `Starts on or before "${conflict.name}" finishes (${formatDate(conflict.end)}) -- move this Start after that date, or click Refresh dates.` : undefined}>
          <span
            title={
              isParent
                ? `Computed from this task's own sub-tasks (earliest Start under ${MODE_LABEL[mode]})`
                : conflict
                ? `Starts on or before "${conflict.name}" finishes (${formatDate(conflict.end)}) under ${MODE_LABEL[mode]} -- double-check this Start date.`
                : entry && !entry.isOverridden && entry.floorStart && entry.floorStart < entry.start
                ? `Earliest start ${formatDate(entry.floorStart)}, but ${assigneeFirstName(t)} has no free hours until ${formatDate(entry.start)} (other committed work comes first). Type a date to override.`
                : undefined
            }
            style={{ display: "flex", alignItems: "center", gap: 4, minWidth: 0, maxWidth: "100%" /* phase127l: cap at the cell width so the warning/pin icons are never clipped off the right edge */ }}
          >
            {/* Bugfix (2026-08-26, Sandra: warning/pin icons overlapping
                the date text in a narrow column): wrap InlineDate in a
                shrinkable, truncating flex item (minWidth:0 -- flex items
                default to minWidth:auto, i.e. "never shrink below my own
                content's width", which is exactly what let a squeeze here
                render as icons overlapping the date instead of the date
                truncating and the icon(s) keeping their own reserved
                space) and mark both icons flexShrink:0 so they're never
                the ones that give up room. */}
            <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              <InlineDate
                // phase127f (Sandra 2026-10-01: table said 10/09 while the
                // Gantt bar started 10/19): show the date the hours are
                // actually placed from, not the stored "not before" floor.
                // A typed Start is the override and shows as-is.
                value={entry?.start ?? t[field]}
                // Start Date lock (2026-08-26): once the project's
                // baseline is locked, direct edits are blocked at the DB
                // level (enforce_start_date_lock trigger) -- turn the
                // field read-only here too so a save attempt doesn't
                // silently fail against that trigger. Per-task change
                // requests were removed 2026-08-27 the same day Re-baseline
                // itself was removed entirely, so once locked a Start Date
                // never moves again for the life of the project.
                editable={canEditWbs && !isParent && (!project!.timelines_locked || isUncommittedNewTask(t) || isFlexibleStartTask(t))}
                onCommit={(v) => {
                  // 2026-10-09 quick fix: on a started project a saved task's Start can
                  // move (Not Started tasks only) but never past its locked Due date.
                  if (v && project!.timelines_locked && !isUncommittedNewTask(t) && t.current_due_date && v.slice(0, 10) > t.current_due_date.slice(0, 10)) {
                    void alert({
                      title: "Start is after the Due date",
                      message: `"${t.name}" is due ${formatDate(t.current_due_date.slice(0, 10))}. Pick a Start on or before that, or request an extension to move the Due date.`,
                    });
                    return;
                  }
                  // A manual edit here freezes this task's Forecasted date
                  // -- it stops mirroring the capacity queue from now on.
                  // Re-adding/re-selecting a dependency turns auto-pilot
                  // back on, same as before (Round 10).
                  const patch: Partial<TaskRow> = { [field]: v, [autoField]: false } as Partial<TaskRow>;
                  // Scheduling-engine audit (2026-08-31), Fix 6: a typed
                  // End that now sits BEFORE the new Start is not a
                  // window at all -- workingDaysBetween returns just
                  // [end], so Duration silently showed "1" and the whole
                  // task's hours got crammed into a single day with no
                  // warning. Drop the stale End and fall back to the flat
                  // 7.5h/day calc from the new Start.
                  if (v && t.manual_end_date && t.manual_end_date.slice(0, 10) < v.slice(0, 10)) {
                    patch.manual_end_date = null;
                    void alert({
                      title: "End date cleared",
                      message: `The End date (${formatDate(t.manual_end_date.slice(0, 10))}) was before the new Start, so End is back to the calculated date. Type a new End to spread the hours yourself.`,
                    });
                  }
                  saveTaskField(t.id, patch);
                }}
              />
            </span>
            {/* phase127m: conflict shown as a red cell fill + hover note, no icon */}
            {entry?.isOverridden && (
              <span
                title={
                  entry.suggestedStart && entry.suggestedStart !== entry.start
                    ? `Committed manually -- Capacity-Based would suggest ${formatDate(entry.suggestedStart)}${
                        entry.suggestedEnd ? ` → ${formatDate(entry.suggestedEnd)}` : ""
                      }.`
                    : "Committed manually -- this date overrides the Capacity-Based suggestion."
                }
                style={{ display: "inline-flex", flexShrink: 0 }}
              >
                <Pin size={11} style={{ color: UTIL_PREVIEW_COLOR.standard_committed }} />
              </span>
            )}
          </span>
        </td>
        <td className={canEditWbs && !isParent && !project!.timelines_locked ? "wbs-editable-cell" : "wbs-readonly-cell"} style={entry ? style : { ...style, color: "var(--muted)" }}>
          {/* Phase 19 (2026-08-24): End is freely typable, and typing one
              here is what turns on the even-hours-per-day spread (see
              computeEntry's "manual" branch); clearing it (native
              date-input "clear") reverts to the flat 7.5h/day fallback
              from Start.
              Bugfix (2026-08-27, Sandra: "there also seems to be a bug
              when trying to change the end date in the forecasted
              timeline while baseline is unlocked... workaround now is to
              change the start date to a different date, to enable the
              end date"): this used to only render the InlineDate at all
              once `entry.isOverridden` was already true -- which only
              ever became true AFTER Start had been manually committed
              (the `entry?.isOverridden` gate above), so End looked
              disabled/inert until Start was touched first, exactly
              Sandra's workaround. End must be independently editable any
              time the row itself is (same `canEditWbs`/`!isParent`/
              `!timelines_locked` governance as Start, no extra gate) --
              so the InlineDate now always renders when there's an entry
              to show. Since computeEntry's "touched" branch (the one
              that actually reads manual_end_date) also requires
              start_standard_auto === false with a real start_date_standard,
              committing an End edit here freezes Start at its current
              live value too (mirroring what a direct Start edit already
              does to itself) -- that's the "fixed point" the even-hours
              spread needs, computed symmetrically to the existing,
              working Start-edit path rather than inventing a new rule. */}
          {entry ? (
            <span title={entry.avgHoursPerDay != null ? `${entry.avgHoursPerDay}h/day, spread evenly across this window` : entry.isOverridden ? "Flat 7.5h/day from Start -- type an End date to spread hours evenly instead" : placementTooltip(t, entry)} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <InlineDate
                // Bugfix (2026-08-24, found in post-ship audit): when no
                // End has been typed yet, this must still show the
                // computed flat-rate End (entry.end) -- falling back to
                // t.manual_end_date alone rendered a BLANK date box the
                // moment Start was overridden, hiding a real computed
                // date behind an empty-looking input. Typing a new value
                // still only ever writes manual_end_date.
                value={t.manual_end_date ?? entry.end}
                editable={canEditWbs && !isParent && (!project!.timelines_locked || isUncommittedNewTask(t))}
                onCommit={(v) => {
                  // Fix 6 (2026-08-31): guard Start > End. Without this,
                  // workingDaysBetween(start, end) returns [end] for an
                  // inverted window, so Duration read "1", the Gantt bar
                  // clamped to a single day, and the hour spread became
                  // nonsense -- all silently.
                  if (v && v.slice(0, 10) < entry.start.slice(0, 10)) {
                    void alert({
                      title: "End is before Start",
                      message: `End can't be before Start (${formatDate(entry.start)}). Move the Start date first if this task needs to begin earlier.`,
                    });
                    return;
                  }
                  saveTaskField(t.id, {
                    manual_end_date: v || null,
                    start_date_standard: entry.start,
                    start_standard_auto: false,
                  } as Partial<TaskRow>);
                }}
              />
            </span>
          ) : (
            <span>—</span>
          )}
        </td>
        <td className="wbs-readonly-cell" style={entry ? style : { ...style, color: "var(--muted)" }}>
          {entry ? entry.durationDays : "—"}
          {entry?.avgHoursPerDay != null && (
            <span style={{ color: "var(--muted)", marginLeft: 4, fontSize: 11 }}>({entry.avgHoursPerDay}h/day)</span>
          )}
        </td>
      </>
    );
  }

  const summaries: Record<Mode, ReturnType<typeof chainOverallSummary>> = {
    full_capacity: chainOverallSummary(fullChain),
    standard: chainOverallSummary(standardChain),
    manual: chainOverallSummary(manualChain),
  };

  // Real-time utilization heat-map (Sandra, 2026-07-24): "when we
  // temporarily plot tasks to someone and select effort - the
  // utilization preview updates real time." Every OTHER project's tasks
  // count exactly as committed in the DB; THIS project's own tasks are
  // overridden with whatever the ACTIVE mode currently computes for
  // start/due (falling back to the task's real dates if it doesn't have
  // a computed entry yet, e.g. missing Est. hrs or Start date) -- so
  // editing a Start date, assignee, or effort level (all autosave
  // immediately into `tasks` state) or switching modes recomputes the
  // heat-map instantly, with no Save required.
  // NOTE (fixed 2026-07-24, found live on "Project 1" right after Round 7
  // shipped): the earlier version of this merged computed start/due dates
  // onto `allTasks`' own per-task object, which kept THAT snapshot's
  // assignee_id/effort/status -- fine for dates, but any Assignee/Effort
  // edited live (no full-page reload since) never made it into the
  // heat-map, since `allTasks` is fetched once at page load and never
  // refetched after a plain field save. Fixed by rebuilding this
  // project's own rows entirely fresh from live local state every
  // render, same fix already applied once before for a narrower version
  // of this same staleness bug -- only OTHER projects' tasks (not being
  // edited in this session) still come from the `allTasks` snapshot.
  // Phase 9 (2026-08-21): "Actual" shows today's real committed state --
  // THIS project's own tasks are read as-is from the `allTasks` snapshot
  // (their last-Saved dates), not recomputed from any draft chain, so the
  // heat-map reflects what's genuinely true right now. The other three
  // preview options keep the original live-draft substitution below.
  // Phase 10 (2026-08-21): pulled into a per-mode function so the
  // snapshot can render all 4 scenarios as simultaneous rows instead of
  // computing just the one currently-toggled mode -- identical logic to
  // the Phase 9 version, just callable once per scenario.
  function buildEffectiveForMode(mode: UtilPreviewMode): { tasks: UtilTaskRow[]; projects: UtilProjectRow[] } {
    const chain = previewChainFor(mode);
    // 2026-10-02 (Sandra): "Committed would show me all baseline approved
    // numbers while Forecasted and Theoretical would show how bandwidth
    // would look if I approve this." Committed = STARTED projects only
    // (anything past Draft -- Draft includes Awaiting Baseline Approval);
    // Forecasted/Theoretical = that same committed load + THIS project's
    // plan. Other Draft/pending projects never count.
    const isCommitted = (pid: string | null | undefined) => {
      const p = allProjects.find((x) => x.id === pid);
      return !!p && !!p.wbs_status && p.wbs_status !== "draft";
    };
    // Phase 23 (2026-08-24) bugfix: estimated_hours now carried through
    // onto these rows -- see previewDailyHoursFor below for why this
    // matters (the old points-based dailyPointsFor never used it at all,
    // which was the actual bug Sandra reported).
    const tasks: UtilTaskRow[] =
      mode === "actual"
        ? allTasks.filter((t) => isCommitted(t.project_id)).map((t) => ({
            id: t.id,
            project_id: t.project_id,
            parent_task_id: t.parent_task_id ?? null,
            assignee_id: t.assignee_id,
            status: t.status,
            start_date: t.start_date,
            current_due_date: t.current_due_date,
            effort: t.effort,
            estimated_hours: t.estimated_hours,
          }))
        : [
            ...allTasks
              .filter((t) => t.project_id !== projectId && isCommitted(t.project_id))
              .map((t) => ({
                id: t.id,
                project_id: t.project_id,
                parent_task_id: t.parent_task_id ?? null,
                assignee_id: t.assignee_id,
                status: t.status,
                start_date: t.start_date,
                current_due_date: t.current_due_date,
                effort: t.effort,
                estimated_hours: t.estimated_hours,
              })),
            // This project's own depth-0 parent rows are dropped here.
            // EVERY project's parent rows (including the ones coming from
            // `allTasks` above, and this project's own in "actual" mode) are
            // then dropped again, globally, by the shared allocation engine
            // (createAllocationEngine -> parentTaskIdsOf).
            //
            // P0 bugfix (2026-08-31): that global pass is new. This filter
            // used to be the ONLY parent exclusion in this snapshot, so
            // parents from every OTHER project -- and, in "actual" mode,
            // this project's own -- were counted on top of their children.
            // Parents are auto-populated with estimated_hours = sum(children)
            // AND inherit the children's assignee, so any 2-level group was
            // counted TWICE here while Utilization.tsx and HoursOverview.tsx
            // (which both exclude parents globally) counted it once. That is
            // why the same person showed ~2x hours/% on this panel.
            ...orderedTasks
              .filter((t) => !(t.depth === 0 && hasChildren(t.id)))
              .map((t) => {
                const entry = chain?.get(t.id);
                return {
                  id: t.id,
                  project_id: t.project_id,
                  parent_task_id: t.parent_task_id ?? null,
                  assignee_id: t.assignee_id,
                  status: t.status,
                  start_date: entry?.start ?? t.start_date,
                  current_due_date: entry?.end ?? t.current_due_date,
                  effort: t.effort,
                  estimated_hours: t.estimated_hours,
                };
              }),
          ];

    // Same live-draft idea for THIS project's own row in the PM-overhead
    // calculation (Sandra: "when project owner has been selected and start
    // date - fill out the heat map based on how we have set up PM
    // overheads... update the PM overhead utilization to fill as the dates
    // progress while building the WBS"). `allProjects` is a one-time
    // snapshot fetched at page load -- swap this project's row for a live
    // one built from the current draft Owner + derived Start/End span, so
    // picking an Owner or extending the schedule (adding/replanning tasks)
    // updates PM-overhead points immediately, same pattern as tasks above.
    const summary = mode !== "actual" && chain ? chainOverallSummary(chain) : null;
    // Bugfix (2026-08-28, Sandra: "how come my PM overhead on 9/10 is not
    // reflecting when the tasks list is until sept 10?"): this preview
    // project row's `end_date` (which the shared engine's projectPmDays
    // uses to decide which days still owe the owner PM overhead) came
    // ONLY from chainOverallSummary(chain) -- but that walks chainByMode's
    // own parent+leaf map, a SEPARATE derivation from `tasks` above (which
    // is what the heat-map row itself actually renders and what Sandra is
    // comparing against). The two are supposed to always agree, but
    // there's no guarantee of that as either derivation evolves -- so
    // PM-overhead's own end-of-window can silently land a day (or more)
    // short of the last task day actually visible on screen, exactly this
    // symptom. Fix: take whichever of the two is LATER, so PM overhead can
    // never end before the last task day this same render pass is already
    // showing, regardless of any future drift between the two derivations.
    const tasksMaxEnd = tasks.reduce<string | null>((max, t) => {
      const end = t.current_due_date ? t.current_due_date.slice(0, 10) : null;
      if (!end) return max;
      return !max || end > max ? end : max;
    }, null);
    const previewEnd = [summary?.end ?? null, tasksMaxEnd].filter((d): d is string => !!d).sort().pop() ?? null;
    // Narrowing note: `project` was already confirmed non-null by the
    // early `if (!project) return ...` guard above this whole render --
    // TS just can't see across this nested function's boundary, hence
    // the assertions.
    const proj = project!;
    const thisCommitted = isCommitted(projectId);
    const projects: UtilProjectRow[] = [
      ...allProjects.filter((p) => p.id !== projectId && isCommitted(p.id)),
      ...(mode === "actual" && !thisCommitted ? [] : [
      mode === "actual"
        // Actual: use this project's own already-committed row verbatim
        // (falls back to the live draft Owner/Start only if it's somehow
        // missing from the snapshot, e.g. a brand-new unsaved project).
        ? allProjects.find((p) => p.id === projectId) ?? {
            id: projectId ?? "",
            owner_id: proj.owner_id,
            start_date: proj.start_date,
            end_date: proj.start_date,
          }
        : {
            id: projectId ?? "",
            owner_id: proj.owner_id,
            start_date: proj.start_date,
            end_date: previewEnd ?? proj.start_date,
          },
      ]),
    ];
    return { tasks, projects };
  }

  const effectiveForMode: Record<UtilPreviewMode, { tasks: UtilTaskRow[]; projects: UtilProjectRow[] }> = {
    actual: buildEffectiveForMode("actual"),
    full_capacity: buildEffectiveForMode("full_capacity"),
    standard_suggested: buildEffectiveForMode("standard_suggested"),
    standard_committed: buildEffectiveForMode("standard_committed"),
  };

  // Phase 23 (2026-08-24) bugfix: Sandra -- "the utilization snapshot
  // only captures the PM overhead... does not actually capture the
  // foreseen utilization if ever the tasks will be plotted." Root cause:
  // this snapshot panel was calling utilizationCalc.ts's dailyPointsFor,
  // a leftover from BEFORE the Phase 1/2 hours-based Utilization/Day
  // Planner refactor -- it only read a task's coarse `effort` tier and
  // ignored estimated_hours entirely, plus it carried its own stale
  // PM-overhead constant.
  //
  // 2026-08-31: the local hours-based reimplementation that replaced it
  // (previewTaskHoursOnDate / previewPmHoursFor / previewDailyHoursFor) is
  // now itself gone -- it was a FOURTH copy of the same math, and it was
  // holiday-blind, Time-Off-blind, applied no global parent-task exclusion,
  // and read the stale persisted projects.end_date for the PM window. All
  // four surfaces now go through createAllocationEngine.
  //
  // One engine per preview scenario (each scenario substitutes its own
  // mode-computed Start/End dates for this project's tasks). No history is
  // passed: this previews the CURRENT draft plan, not historical truth --
  // same as before.
  const utilTodayStr = toISO(new Date());
  const engineForMode: Record<UtilPreviewMode, AllocationEngine> = {
    actual: createAllocationEngine({
      tasks: effectiveForMode.actual.tasks,
      projects: effectiveForMode.actual.projects,
      holidays: holidaySet,
      availability,
      todayStr: utilTodayStr,
    }),
    full_capacity: createAllocationEngine({
      tasks: effectiveForMode.full_capacity.tasks,
      projects: effectiveForMode.full_capacity.projects,
      holidays: holidaySet,
      availability,
      todayStr: utilTodayStr,
    }),
    standard_suggested: createAllocationEngine({
      tasks: effectiveForMode.standard_suggested.tasks,
      projects: effectiveForMode.standard_suggested.projects,
      holidays: holidaySet,
      availability,
      todayStr: utilTodayStr,
    }),
    standard_committed: createAllocationEngine({
      tasks: effectiveForMode.standard_committed.tasks,
      projects: effectiveForMode.standard_committed.projects,
      holidays: holidaySet,
      availability,
      todayStr: utilTodayStr,
    }),
  };

  const utilWindowStart = addDays(parseLocalDate(utilAnchorDate), utilWindowOffset * UTIL_WINDOW_DAYS);
  const utilDays: Date[] = Array.from({ length: UTIL_WINDOW_DAYS }, (_, i) => addDays(utilWindowStart, i));

  function utilAvailability(personId: string, dateStr: string): AvailabilityRow | undefined {
    return availability.find((a) => a.person_id === personId && a.date === dateStr);
  }

  const owner = people.find((p) => p.id === project.owner_id);
  // Active names, always including the project's own current value even
  // if it's since been deactivated -- same "never make an existing value
  // disappear from its own picker" convention Projects.tsx uses.
  const categoryPickerOptions = Array.from(
    new Set([
      ...projectCategoryOptions.filter((c) => c.is_active).map((c) => c.name),
      ...(project.category ? [project.category] : []),
    ])
  );
  const sourcePickerOptions = Array.from(
    new Set([
      ...projectSourceOptions.filter((s) => s.is_active).map((s) => s.name),
      ...(project.source_id ? [projectSourceOptions.find((s) => s.id === project.source_id)?.name].filter((n): n is string => !!n) : []),
    ])
  );
  const planningTypePickerOptions = Array.from(
    new Set([
      ...projectPlanningTypeOptions.filter((t) => t.is_active).map((t) => t.name),
      ...(project.planning_type_id ? [projectPlanningTypeOptions.find((t) => t.id === project.planning_type_id)?.name].filter((n): n is string => !!n) : []),
    ])
  );
  const projectTypePickerOptions = Array.from(
    new Set([
      ...projectTypeOptions.filter((t) => t.is_active).map((t) => t.name),
      ...(project.project_type_id ? [projectTypeOptions.find((t) => t.id === project.project_type_id)?.name].filter((n): n is string => !!n) : []),
    ])
  );

  // Gantt chart (Sandra, 2026-07-24): a visual timeline below the task
  // table, built LAST and deliberately after every scheduling-logic
  // change above so it renders the final, settled model. Shows whichever
  // mode is currently toggled active (same "Save using" control the rest
  // of the page already uses) -- one timeline at a time, not both modes
  // overlaid. Bars are colored by ASSIGNEE (not by mode) so a person with
  // several overlapping bars in the same window is an immediate visual
  // flag of over-allocation -- the actual motivation Sandra gave for
  // wanting per-person colors at all.
  // Round (2026-07-28): widened 28->34 (matches TimelineView's own day-cell
  // width elsewhere in the app) and switched from "one Gantt, whichever
  // mode is toggled" to "both Gantts, always" -- see ganttMetricsFor/
  // renderGantt below. Sandra flagged the single-mode Gantt read as
  // cramped/hard to follow, especially with dependency connector lines
  // layered on top -- the wider day column gives the elbow lines more
  // room to read clearly, on top of just being less crowded on its own.
  const GANTT_DAY_WIDTH = 34;
  const GANTT_NAME_COL_WIDTH = 220;
  const GANTT_HEADER_HEIGHT = 24; // matches the date-label row's own height
  const GANTT_ROW_HEIGHT = 26; // matches each task row's own height

  function ganttMetricsFor(chain: Map<string, ChainEntry | null>) {
    const summary = chainOverallSummary(chain);
    const startDate = summary.start ? addDays(parseLocalDate(summary.start), -1) : null;
    const endDate = summary.end ? addDays(parseLocalDate(summary.end), 1) : null;
    const days: Date[] =
      startDate && endDate
        ? (() => {
            const out: Date[] = [];
            for (let d = new Date(startDate); d <= endDate; d = addDays(d, 1)) out.push(new Date(d));
            return out;
          })()
        : [];
    const widthPx = days.length * GANTT_DAY_WIDTH;
    return { startDate, days, widthPx };
  }
  function ganttDayOffsetPx(startDate: Date | null, dateStr: string): number {
    if (!startDate) return 0;
    const diffDays = Math.round((parseLocalDate(dateStr).getTime() - startDate.getTime()) / 86400000);
    return diffDays * GANTT_DAY_WIDTH;
  }
  function ganttBarWidthPx(startStr: string, endStr: string): number {
    const diffDays = Math.round((parseLocalDate(endStr).getTime() - parseLocalDate(startStr).getTime()) / 86400000) + 1;
    return Math.max(diffDays, 1) * GANTT_DAY_WIDTH;
  }

  // Sandra, 2026-07-24: "is it ok if we show dependencies via a light broken
  // or thin line just to show relationship?" -- confirmed as a READ-ONLY
  // visual only (drawn from the existing "Depends on" data, using whichever
  // mode's chain is currently active, same as the bars themselves). This is
  // NOT the deferred "Gantt drag-linking" feature (creating/editing a
  // dependency by dragging between bars) -- that's a separate, bigger
  // interaction design still not started. An elbow (horizontal-vertical-
  // horizontal) path reads more like a real Gantt tool than a straight
  // diagonal and avoids visually cutting across unrelated bars in between.
  // Sandra confirmed she wants conflict-awareness: a normal edge is a
  // light dashed gray line ("light broken ... thin line"); an edge where
  // the successor starts on or before the predecessor's own End under the
  // active mode (the same test `dependencyConflict` already uses) turns
  // solid amber, matching the existing warning-triangle icon's color, so
  // the same conflict is visible on the Gantt without checking the table.
  function ganttConnectors(chain: Map<string, ChainEntry | null>, markerKey: string, startDate: Date | null) {
    const rowIndexOf = new Map(orderedTasks.map((t, i) => [t.id, i]));
    const elems: JSX.Element[] = [];
    for (const t of orderedTasks) {
      const depIds = dependsOnIdsFor(t.id);
      if (!depIds.length) continue;
      const succEntry = chain.get(t.id);
      const succRow = rowIndexOf.get(t.id);
      if (!succEntry || succRow === undefined) continue;
      for (const depId of depIds) {
        const predEntry = chain.get(depId);
        const predRow = rowIndexOf.get(depId);
        if (!predEntry || predRow === undefined) continue;
        const x1 = GANTT_NAME_COL_WIDTH + ganttDayOffsetPx(startDate, predEntry.end) + GANTT_DAY_WIDTH;
        const y1 = GANTT_HEADER_HEIGHT + predRow * GANTT_ROW_HEIGHT + GANTT_ROW_HEIGHT / 2;
        const x2 = GANTT_NAME_COL_WIDTH + ganttDayOffsetPx(startDate, succEntry.start);
        const y2 = GANTT_HEADER_HEIGHT + succRow * GANTT_ROW_HEIGHT + GANTT_ROW_HEIGHT / 2;
        // Sandra flagged this connector was rendering but essentially
        // invisible in practice: (1) `var(--border)` (#e3e7ec) is a
        // near-white hairline color meant for subtle table borders, far
        // too faint for a line drawn over a plain white Gantt background;
        // (2) a Finish-to-Start dependency's successor almost always
        // starts the very next working day after its predecessor ends --
        // there's rarely any real horizontal gap between the two bars, so
        // the old 6px-minimum elbow jog was too small to read as anything
        // more than a stray pixel. Fixed by switching the neutral color to
        // `var(--muted)` (a real medium gray already used elsewhere on
        // this page for secondary text -- still reads as "light/quiet"
        // next to the bold amber conflict color, just not literally
        // invisible) and widening the minimum jog to 14px.
        //
        // Round 16 (Sandra, after arrowheads shipped): the strict H-V-H
        // elbow above looked "crooked"/boxy whenever the predecessor and
        // successor sit several rows apart (e.g. routing past an
        // in-between parent row) while their bars are horizontally close
        // -- a long vertical run bookended by two short horizontal jogs
        // reads as an awkward rectangle rather than a connector. Sandra
        // confirmed she doesn't need the line to originate from the exact
        // pixel of the bar's own edge if that's what it takes to look
        // cleaner, so this switched to a smooth cubic-bezier S-curve
        // instead of a rigid right-angle path -- no jog-length tuning
        // needed, and it naturally looks fine regardless of how many rows
        // apart the two tasks are. Control points pull the curve
        // horizontally out from each endpoint by up to a third of the
        // total horizontal gap (min 14px, same floor as before) before
        // bending toward the other end.
        const conflict = succEntry.start <= predEntry.end;
        const dx = Math.max((x2 - x1) / 3, 14);
        const path = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
        elems.push(
          <path
            key={`${depId}->${t.id}`}
            d={path}
            fill="none"
            stroke={conflict ? "var(--warning-text, #b45309)" : "var(--muted, #8a94a6)"}
            strokeWidth={conflict ? 1.1 : 0.9}
            strokeDasharray={conflict ? undefined : "4,3"}
            markerEnd={`url(#${conflict ? `gantt-arrow-conflict-${markerKey}` : `gantt-arrow-neutral-${markerKey}`})`}
          />
        );
      }
    }
    return elems;
  }

  return (
    <div className="wbs-modern-page">
      <style>{`
        .wbs-view-tab { padding: 9px 2px; border: none; border-bottom: 2px solid transparent; border-radius: 0; background: transparent; color: var(--text-secondary); font-size: 12.5px; font-weight: 600; cursor: pointer; width: auto; font-family: inherit; }
        .wbs-view-tab.on { border-bottom-color: var(--accent); color: var(--accent); font-weight: 700; }
        .wbs-phase-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; margin: 0 0 10px; }
        .wbs-phase-kpi { display: grid; gap: 6px; text-align: left; padding: 10px 12px; background: #fff; border: 1px solid #dce7f3; border-radius: 10px; cursor: pointer; font-family: inherit; width: auto; transition: border-color .12s, box-shadow .12s; box-shadow: 0 1px 2px rgba(31, 71, 117, 0.035); }
        .wbs-phase-kpi:hover { border-color: #b9cde4; }
        .wbs-phase-kpi-label { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 700; color: #304963; }
        .wbs-phase-kpi-nums { display: flex; align-items: baseline; gap: 8px; font-size: 10.5px; color: var(--muted); }
        .wbs-phase-kpi-nums strong { font-family: var(--font-heading); font-size: 18px; line-height: 1.1; color: #17324f; font-weight: 700; }
        .wbs-phase-kpi-bar { display: block; height: 4px; border-radius: 999px; background: #edf2f8; overflow: hidden; }
        .wbs-phase-kpi-bar > span { display: block; height: 100%; border-radius: 999px; }
        .wbs-modern-page .wbs-toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 10px; margin: 0 0 8px; }
        .wbs-toolbar select { width: auto; height: 30px; padding: 0 24px 0 9px; font-size: 11.5px; border: 1px solid #d6e2ef; border-radius: 8px; background-color: #fff; color: #304963; font-family: inherit; }
        .wbs-toolbar select.on { border-color: var(--accent); color: var(--accent); background-color: var(--accent-bg); font-weight: 600; }
        .wbs-search { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 9px; border: 1px solid #d6e2ef; border-radius: 8px; background: #fff; color: var(--muted); width: 220px; box-sizing: border-box; }
        .wbs-search:focus-within { border-color: var(--accent); }
        .wbs-search input { border: none; outline: none; background: transparent; font-size: 11.5px; width: 100%; min-width: 0; padding: 0; height: auto; box-shadow: none; font-family: inherit; }
        .wbs-seg { display: inline-flex; border: 1px solid #d6e2ef; border-radius: 8px; overflow: hidden; background: #fff; }
        .wbs-seg button { border: none; border-radius: 0; background: transparent; padding: 0 11px; height: 28px; font-size: 11.5px; font-weight: 500; color: var(--muted); cursor: pointer; width: auto; font-family: inherit; }
        .wbs-seg button + button { border-left: 1px solid #e3ebf4; }
        .wbs-seg button.on { background: var(--accent-bg); color: var(--accent); font-weight: 700; }
        .wbs-seg-label { font-size: 11px; color: var(--muted); font-weight: 600; }
        .wbs-clear-btn { display: inline-flex; align-items: center; gap: 4px; height: 30px; padding: 0 8px; border: none; border-radius: 8px; background: transparent; color: var(--accent); font-size: 11.5px; font-weight: 600; cursor: pointer; width: auto; font-family: inherit; }
        .wbs-chip { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 10px; border-radius: 999px; border: 1px solid #d6e2ef; background: #fff; font-size: 11.5px; color: var(--muted); cursor: pointer; width: auto; font-family: inherit; }
        .wbs-chip.on { color: #17324f; font-weight: 600; }
        .wbs-summary { display: flex; align-items: stretch; flex-wrap: wrap; gap: 0; padding: 12px 6px !important; margin-bottom: 12px; }
        .wbs-summary-item { display: grid; gap: 4px; padding: 0 18px; border-right: 1px solid #e5edf6; min-width: 0; }
        .wbs-summary-label { font-size: 11px; color: var(--muted); }
        .wbs-summary-value { display: inline-flex; align-items: center; gap: 7px; font-size: 12.5px; color: #17324f; white-space: nowrap; }
        .wbs-avatar { width: 22px; height: 22px; border-radius: 50%; color: #fff; font-size: 9.5px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
        .wbs-summary-actions { margin-left: auto; display: flex; align-items: center; gap: 10px; padding: 0 12px; flex-wrap: wrap; }
        .wbs-summary-more, .wbs-summary-need { display: inline-flex; align-items: center; gap: 4px; border: none; background: transparent; color: var(--accent); font-size: 12px; font-weight: 600; cursor: pointer; padding: 4px 2px; width: auto; font-family: inherit; }
        .wbs-summary-need { color: #b45309; background: #fff7ed; border-radius: 999px; padding: 3px 10px; }
        .wbs-modern-page .wbs-workspace-head { padding: 0 !important; margin-bottom: 8px; }
        .wbs-head-row { display: flex; align-items: center; gap: 12px; padding: 12px 14px 10px; flex-wrap: wrap; }
        .wbs-head-icon { width: 34px; height: 34px; border-radius: 9px; background: var(--accent-bg); color: var(--accent); display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
        .wbs-head-title { font-family: var(--font-heading); font-size: 15px; font-weight: 700; color: #17324f; }
        .wbs-head-sub { font-size: 11px; color: var(--muted); margin-top: 2px; }
        .wbs-head-controls { margin-left: auto; display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
        .wbs-head-group { display: inline-flex; align-items: center; gap: 6px; }
        .wbs-toolbar-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 0 14px 12px; }
        .wbs-toolbar-row select { width: auto; height: 30px; padding: 0 24px 0 9px; font-size: 11.5px; border: 1px solid #d6e2ef; border-radius: 8px; background-color: #fff; color: #304963; font-family: inherit; }
        .wbs-toolbar-row select.on { border-color: var(--accent); color: var(--accent); background-color: var(--accent-bg); font-weight: 600; }
        .wbs-toolbar-actions { margin-left: auto; display: flex; align-items: center; gap: 8px; }
        .wbs-add-btn { display: inline-flex; align-items: center; gap: 6px; padding-right: 6px !important; }
        .wbs-add-caret { display: inline-flex; align-items: center; margin-left: 4px; padding-left: 6px; border-left: 1px solid rgba(255,255,255,.4); }
        .wbs-menu { position: fixed; z-index: 1181; width: 260px; padding: 5px !important; box-shadow: 0 8px 24px rgba(15,41,66,.18); display: grid; }
        .wbs-menu-item { display: flex; align-items: center; gap: 8px; width: 100%; padding: 7px 9px; border: none; background: transparent; text-align: left; font-size: 12px; color: var(--text); cursor: pointer; border-radius: 6px; font-family: inherit; }
        .wbs-menu-item:hover, .wbs-menu-item:focus-visible { background: var(--hover-bg); outline: none; }
        .wbs-menu-label { font-size: 10px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; color: var(--muted); padding: 6px 9px 3px; }
        .wbs-menu-sep { height: 1px; background: var(--border); margin: 4px 2px; }
        .wbs-menu-dot { width: 8px; height: 8px; border-radius: 2px; flex-shrink: 0; }
        .wbs-menu-note { font-size: 11px; color: var(--muted); padding: 6px 9px; }
        .wbs-phase-row td { padding: 0 !important; }
        .wbs-phase-inner { display: flex; align-items: center; gap: 9px; padding: 7px 10px; min-height: 40px; }
        .wbs-phase-chev { border: none; background: transparent; cursor: pointer; display: inline-flex; padding: 2px; border-radius: 5px; width: auto; }
        .wbs-phase-chev:focus-visible, .wbs-phase-name:focus-visible, .wbs-phase-more:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
        span.wbs-phase-chev { width: 19px; }
        .wbs-phase-num { width: 20px; height: 20px; border-radius: 50%; color: #fff; font-size: 10.5px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
        .wbs-phase-name { border: none; background: transparent; padding: 0; font-family: var(--font-heading); font-size: 13px; font-weight: 700; cursor: pointer; width: auto; white-space: nowrap; }
        .wbs-phase-name:hover { text-decoration: underline; }
        .wbs-phase-name.off { color: #94a3b8; text-decoration: line-through; cursor: default; }
        .wbs-phase-meta { font-size: 11px; color: var(--muted); white-space: nowrap; }
        .wbs-phase-pct { display: inline-flex; align-items: center; gap: 6px; font-size: 10.5px; font-weight: 700; color: #304963; }
        .wbs-phase-pct-bar { width: 54px; height: 4px; border-radius: 999px; background: rgba(15,41,66,.1); overflow: hidden; display: inline-block; }
        .wbs-phase-pct-bar > span { display: block; height: 100%; }
        .wbs-phase-current { font-size: 10px; font-weight: 700; border: 1px solid; border-radius: 999px; padding: 1px 7px; background: #fff; white-space: nowrap; }
        .wbs-phase-ms { margin-left: auto; display: inline-flex; align-items: center; justify-content: flex-start; gap: 7px; font-size: 11.5px; font-weight: 600; color: #17324f; white-space: nowrap; padding-left: 12px; border-left: 1px solid rgba(15,41,66,.12); width: 172px; flex-shrink: 0; box-sizing: border-box; overflow: hidden; text-overflow: ellipsis; } /* 2026-10-23: fixed width so milestones line up */
        .wbs-phase-ms.off { color: #94a3b8; font-weight: 500; }
        .wbs-ms-diamond { width: 9px; height: 9px; transform: rotate(45deg); background: #cbd5e1; display: inline-block; flex-shrink: 0; }
        .wbs-phase-more { border: none; background: transparent; cursor: pointer; display: inline-flex; padding: 3px; border-radius: 5px; color: var(--muted); width: auto; }
        .wbs-phase-more:hover { background: rgba(15,41,66,.06); }
        .wbs-phase-more-spacer { width: 20px; }
        .wbs-phase-row.is-off td { background: #f8fafc; border-top: 1px dashed #e2e8f0; }
        .wbs-phase-row.is-filtered td { box-shadow: inset 3px 0 0 currentColor; }
        .wbs-guidance { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 10px; padding: 10px 14px; border: 1px solid #dce7f3; border-radius: 10px; background: #f7fbff; font-size: 12px; color: #304963; }
        .wbs-guidance-link { margin-left: auto; font-size: 12px; font-weight: 600; color: var(--accent); }
        .wbs-modern-page {
          background: var(--bg);
          margin: -16px;
          padding: 18px 22px 40px;
          min-height: 100vh;
          color: var(--text);
        }
        .wbs-modern-page .card {
          background: #ffffff;
          border: 1px solid #dce7f3;
          border-radius: 10px;
          box-shadow: 0 1px 2px rgba(31, 71, 117, 0.035);
        }
        .wbs-modern-page h1 {
          margin: 0;
          font-size: 21px;
          line-height: 1.25;
          letter-spacing: -0.015em;
          color: #17324f;
        }
        .wbs-modern-page .back-link {
          color: #2563eb;
          font-weight: 600;
          text-decoration: none;
        }
        .wbs-modern-page .data-table thead th {
          background: #f8fbff;
          color: #71839a;
          font-size: 10.5px;
          letter-spacing: .015em;
        }
        .wbs-modern-page .data-table td {
          background: #fff;
        }
        .wbs-modern-page .wbs-field-box {
          min-height: 34px;
          display: flex;
          align-items: center;
        }
        .wbs-modern-page td.wbs-editable-cell {
          background: #fff !important;
        }
        .wbs-modern-page tr:hover td.wbs-editable-cell {
          background: #f8fbff !important;
        }
        .wbs-modern-page td.wbs-readonly-cell {
          background: #f3f5f7 !important;
          color: #718096;
        }
        .wbs-modern-page .wbs-required-start {
          color: #d97706;
          font-size: 9px;
          font-weight: 900;
          margin-left: 3px;
        }
        .wbs-modern-page .wbs-row-gutter-controls {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 2px;
          width: 100%;
          min-height: 24px;
        }
        .wbs-modern-page .wbs-row-select,
        .wbs-modern-page .wbs-row-grip,
        .wbs-modern-page .wbs-row-actions {
          opacity: 0;
          transition: opacity .12s ease;
        }
        .wbs-modern-page tr.wbs-task-row:hover .wbs-row-select,
        .wbs-modern-page tr.wbs-task-row:hover .wbs-row-grip,
        .wbs-modern-page tr.wbs-task-row:hover .wbs-row-actions,
        .wbs-modern-page tr.wbs-task-row.wbs-selected .wbs-row-select {
          opacity: 1;
        }
        .wbs-modern-page tr.wbs-task-row.wbs-selected {
          box-shadow: inset 3px 0 0 #1976ed;
        }
        .wbs-modern-page tr.wbs-task-row.wbs-selected td {
          background-image: linear-gradient(rgba(25,118,237,.035), rgba(25,118,237,.035));
        }
        .wbs-modern-page .wbs-row-select {
          width: 14px;
          height: 14px;
          margin: 0;
          accent-color: #1976ed;
          cursor: pointer;
        }
        .wbs-modern-page .wbs-row-grip {
          display: inline-flex;
          align-items: center;
          justify-content: center;
        }
        .wbs-modern-page .wbs-row-actions {
          display: inline-flex;
          align-items: center;
          gap: 1px;
        }
        .wbs-modern-page .wbs-project-info-grid .wbs-field-box {
          width: 100%;
          min-width: 0 !important;
          box-sizing: border-box;
        }
        .wbs-modern-page .btn-primary,
        .wbs-modern-page .btn-secondary {
          border-radius: 999px;
          padding-left: 16px;
          padding-right: 16px;
        }
        .wbs-modern-page .btn-primary {
          box-shadow: 0 1px 2px rgba(37, 99, 235, .12);
        }
        @media (max-width: 1250px) {
          .wbs-modern-page .wbs-project-setup-layout { grid-template-columns: 1fr !important; }
          .wbs-modern-page .wbs-project-info-grid { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; }
          .wbs-modern-page .wbs-project-setup-layout > div:last-child { min-height: 96px; }
        }
        @media (max-width: 900px) {
          .wbs-modern-page .wbs-project-info-grid { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
        }
        @media (max-width: 650px) {
          .wbs-modern-page { margin: -10px; padding: 14px 12px 32px; }
          .wbs-modern-page .wbs-project-info-grid { grid-template-columns: 1fr !important; }
        }
      `}</style>
      {dialog}
      {ownerTransferOpen && project && me && (
        <OwnerTransferModal
          projectId={project.id}
          projectLabel={`P-${String(project.project_number).padStart(4, "0")} ${project.name}`}
          currentOwnerId={project.owner_id}
          meId={me.id}
          people={people}
          onClose={() => setOwnerTransferOpen(false)}
          onSubmitted={async (status) => {
            setOwnerTransferOpen(false);
            await loadAll(true);
            await alert({
              title: "Transfer request sent",
              message:
                status === "pending_approval"
                  ? "It goes to your supervisor for approval, then the new owner accepts it. You stay the owner until the handover date."
                  : "The new owner will see it in the Approval Center. Ownership moves on the handover date once they accept.",
            });
          }}
        />
      )}
      {rebaselineOpen && project && me && (
        <RebaselineModal
          projectId={project.id}
          projectLabel={`P-${String(project.project_number).padStart(4, "0")} ${project.name}`}
          baselineVersion={activeBaseline?.version_number ?? 1}
          currentBaselineEnd={project.original_due_date ?? project.end_date}
          initialCommitmentEnd={project.committed_end_date ?? project.original_due_date ?? project.end_date}
          tasks={tasks}
          dependencies={dependencies}
          people={people}
          meId={me.id}
          onClose={() => setRebaselineOpen(false)}
          onSubmitted={async () => {
            setRebaselineOpen(false);
            await loadAll(true);
            await alert({
              title: "Re-baseline request sent",
              message: "Your approver will see it in the Approval Center. The plan stays on the current baseline until it's approved.",
            });
          }}
        />
      )}
      {checklistDialog}
      {assigneePicker.element}
      {outputPickDlg && (() => {
        const d = outputPickDlg;
        const pt = tasks.find((x) => x.id === d.taskId);
        const close = () => setOutputPickDlg(null);
        return (
          <Modal title="Please select output type" onClose={close} width={420}>
            <div style={{ display: "grid", gap: 12, fontSize: 13 }}>
              <div style={{ color: "var(--muted)" }}>
                <strong style={{ color: "var(--text)" }}>{pt?.name}</strong> is now <strong style={{ color: "var(--text)" }}>{d.wtName}</strong>. Its current Output Type doesn't belong to this Work Type.
              </div>
              <select autoFocus value={d.choice} onChange={(e) => setOutputPickDlg({ ...d, choice: e.target.value })} style={{ fontSize: 12.5, padding: "8px 10px", border: "1px solid var(--border)", borderRadius: 8 }}>
                <option value="">Select an output type…</option>
                {d.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button className="btn-secondary" onClick={close}>Cancel</button>
                <button className="btn-primary" disabled={!d.choice} onClick={() => {
                  close();
                  const patch = { work_type_id: d.wtId, output_type_id: d.choice, output_count: null };
                  // Still a review / sign-off without a link? Ask which task it checks first.
                  if ((d.wtName === QA_WORK_TYPE || d.wtName === SIGNOFF_WORK_TYPE) && (isLifecycle && isR1Project(project)) && !dependencies.some((x) => x.task_id === d.taskId)) {
                    setReviewLinkDlg({ taskId: d.taskId, patch, kind: d.wtName, choice: "" });
                    return;
                  }
                  saveTaskField(d.taskId, patch);
                }}>Save</button>
              </div>
            </div>
          </Modal>
        );
      })()}
      {scopeAsk && createPortal(
        <div style={{ position: "fixed", inset: 0, zIndex: 1300, background: "rgba(15,41,66,.35)", display: "grid", placeItems: "center", padding: 16 }}>
          <div role="dialog" aria-modal="true" aria-labelledby="scope-ask-title" className="card" style={{ width: "min(440px, 100%)", padding: "22px 24px 20px", borderRadius: 12, boxShadow: "0 18px 40px rgba(15,41,66,.22)", position: "relative" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <h3 id="scope-ask-title" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Include Analysis &amp; Scoping?</h3>
              <span style={{ position: "relative", display: "inline-flex" }}>
                <button type="button" aria-label="How phase dependencies work" onMouseEnter={() => setScopeTip(true)} onMouseLeave={() => setScopeTip(false)} onFocus={() => setScopeTip(true)} onBlur={() => setScopeTip(false)} onClick={() => setScopeTip((o) => !o)}
                  style={{ width: 22, height: 22, borderRadius: "50%", border: "none", padding: 0, display: "grid", placeItems: "center", background: scopeTip ? "var(--accent)" : "var(--accent-soft, #e3eefb)", color: scopeTip ? "#fff" : "var(--accent)", fontWeight: 700, fontSize: 12, fontStyle: "italic", cursor: "help" }}>i</button>
                {scopeTip && (
                  <div role="tooltip" style={{ position: "absolute", top: -6, left: "calc(100% + 12px)", width: 250, zIndex: 2, background: "#fff", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 10, boxShadow: "0 12px 28px rgba(15,41,66,.18)", padding: "12px 14px", fontSize: 12.5, lineHeight: 1.45 }}>
                    <strong style={{ display: "block", marginBottom: 6, fontSize: 13 }}>How phase dependencies work</strong>
                    <ul style={{ margin: 0, paddingLeft: 16, display: "grid", gap: 3 }}>
                      <li>Including this phase adds the 5 standard scoping tasks.</li>
                      <li>Design opens after scoping is completed and signed off.</li>
                      <li>Skipping this phase lets you plan the remaining phases now.</li>
                      <li>You can add Analysis &amp; Scoping later from the phase menu.</li>
                    </ul>
                  </div>
                )}
              </span>
            </div>
            <p style={{ margin: "10px 0 20px", color: "var(--text-secondary)", fontSize: 14, lineHeight: 1.5 }}>Would you like to start your project with the standard scoping tasks?</p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button type="button" className="btn-secondary" onClick={() => { const r = scopeAsk.resolve; setScopeAsk(null); setScopeTip(false); r(false); }} style={{ minWidth: 120 }}>Skip phase</button>
              <button type="button" className="btn-primary" autoFocus onClick={() => { const r = scopeAsk.resolve; setScopeAsk(null); setScopeTip(false); r(true); }} style={{ minWidth: 130 }}>Include phase</button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {scopeToast && createPortal(
        <div role="status" style={{ position: "fixed", right: 20, bottom: 20, zIndex: 1300, width: "min(360px, calc(100vw - 32px))", display: "flex", alignItems: "flex-start", gap: 10, padding: "12px 14px", borderRadius: 10, background: "var(--success-bg, #ecf8f0)", border: "1px solid var(--success-border, #bfe5cc)", boxShadow: "0 10px 24px rgba(15,41,66,.14)" }}>
          <CheckCircle2 size={22} style={{ color: "#fff", fill: "var(--success-text, #16a34a)", flexShrink: 0 }} />
          <div style={{ flex: 1, display: "grid", gap: 2, fontSize: 13 }}>
            <strong>{scopeToast.title}</strong>
            <span style={{ color: "var(--text-secondary)" }}>{scopeToast.body}</span>
          </div>
          <button type="button" aria-label="Dismiss" onClick={() => setScopeToast(null)} style={{ background: "none", border: "none", padding: 2, color: "var(--muted)", cursor: "pointer", width: "auto", fontSize: 16, lineHeight: 1 }}>×</button>
        </div>,
        document.body
      )}
      {reviewUnlinkDlg && (() => {
        const d = reviewUnlinkDlg;
        const ut = tasks.find((x) => x.id === d.taskId);
        const targets = reviewTargetsFor(d.taskId).filter((x) => x.id !== d.depId);
        const otherWts = workTypes.filter((w) => w.is_active && w.name !== QA_WORK_TYPE && w.name !== SIGNOFF_WORK_TYPE);
        const kind = d.isSignOff ? "sign-off" : "review";
        const flow = d.isSignOff ? "approval" : "review";
        const close = () => setReviewUnlinkDlg(null);
        // Output Types allowed for the chosen Work Type; ask when the current one doesn't fit.
        const allowedOt = d.newWt ? outputTypes.filter((o) => o.is_active && workTypeOutputTypes.some((m) => m.work_type_id === d.newWt && m.output_type_id === o.id)) : [];
        const curOt = ut?.output_type_id ?? null;
        const otFits = !allowedOt.length || (!!curOt && allowedOt.some((o) => o.id === curOt));
        const autoOt = !otFits && allowedOt.length === 1 ? allowedOt[0].id : "";
        const needOt = !otFits && allowedOt.length > 1;
        const ready = d.mode === "relink" ? !!d.choice : !!d.newWt && (!needOt || !!d.newOt);
        const field = { fontSize: 12.5, padding: "8px 10px", border: "1px solid var(--border)", borderRadius: 8, width: "100%", background: "var(--surface, #fff)" } as const;
        const card = (on: boolean) => ({ display: "grid", gap: 6, padding: "12px 14px", borderRadius: 10, border: `1px solid ${on ? "var(--border)" : "var(--border)"}`, background: on ? "var(--surface, #fff)" : "var(--surface-2, #f6f7f9)", boxShadow: on ? "0 1px 3px rgba(15,41,66,.08)" : "none", cursor: "pointer" } as const);
        const option = (mode: "relink" | "regular", title: string, sub: string, body: React.ReactNode) => (
          <div role="radio" aria-checked={d.mode === mode} tabIndex={0} style={card(d.mode === mode)} onClick={() => d.mode !== mode && setReviewUnlinkDlg({ ...d, mode })} onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); setReviewUnlinkDlg({ ...d, mode }); } }}>
            <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span aria-hidden="true" style={{ width: 16, height: 16, borderRadius: "50%", flexShrink: 0, border: d.mode === mode ? "5px solid var(--accent)" : "none", background: d.mode === mode ? "#fff" : "#9aa5b1", boxSizing: "border-box" }} />
              <strong style={{ fontSize: 13.5 }}>{title}</strong>
            </span>
            <span style={{ fontSize: 12, color: "var(--muted)", paddingLeft: 26 }}>{sub}</span>
            {d.mode === mode && <div style={{ paddingLeft: 26, paddingTop: 4 }} onClick={(e) => e.stopPropagation()}>{body}</div>}
          </div>
        );
        return (
          <Modal title="Update dependency" onClose={close} width={500}>
            <div style={{ display: "grid", gap: 14, fontSize: 13 }}>
              <div>
                <strong>{ut?.name}</strong> is a {kind} task. Removing its dependency may affect the {flow} workflow.
              </div>
              <div style={{ fontWeight: 600 }}>How would you like to proceed?</div>
              <div role="radiogroup" style={{ display: "grid", gap: 10 }}>
                {option("relink", "Link to another task", `Keep this as a ${kind} step and select the task it should ${d.isSignOff ? "approve" : "review"}.`, (
                  <select value={d.choice} onChange={(e) => setReviewUnlinkDlg({ ...d, choice: e.target.value })} style={field}>
                    <option value="">Select a task…</option>
                    {targets.map((x) => <option key={x.id} value={x.id}>{x.name || "Untitled task"}</option>)}
                  </select>
                ))}
                {option("regular", "Change to a regular task", `Remove its ${kind} role so it no longer requires ${d.isSignOff ? "an approval" : "a review"} dependency.`, (
                  <div style={{ display: "grid", gap: 8 }}>
                    <select value={d.newWt} onChange={(e) => setReviewUnlinkDlg({ ...d, newWt: e.target.value, newOt: "" })} style={field}>
                      <option value="">Select a work type…</option>
                      {otherWts.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </select>
                    {needOt && (
                      <select value={d.newOt} onChange={(e) => setReviewUnlinkDlg({ ...d, newOt: e.target.value })} style={!d.newOt ? { ...field, borderColor: "var(--warning-text, #b45309)", background: "var(--warning-bg, #fff8e6)" } : field}>
                        <option value="">Please select output type</option>
                        {allowedOt.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                      </select>
                    )}
                  </div>
                ))}
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
                <button className="btn-secondary" onClick={close}>Cancel</button>
                <button className="btn-primary" disabled={!ready} onClick={async () => {
                  close();
                  if (d.mode === "relink") {
                    const blocked = isRelatedTask(d.taskId, d.choice) || wouldCreateDependencyCycle(d.taskId, d.choice);
                    await addDependency(d.taskId, d.choice); // explains a blocked link itself
                    if (!blocked) await removeDependency(d.taskId, d.depId);
                  } else {
                    const otPatch = needOt ? { output_type_id: d.newOt, output_count: null } : autoOt ? { output_type_id: autoOt, output_count: null } : {};
                    saveTaskField(d.taskId, { work_type_id: d.newWt, ...otPatch });
                    await removeDependency(d.taskId, d.depId);
                  }
                }}>Update dependency</button>
              </div>
            </div>
          </Modal>
        );
      })()}
      {reviewLinkDlg && (() => {
        const rt = tasks.find((x) => x.id === reviewLinkDlg.taskId);
        const targets = reviewTargetsFor(reviewLinkDlg.taskId);
        const isSo = reviewLinkDlg.kind === SIGNOFF_WORK_TYPE;
        const phaseLabel = (id: string) => lifecyclePhases.find((ph) => ph.key === (taskPhaseById.get(id) ?? null))?.label ?? "";
        return (
          <Modal title={isSo ? "Which task does this sign off?" : "Which task does this review?"} onClose={() => setReviewLinkDlg(null)} width={460}>
            <div style={{ display: "grid", gap: 12, fontSize: 12.5 }}>
              <div style={{ color: "var(--muted)" }}>
                <strong style={{ color: "var(--text)" }}>{rt?.name || "This task"}</strong> is set to <strong style={{ color: "var(--text)" }}>{reviewLinkDlg.kind}</strong>. Pick the task it checks. It will wait for that task, and that task's owner gets <strong>Ready for Review</strong> instead of Mark Done.
              </div>
              <label style={{ display: "grid", gap: 4 }}>
                <span style={{ fontWeight: 600 }}>{isSo ? "Signs off" : "Reviews"} <span style={{ color: "var(--danger-text)" }}>*</span></span>
                <select autoFocus value={reviewLinkDlg.choice} onChange={(e) => setReviewLinkDlg({ ...reviewLinkDlg, choice: e.target.value })} style={{ fontSize: 12.5, padding: "6px 8px", border: "1px solid var(--border)", borderRadius: 6 }}>
                  <option value="">Choose a task…</option>
                  {targets.map((x) => <option key={x.id} value={x.id}>{phaseLabel(x.id) ? `${phaseLabel(x.id)} › ` : ""}{x.name || "Untitled task"}</option>)}
                </select>
              </label>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button className="btn-secondary" onClick={() => setReviewLinkDlg(null)}>Cancel</button>
                <button className="btn-primary" disabled={!reviewLinkDlg.choice} onClick={() => void confirmReviewLink()}>Link and save</button>
              </div>
            </div>
          </Modal>
        );
      })()}
      {reviewDlg && (() => {
        const rt = tasks.find((x) => x.id === reviewDlg.taskId);
        const draftNow = (project?.wbs_status ?? "draft") === "draft";
        const sel = { fontSize: 12.5, padding: "6px 8px", border: "1px solid var(--border)", borderRadius: 6 } as const;
        const opt = (mode: "review" | "review_signoff", title: string, sub: string) => (
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start", padding: "8px 10px", border: `1px solid ${reviewDlg.mode === mode ? "var(--accent)" : "var(--border)"}`, borderRadius: 8, cursor: "pointer", background: reviewDlg.mode === mode ? "var(--accent-soft, rgba(37,99,235,.06))" : "transparent" }}>
            <input type="radio" checked={reviewDlg.mode === mode} onChange={() => setReviewDlg({ ...reviewDlg, mode, error: "" })} style={{ marginTop: 2 }} />
            <span><strong>{title}</strong><br /><span style={{ color: "var(--muted)" }}>{sub}</span></span>
          </label>
        );
        return (
          <Modal title="Add review steps" onClose={() => (reviewDlg.busy ? undefined : setReviewDlg(null))} width={460}>
            <div style={{ display: "grid", gap: 12, fontSize: 12.5 }}>
              <div style={{ color: "var(--muted)" }}>
                After <strong style={{ color: "var(--text)" }}>{rt?.name || "this task"}</strong>. Tempo adds the steps right below it and links them, so the assignee gets <strong>Ready for Review</strong> instead of Mark Done.
              </div>
              {opt("review", "Review", `Adds "Review · ${rt?.name ?? "task"}". The reviewer gets Pass QA / For Revision.`)}
              {opt("review_signoff", "Review + Sign-off", `Also adds "Sign-Off · ${rt?.name ?? "task"}". The approver gets Approve / For Revision.`)}
              <label style={{ display: "grid", gap: 4 }}>
                <span style={{ fontWeight: 600 }}>Reviewer{draftNow && <span style={{ fontWeight: 400, color: "var(--muted)" }}> · optional in Draft</span>}</span>
                <select value={reviewDlg.reviewer} onChange={(e) => setReviewDlg({ ...reviewDlg, reviewer: e.target.value, error: "" })} style={sel}>
                  <option value="">Not assigned yet</option>
                  {people.filter((pp) => pp.is_active).map((pp) => <option key={pp.id} value={pp.id}>{pp.name}</option>)}
                </select>
              </label>
              {reviewDlg.mode === "review_signoff" && (
                <label style={{ display: "grid", gap: 4 }}>
                  <span style={{ fontWeight: 600 }}>Signs off{draftNow && <span style={{ fontWeight: 400, color: "var(--muted)" }}> · optional in Draft</span>}</span>
                  <select value={reviewDlg.approver} onChange={(e) => setReviewDlg({ ...reviewDlg, approver: e.target.value, error: "" })} style={sel}>
                    <option value="">Not assigned yet</option>
                    {people.filter((pp) => pp.is_active).map((pp) => <option key={pp.id} value={pp.id}>{pp.name}</option>)}
                  </select>
                </label>
              )}
              {reviewDlg.error && <div style={{ color: "var(--danger-text)", fontSize: 12 }}>{reviewDlg.error}</div>}
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button className="btn-secondary" disabled={reviewDlg.busy} onClick={() => setReviewDlg(null)}>Cancel</button>
                <button className="btn-primary" disabled={reviewDlg.busy} onClick={() => void submitReviewSteps()}>{reviewDlg.busy ? "Adding…" : reviewDlg.mode === "review" ? "Add review" : "Add review + sign-off"}</button>
              </div>
            </div>
          </Modal>
        );
      })()}
      {moduleDlg && (
        <Modal title="Add module" onClose={() => (moduleDlg.busy ? undefined : setModuleDlg(null))} width={440}>
          <div style={{ display: "grid", gap: 12, fontSize: 12.5 }}>
            <div style={{ color: "var(--muted)" }}>
              Adds 6 linked tasks: <strong>Design / storyboard → Review → Sign-off</strong> in Design and <strong>Build → Review → Sign-off</strong> in Development. Reviews go to the Instructional Designer's / Content Developer's supervisor and sign-offs to the project owner. Leave a name empty to assign it later; change any step afterwards.
            </div>
            <label style={{ display: "grid", gap: 4 }}>
              <span style={{ fontWeight: 600 }}>Module name <span style={{ color: "var(--danger-text)" }}>*</span></span>
              <input autoFocus value={moduleDlg.name} onChange={(e) => setModuleDlg({ ...moduleDlg, name: e.target.value, error: "" })} placeholder="M1 Hygiene basics" style={{ fontSize: 12.5, padding: "6px 8px", border: "1px solid var(--border)", borderRadius: 6 }} />
            </label>
            <label style={{ display: "grid", gap: 4 }}>
              <span style={{ fontWeight: 600 }}>Instructional Designer <span style={{ fontWeight: 400, color: "var(--muted)" }}>· optional</span></span>
              <select value={moduleDlg.maker} onChange={(e) => setModuleDlg({ ...moduleDlg, maker: e.target.value, error: "" })} style={{ fontSize: 12.5, padding: "6px 8px", border: "1px solid var(--border)", borderRadius: 6 }}>
                <option value="">Not assigned yet</option>
                {people.filter((pp) => pp.is_active).map((pp) => <option key={pp.id} value={pp.id}>{pp.name}</option>)}
              </select>
            </label>
            <label style={{ display: "grid", gap: 4 }}>
              <span style={{ fontWeight: 600 }}>Content Developer <span style={{ fontWeight: 400, color: "var(--muted)" }}>· optional</span></span>
              <select value={moduleDlg.dev ?? ""} onChange={(e) => setModuleDlg({ ...moduleDlg, dev: e.target.value, error: "" })} style={{ fontSize: 12.5, padding: "6px 8px", border: "1px solid var(--border)", borderRadius: 6 }}>
                <option value="">Not assigned yet</option>
                {people.filter((pp) => pp.is_active).map((pp) => <option key={pp.id} value={pp.id}>{pp.name}</option>)}
              </select>
            </label>
            {moduleDlg.error && <div style={{ color: "var(--danger-text)", fontSize: 12 }}>{moduleDlg.error}</div>}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button className="btn-secondary" disabled={moduleDlg.busy} onClick={() => setModuleDlg(null)}>Cancel</button>
              <button className="btn-primary" disabled={moduleDlg.busy} onClick={() => void submitAddModule()}>{moduleDlg.busy ? "Adding…" : "Add module"}</button>
            </div>
          </div>
        </Modal>
      )}
      {startDatePrompt.element}
      {showAddSession && isSessionProject && me?.id && (
        <AddSessionModal
          projects={[{
            id: project.id,
            name: project.name,
            project_number: project.project_number,
            owner_id: project.owner_id,
            wbs_status: project.wbs_status,
          }]}
          people={people.map((p) => ({ id: p.id, name: p.name }))}
          meId={me.id}
          isFullAccess={isFullAccess}
          onClose={() => setShowAddSession(false)}
          onSaved={() => void loadAll(true)}
        />
      )}
      {showBulkUploadSessions && isSessionProject && canManageWbs && (
        <BulkUploadSessionsModal
          projectId={project.id}
          projectName={project.name}
          people={people.map((p) => ({ id: p.id, name: p.name }))}
          existingSessions={tasks.map((t) => ({
            name: t.name,
            start_date: t.start_date,
            assignee_id: t.assignee_id,
          }))}
          onClose={() => setShowBulkUploadSessions(false)}
          onImported={() => void loadAll(true)}
        />
      )}
      {wbsAddMenu && project && (() => {
        const close = () => setWbsAddMenu(null);
        const included = lifecyclePhases.filter((ph) => includedMilestones.some((m) => m.phase_key === ph.key) && (ph.key === "analysis" || scopeConfirmed));
        const hasPhaseTasks = (k: string) => orderedTasks.some((t) => phaseOfRoot(t) === k);
        const canModule = scopeConfirmed && included.some((ph) => ph.key === "design" || ph.key === "development");
        const templates = included.filter((ph) => PHASE_TEMPLATES[ph.key] && !hasPhaseTasks(ph.key));
        const item = (key: string, label: React.ReactNode, onClick: () => void, hint?: string) => (
          <button key={key} type="button" role="menuitem" className="wbs-menu-item" title={hint} onClick={() => { close(); clearWbsFilters(); onClick(); }}>{label}</button>
        );
        return createPortal(
          <>
            <div style={{ position: "fixed", inset: 0, zIndex: 1180 }} onClick={close} />
            <div className="card wbs-menu" role="menu" aria-label="Add" onKeyDown={(e) => { if (e.key === "Escape") close(); }}
              style={{ left: Math.max(8, Math.min(wbsAddMenu.x - 260, window.innerWidth - 268)), top: Math.min(wbsAddMenu.y, window.innerHeight - 360) }}>
              {templates.length > 0 && (
                <>
                  <div className="wbs-menu-label">Use template</div>
                  {templates.map((ph) => item(`tpl-${ph.key}`, <><Copy size={13} /> {PHASE_TEMPLATES[ph.key].label}</>, () => void applyScopingTemplate(ph.key), PHASE_TEMPLATES[ph.key].message))}
                </>
              )}
              {canModule && (
                <>
                  {templates.length > 0 && <div className="wbs-menu-sep" />}
                  {item("module", <><ListPlus size={13} /> Add module</>, () => setModuleDlg({ name: "", maker: "", dev: "", busy: false, error: "" }), "Adds Design / Storyboard, Review and Sign-Off in Design, and Build, Review and Sign-Off in Development, linked in order")}
                </>
              )}
              {(templates.length > 0 || canModule) && <div className="wbs-menu-sep" />}
              <div className="wbs-menu-label">Add task</div>
              {included.map((ph) => item(`t-${ph.key}`, <><span className="wbs-menu-dot" style={{ background: (PHASE_COLORS[ph.key] ?? PHASE_COLORS.analysis).fg }} />In {ph.label}</>, () => void addTopLevelTask(ph.key)))}
            </div>
          </>,
          document.body
        );
      })()}
      {wbsPhaseMenu && project && (() => {
        const close = () => setWbsPhaseMenu(null);
        const key = wbsPhaseMenu.key;
        const ph = lifecyclePhases.find((x) => x.key === key);
        const pm = milestones.find((x) => x.phase_key === key);
        if (!ph || !pm) return null;
        const on = pm.is_included;
        const hasTasks = orderedTasks.some((t) => phaseOfRoot(t) === key);
        const canAdd = on && canEditWbs && canAddTasks && !isSessionProject && (key === "analysis" || scopeConfirmed);
        // 2026-10-23 (Sandra: "what if we don't need Analysis & Scoping?"): while
        // the project is still a Draft, a phase can be removed together with
        // its tasks (they move to the Archive). After Start, empty phases only.
        const canToggle = canEditWbs && canManageWbs && (!hasTasks || !on || isDraftProject);
        const filtered = wbsFilterPhase === key;
        const item = (k: string, label: React.ReactNode, onClick: () => void, hint?: string) => (
          <button key={k} type="button" role="menuitem" className="wbs-menu-item" title={hint} onClick={() => { close(); onClick(); }}>{label}</button>
        );
        return createPortal(
          <>
            <div style={{ position: "fixed", inset: 0, zIndex: 1180 }} onClick={close} />
            <div className="card wbs-menu" role="menu" aria-label={`${ph.label} actions`} onKeyDown={(e) => { if (e.key === "Escape") close(); }}
              style={{ left: Math.max(8, Math.min(wbsPhaseMenu.x - 240, window.innerWidth - 248)), top: Math.min(wbsPhaseMenu.y, window.innerHeight - 300) }}>
              {on && item("filter", filtered ? "Show all phases" : `Show only ${ph.label}`, () => setWbsFilterPhase(filtered ? "" : key))}
              {canAdd && scopeConfirmed && (key === "design" || key === "development") && item("module", <><ListPlus size={13} /> Add module</>, () => { clearWbsFilters(); setModuleDlg({ name: "", maker: "", dev: "", busy: false, error: "" }); })}
              {canAdd && PHASE_TEMPLATES[key] && !hasTasks && item("tpl", <><Copy size={13} /> {PHASE_TEMPLATES[key].label}</>, () => { clearWbsFilters(); void applyScopingTemplate(key); }, PHASE_TEMPLATES[key].message)}
              {canAdd && item("add", <><Plus size={13} /> Add task in {ph.label}</>, () => { clearWbsFilters(); void addTopLevelTask(key); })}
              {on && hasTasks && pm.kind === "deliverables" && canEditWbs && item("link", <><Link2 size={13} /> Link tasks to {pm.name}</>, () => setMilestonePicker({ milestoneId: pm.id, x: wbsPhaseMenu.x - 240, y: wbsPhaseMenu.y }))}
              {canToggle && (
                <>
                  <div className="wbs-menu-sep" />
                  {item("toggle", on ? "Remove phase from project" : "Add phase to project", () => void togglePhaseIncluded(pm), isDraftProject ? undefined : "Recorded in the Audit Trail.")}
                </>
              )}
              {on && key !== "analysis" && !scopeConfirmed && <div className="wbs-menu-note">Tasks open once Analysis &amp; Scoping is 100% done and signed off.{canToggle ? " You can still remove this phase now." : ""}</div>}
              {!on && !canToggle && <div className="wbs-menu-note">Not included in this project. The project owner, their supervisor or Full Access can add it.</div>}
              {on && hasTasks && !isDraftProject && canEditWbs && canManageWbs && <div className="wbs-menu-note">To remove this phase, move, cancel or archive its tasks first.</div>}
            </div>
          </>,
          document.body
        );
      })()}
      {rowActionsMenu &&
        (() => {
          const task = orderedTasks.find((x) => x.id === rowActionsMenu.taskId);
          if (!task) return null;
          const siblings = phaseSiblingsFor(task);
          const at = siblings.findIndex((x) => x.id === task.id);
          const canMoveUp = at > 0;
          const canMoveDown = at >= 0 && at < siblings.length - 1;
          const isDraft = project?.wbs_status === "draft";
          const hasKids = hasChildren(task.id);
          const closeMenu = () => setRowActionsMenu(null);
          const menuItem = (label: string, icon: React.ReactNode, onClick: () => void, opts?: { danger?: boolean; disabled?: boolean }) => (
            <button
              type="button"
              disabled={opts?.disabled}
              onClick={() => { closeMenu(); onClick(); }}
              style={{
                display: "flex", alignItems: "center", gap: 8, width: "100%", padding: "7px 9px",
                border: "none", background: "transparent", textAlign: "left", fontSize: 12,
                color: opts?.danger ? "var(--danger-text)" : "var(--text)", cursor: opts?.disabled ? "default" : "pointer",
                opacity: opts?.disabled ? 0.4 : 1,
              }}
            >
              {icon}<span>{label}</span>
            </button>
          );
          return createPortal(
            <>
              <div style={{ position: "fixed", inset: 0, zIndex: 1180 }} onClick={closeMenu} />
              <div
                className="card"
                // UAT bug (2026-10-22): the menu grew (Add review steps, Move to <phase>) and its
                // last items fell below the screen on bottom rows. Measure it and open upward when
                // it doesn't fit; scroll inside if the window is very short.
                ref={(el) => {
                  if (!el) return;
                  const h = el.offsetHeight;
                  const below = window.innerHeight - rowActionsMenu.y - 8;
                  const top = h <= below ? rowActionsMenu.y : Math.max(8, Math.min(rowActionsMenu.y - h - 4, window.innerHeight - h - 8));
                  el.style.top = `${top}px`;
                  el.style.visibility = "visible";
                }}
                style={{
                  position: "fixed",
                  left: Math.min(rowActionsMenu.x - 220, window.innerWidth - 228),
                  top: rowActionsMenu.y,
                  visibility: "hidden",
                  maxHeight: "calc(100vh - 16px)",
                  overflowY: "auto",
                  zIndex: 1181,
                  width: 220,
                  padding: 5,
                  boxShadow: "0 8px 24px rgba(15,41,66,.18)",
                }}
              >
                {task.status !== "Cancelled" && (
                  <>
                {isLifecycle && !isSessionProject && canAddTasks && !hasKids && !isReviewStepTask(task) && !isLockedStatus(task.status) && (
                  taskReviewSteps(task.id).length > 0
                    ? menuItem("Review steps added", <CheckCircle2 size={13} />, () => undefined, { disabled: true })
                    : menuItem("Add review steps…", <CheckCircle2 size={13} />, () => openReviewDlg(task))
                )}
                {!isSessionProject && canAddTasks && task.depth === 0 && subtasksAllowed(task) && menuItem("Add sub-task", <Plus size={13} />, () => void addSubtask(task))}
                {!isSessionProject && canAddTasks && menuItem("Add task below", <CornerDownRight size={13} />, () => void addTaskBelow(task))}
                {!isSessionProject && canAddTasks && menuItem("Duplicate", <Copy size={13} />, () => void duplicateTask(task))}
                {menuItem(wbsNoteCounts.byTask[task.id] ? `Notes (${wbsNoteCounts.byTask[task.id]})` : "Add note", <MessageCircle size={13} />, () => setWbsNotes({ taskId: task.id }))}
                <div style={{ height: 1, background: "var(--border)", margin: "4px 2px" }} />
                {menuItem("Move up", <ArrowUp size={13} />, () => void moveTaskDirection(task, -1), { disabled: !canMoveUp || wbsFiltersActive })}
                {menuItem("Move down", <ArrowDown size={13} />, () => void moveTaskDirection(task, 1), { disabled: !canMoveDown || wbsFiltersActive })}
                {!hasKids && menuItem("Move to parent…", <CornerDownRight size={13} />, () => setMoveParentTaskId(task.id))}
                {task.depth === 1 && menuItem("Move to top level", <ArrowLeft size={13} />, () => void moveTaskToParent(task, null))}
                {isLifecycle && task.depth === 0 && lifecyclePhases
                  .filter((ph) => milestones.some((m) => m.phase_key === ph.key && m.is_included) && ph.key !== (taskPhaseById.get(task.id) ?? null))
                  .map((ph) => <div key={ph.key}>{menuItem(`Move to ${ph.label}`, <ChevronRight size={13} />, () => { closeMenu(); void moveTaskToPhase(task, ph.key); })}</div>)}
                <div style={{ height: 1, background: "var(--border)", margin: "4px 2px" }} />
                  </>
                )}
                {task.status !== "Cancelled" && menuItem(
                  hasKids ? `Delete task and ${tasks.filter((x) => x.parent_task_id === task.id).length} sub-task(s)` : "Delete task",
                  <Trash2 size={13} />,
                  () => void deleteTask(task),
                  { danger: true }
                )}
                {!hasKids && task.status !== "Cancelled" && menuItem("Cancel task", <XCircle size={13} />, () => setCancelTaskDialogOpen({ taskId: task.id, label: `"${task.name}"` }))}
                {task.status === "Cancelled" && menuItem("Uncancel task", <RefreshCw size={13} />, () => void uncancelTask(task.id))}
              </div>
            </>,
            document.body
          );
        })()}
      {moveParentTaskId &&
        (() => {
          const task = orderedTasks.find((x) => x.id === moveParentTaskId);
          if (!task) return null;
          const parents = orderedTasks.filter((x) => x.depth === 0 && x.id !== task.id && x.id !== task.parent_task_id && !isLockedStatus(x.status));
          return createPortal(
            <div
              style={{ position: "fixed", inset: 0, zIndex: 1200, background: "rgba(15,41,66,.28)", display: "flex", alignItems: "center", justifyContent: "center" }}
              onClick={() => setMoveParentTaskId(null)}
            >
              <div className="card" onClick={(e) => e.stopPropagation()} style={{ width: 360, maxWidth: "calc(100vw - 32px)", padding: 16 }}>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--navy)", marginBottom: 4 }}>Move task to parent</div>
                <div style={{ fontSize: 11.5, color: "var(--muted)", marginBottom: 10 }}>Choose the parent task for “{task.name}”.</div>
                <div style={{ display: "grid", gap: 5, maxHeight: 260, overflowY: "auto" }}>
                  {parents.length === 0 && <div style={{ fontSize: 11.5, color: "var(--muted)", padding: 8 }}>No other parent tasks available.</div>}
                  {parents.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className="btn-secondary"
                      onClick={() => void moveTaskToParent(task, p.id)}
                      style={{ textAlign: "left", justifyContent: "flex-start" }}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
                <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
                  <button type="button" className="btn-secondary" onClick={() => setMoveParentTaskId(null)}>Cancel</button>
                </div>
              </div>
            </div>,
            document.body
          );
        })()}
      {bulkMoveOpen &&
        createPortal(
          <div
            style={{ position: "fixed", inset: 0, zIndex: 1220, background: "rgba(15,41,66,.28)", display: "flex", alignItems: "center", justifyContent: "center" }}
            onClick={() => setBulkMoveOpen(false)}
          >
            <div className="card" onClick={(e) => e.stopPropagation()} style={{ width: 380, maxWidth: "calc(100vw - 32px)", padding: 16 }}>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--navy)", marginBottom: 4 }}>
                Move {selectedTaskIds.size} selected task{selectedTaskIds.size === 1 ? "" : "s"}
              </div>
              <div style={{ fontSize: 11.5, color: "var(--muted)", marginBottom: 12 }}>
                Choose a new parent. Tasks that already contain sub-tasks or are locked will be skipped.
              </div>
              <div style={{ display: "grid", gap: 6, maxHeight: 280, overflowY: "auto" }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void bulkMoveSelected(null)}
                  style={{ justifyContent: "flex-start", textAlign: "left" }}
                >
                  Move to top level
                </button>
                {orderedTasks
                  .filter((p) => p.depth === 0 && !selectedTaskIds.has(p.id) && !isLockedStatus(p.status))
                  .map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className="btn-secondary"
                      onClick={() => void bulkMoveSelected(p.id)}
                      style={{ justifyContent: "flex-start", textAlign: "left" }}
                    >
                      Move under {p.name}
                    </button>
                  ))}
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
                <button type="button" className="btn-secondary" onClick={() => setBulkMoveOpen(false)}>Cancel</button>
              </div>
            </div>
          </div>,
          document.body
        )}
      {bulkCancelOpen &&
        createPortal(
          <div
            style={{ position: "fixed", inset: 0, zIndex: 1220, background: "rgba(15,41,66,.28)", display: "flex", alignItems: "center", justifyContent: "center" }}
            onClick={() => setBulkCancelOpen(false)}
          >
            <div className="card" onClick={(e) => e.stopPropagation()} style={{ width: 390, maxWidth: "calc(100vw - 32px)", padding: 16 }}>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--navy)", marginBottom: 4 }}>
                Cancel selected tasks
              </div>
              <div style={{ fontSize: 11.5, color: "var(--muted)", lineHeight: 1.45, marginBottom: 12 }}>
                Cancelling keeps the task and its logged hours, but removes it from active scheduling. Parent and locked tasks will be skipped.
              </div>
              <div style={{ fontSize: 11.5, fontWeight: 650, color: "#304963", marginBottom: 5 }}>Reason</div>
              {cancellationReasonOptions.length > 0 ? (
                <div className="wbs-field-box" style={{ width: "100%" }}>
                  <InlineSelect
                    value={bulkCancelReason}
                    editable
                    alwaysSelect
                    searchable
                    allowEmpty
                    emptyLabel="Select a reason"
                    options={cancellationReasonOptions}
                    onCommit={setBulkCancelReason}
                  />
                </div>
              ) : (
                <input
                  value={bulkCancelReason}
                  onChange={(e) => setBulkCancelReason(e.target.value)}
                  placeholder="Enter cancellation reason"
                  style={{ width: "100%", padding: "8px 9px", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12.5 }}
                />
              )}
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
                <button type="button" className="btn-secondary" onClick={() => setBulkCancelOpen(false)}>Keep tasks</button>
                <button type="button" className="btn-primary" disabled={!bulkCancelReason.trim()} onClick={() => void bulkCancelSelected()}>
                  Cancel tasks
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
      {lastDeletedTask &&
        createPortal(
          <div
            style={{
              position: "fixed", right: 22, bottom: 22, zIndex: 1250, display: "flex", alignItems: "center", gap: 12,
              background: "#17324f", color: "#fff", borderRadius: 9, padding: "10px 12px 10px 14px", boxShadow: "0 8px 24px rgba(15,41,66,.24)",
              fontSize: 12,
            }}
          >
            <span>“{lastDeletedTask.name}” moved to Archive.</span>
            <button
              type="button"
              onClick={async () => {
                const target = lastDeletedTask;
                setLastDeletedTask(null);
                const { error } = await restoreItem("task", target.id);
                if (error) {
                  await alert(friendlyError("restore the task from Archive", error));
                  return;
                }
                await loadAll(true);
              }}
              style={{ border: "none", background: "transparent", color: "#fff", fontWeight: 700, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 5 }}
            >
              <Undo2 size={13} /> Undo
            </button>
          </div>,
          document.body
        )}
      {wbsHeaderMenu &&
        createPortal(
          <>
            <div style={{ position: "fixed", inset: 0, zIndex: 190 }} onClick={() => setWbsHeaderMenu(null)} onContextMenu={(e) => { e.preventDefault(); setWbsHeaderMenu(null); }} />
            <div
              className="card"
              style={{
                position: "fixed",
                left: Math.min(wbsHeaderMenu.x, window.innerWidth - 220),
                top: Math.min(wbsHeaderMenu.y, window.innerHeight - 100),
                zIndex: 191,
                width: 210,
                padding: 5,
                boxShadow: "0 6px 18px rgba(15,41,66,0.18)",
              }}
            >
              <button
                type="button"
                className="row-menu-item"
                onClick={() => {
                  setWbsFreezePoint(wbsFreezeColKey === wbsHeaderMenu.colKey ? null : wbsHeaderMenu.colKey);
                  setWbsHeaderMenu(null);
                }}
                style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", padding: "7px 9px", border: "none", background: "transparent", cursor: "pointer", fontSize: 12.5, textAlign: "left" }}
              >
                <Pin size={13} />
                {wbsFreezeColKey === wbsHeaderMenu.colKey ? "Unfreeze columns" : "Freeze up to this column"}
              </button>
              {wbsFreezeColKey && wbsFreezeColKey !== wbsHeaderMenu.colKey && (
                <button
                  type="button"
                  className="row-menu-item"
                  onClick={() => { setWbsFreezePoint(null); setWbsHeaderMenu(null); }}
                  style={{ display: "flex", width: "100%", padding: "7px 9px", border: "none", background: "transparent", cursor: "pointer", fontSize: 12.5, textAlign: "left", color: "var(--text-secondary)" }}
                >
                  Unfreeze all columns
                </button>
              )}
            </div>
          </>,
          document.body
        )}
      {leaveTarget && (
        <Modal title="This project hasn't been saved" onClose={() => (leaveBusy ? undefined : setLeaveTarget(null))} width={440}>
          <p style={{ fontSize: 12.5, color: "var(--text-secondary)", margin: "0 0 14px", lineHeight: 1.5 }}>
            <strong>{project?.name || "Untitled"}</strong> is a new project that hasn't been saved yet. Save it to keep it, or discard it so it doesn't
            stay behind as an empty project.
          </p>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn-secondary" disabled={leaveBusy} onClick={() => setLeaveTarget(null)}>
              Keep editing
            </button>
            <button
              type="button"
              disabled={leaveBusy}
              onClick={discardAndLeave}
              style={{ padding: "6px 12px", fontSize: 12, fontWeight: 600, border: "1px solid var(--danger-text)", color: "var(--danger-text)", background: "var(--surface)", borderRadius: "var(--radius-btn)", cursor: "pointer" }}
            >
              Discard project
            </button>
            <button type="button" className="btn-primary" disabled={leaveBusy} onClick={keepAndLeave}>
              {leaveBusy ? "Working…" : "Save and leave"}
            </button>
          </div>
        </Modal>
      )}
      <CancelTaskDialog
        open={Boolean(cancelTaskDialogOpen)}
        taskLabel={cancelTaskDialogOpen?.label ?? ""}
        reasons={cancellationReasonOptions}
        onClose={() => setCancelTaskDialogOpen(null)}
        onConfirm={(reason) => cancelTaskDialogOpen && cancelTask(cancelTaskDialogOpen.taskId, reason)}
      />
      {rejectDialogOpen && (
        <div
          onClick={() => setRejectDialogOpen(false)}
          style={{ position: "fixed", inset: 0, background: "rgba(15,41,66,0.35)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 200 }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ background: "var(--surface)", borderRadius: "var(--radius-md)", boxShadow: "0 12px 32px rgba(15,41,66,0.24)", padding: 20, width: 380, maxWidth: "calc(100vw - 32px)" }}
          >
            <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--navy)", marginBottom: 4 }}>Reject Start Project Request</div>
            <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginBottom: 14 }}>
              The requester will see this on the WBS page so they know what to fix before resubmitting.
            </div>
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 11.5, fontWeight: 600, color: "var(--muted)", marginBottom: 4 }}>Reason</div>
              <select
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                style={{ width: "100%", padding: "7px 8px", fontSize: 12.5, borderRadius: "var(--radius-sm)", border: "1px solid var(--border)", background: "var(--surface)" }}
              >
                <option value="">Select a reason...</option>
                {declineReasonOptions.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div style={{ marginBottom: 16 }}>
              <div style={{ fontSize: 11.5, fontWeight: 600, color: "var(--muted)", marginBottom: 4 }}>
                Notes {rejectReason === "Other" ? "(required)" : "(optional)"}
              </div>
              <textarea
                value={rejectNotes}
                onChange={(e) => setRejectNotes(e.target.value)}
                rows={3}
                placeholder={rejectReason === "Other" ? "What's missing or needs to change?" : "Any extra detail for the requester..."}
                style={{ width: "100%", padding: "7px 8px", fontSize: 12.5, borderRadius: "var(--radius-sm)", border: "1px solid var(--border)", resize: "vertical", fontFamily: "inherit" }}
              />
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                onClick={() => setRejectDialogOpen(false)}
                style={{ fontSize: 12, fontWeight: 500, color: "var(--text-secondary)", background: "var(--bg)", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", padding: "6px 12px", cursor: "pointer" }}
              >
                Cancel
              </button>
              <button
                onClick={submitRejectBaselineRequest}
                disabled={workflowBusy || !rejectReason || (rejectReason === "Other" && !rejectNotes.trim())}
                style={{ fontSize: 12, fontWeight: 600, color: "#fff", background: "var(--danger-text)", border: "none", borderRadius: "var(--radius-sm)", padding: "6px 12px", cursor: "pointer", opacity: workflowBusy || !rejectReason || (rejectReason === "Other" && !rejectNotes.trim()) ? 0.6 : 1 }}
              >
                Reject
              </button>
            </div>
          </div>
        </div>
      )}
      <Link to="/projects" className="back-link" style={{ display: "inline-flex", alignItems: "center", gap: 6, marginBottom: 8, fontSize: 12.5 }}>
        <ArrowLeft size={13} /> Back to Projects
      </Link>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16, marginBottom: 2 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 9, flexWrap: "wrap" }}>
            <h1>{project.project_number ? `P-${String(project.project_number).padStart(4, "0")} · ` : ""}{project.name || "Untitled project"}</h1>
            <span style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              padding: "3px 9px",
              borderRadius: 999,
              fontSize: 10.5,
              fontWeight: 700,
              background: wbsMeta.bg,
              color: wbsMeta.color,
              border: `1px solid ${wbsMeta.border}`,
            }}>
              <span style={{ width: 6, height: 6, borderRadius: "50%", background: wbsMeta.color }} />
              {stageLabel}
            </span>
          </div>
          <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 4 }}>
            {isSessionProject
              ? "Ongoing Training Delivery project: plot sessions as they are scheduled."
              : project.is_operational
              ? "Ongoing container: add tasks as requests come in. Task due dates, Overdue and extension requests work as usual."
              : "Define the project, add tasks, and review the forecast. Lock the baseline when the plan is ready."}
          </div>
        </div>
        {isSessionProject && project.wbs_status !== "closed" && canManageWbs && (
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setShowBulkUploadSessions(true)}
            title="Temporarily bulk upload Training Delivery sessions from CSV"
            style={{ display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0 }}
          >
            <ListPlus size={14} /> Bulk Upload Sessions
          </button>
        )}
      </div>
      {/* phase157 (2026-10-06): Draft = Planning -- the plan is visible only
          to the Owner, the Owner's reporting line and Full Access until Start
          Project, so a contributor opening a Draft WBS sees no tasks. */}
      {(project.wbs_status ?? "draft") === "draft" && !canManageWbs && tasks.length === 0 && (
        <div style={{ margin: "8px 0", padding: "10px 14px", borderRadius: "var(--radius-sm)", background: "var(--surface-2, #f4f6fa)", border: "1px dashed var(--border)", fontSize: 12, color: "var(--text-secondary)" }}>
          <strong style={{ color: "var(--navy)" }}>Draft — not yet started.</strong> The task plan is visible only to the Project Owner and their reporting line until the
          project is started. Any tasks planned for you will appear in My Tasks once it starts.
        </div>
      )}
      <div style={{ display: "flex", gap: 22, borderBottom: "1px solid var(--border)", marginTop: 6, marginBottom: 8 }}>
        <Link
          to={`/projects/${projectId}`}
          style={{ padding: "9px 2px", color: "var(--text-secondary)", fontSize: 12.5, fontWeight: 600, textDecoration: "none" }}
        >
          Overview
        </Link>
        <button type="button" className={`wbs-view-tab${wbsView === "wbs" ? " on" : ""}`} onClick={() => setWbsView("wbs")}>
          WBS
        </button>
        <button type="button" className={`wbs-view-tab${wbsView === "timeline" ? " on" : ""}`} onClick={() => setWbsView("timeline")}>
          Timeline
        </button>
        <button
          type="button"
          onClick={() => setWbsNotes({ taskId: null })}
          title={wbsNoteCounts.project ? `${wbsNoteCounts.project} note${wbsNoteCounts.project === 1 ? "" : "s"} on this project` : "Add a note to this project"}
          style={{ marginLeft: "auto", alignSelf: "center", display: "inline-flex", alignItems: "center", gap: 6, border: "1px solid var(--border)", background: "var(--surface)", borderRadius: 999, padding: "5px 12px", fontSize: 12, fontWeight: 600, color: "var(--navy)", cursor: "pointer", width: "auto" }}
        >
          <MessageCircle size={13} /> Notes{wbsNoteCounts.project ? ` (${wbsNoteCounts.project})` : ""}
        </button>
      </div>
      {wbsNotes && (() => {
        const nt = wbsNotes.taskId ? tasks.find((x) => x.id === wbsNotes.taskId) : null;
        return (
          <NotesSidebar
            projectId={project.id}
            projectName={project.name || "Untitled project"}
            taskId={nt?.id ?? null}
            taskLabel={nt ? nt.name || "Untitled task" : undefined}
            people={people.map((p) => ({ id: p.id, name: p.name }))}
            currentPersonId={me?.id ?? null}
            onClose={() => setWbsNotes(null)}
            onCountChange={() => {}}
          />
        );
      })()}
      {/* phase118: Paused details / Schedule Review Required banner. */}
      <PauseReviewBanner
        project={project}
        canResolve={isFullAccess || project.owner_id === me?.id}
        onResolved={() => loadAll(true)}
      />

      {/* Phase 3 (2026-07-28): status banner for the Draft/Baseline/
          Revision/Final-Scope workflow -- see [[project_capaciq_wbs_planning]].
          Colors/labels mirror WBS_STATUS_META below. */}
      <div
        className="card"
        style={{
          padding: "4px 2px",
          marginBottom: 8,
          display: "flex",
          alignItems: "center",
          gap: 10,
          flexWrap: "wrap",
          background: "transparent",
          borderColor: "transparent",
          boxShadow: "none",
        }}
      >
        <span style={{ fontSize: 11, color: "var(--muted)" }}>
          {project.is_unsaved
            ? "Planning mode — complete Project Information and save to unlock WBS planning."
            : wbsMeta.hint}
        </span>
        {activeBaseline && (
          <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
            Baseline V{activeBaseline.version_number} (locked {formatDate(activeBaseline.captured_at.slice(0, 10))})
          </span>
        )}
        {project.wbs_status === "draft" && !pendingBaselineRequest && declinedBaselineRequest && (
          <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
            Declined by {people.find((p) => p.id === declinedBaselineRequest.decided_by)?.name ?? "someone"} on{" "}
            {declinedBaselineRequest.decided_at ? formatDate(declinedBaselineRequest.decided_at.slice(0, 10)) : "—"}
            {declinedBaselineRequest.decision_reason ? ` -- "${declinedBaselineRequest.decision_reason}"` : ""}
          </span>
        )}
        {/* 2026-09-07 (Sandra: "capture sign off date -- that's when the
            project was tagged as closed"): closeoutClosedAt is
            project_closeouts.closed_at, stamped by decide_wbs_closure at
            the moment of approval -- this is the official Sign Off date,
            distinct from project.actual_close_date (when the work itself
            actually wrapped, shown down in Project Details -- can be
            earlier, e.g. work finished yesterday but only got signed off
            today). */}
        {project.wbs_status === "closed" && closeoutClosedAt && (
          <span style={{ fontSize: 11.5, color: "var(--muted)" }}>Signed Off Date: {formatDate(closeoutClosedAt.slice(0, 10))}</span>
        )}
        {project.reopened_at && (
          <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
            Reopened by {people.find((p) => p.id === project.reopened_by)?.name ?? "someone"} on {formatDate(project.reopened_at.slice(0, 10))}
          </span>
        )}
        <div style={{ marginLeft: "auto", display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
          {(() => {
            const isDraft = project.wbs_status === "draft";
            const isActivePlan = project.wbs_status === "baseline_locked" || project.wbs_status === "changed_after_baseline";
            const canRequestStart = canManageWbs && isDraft && !pendingBaselineRequest && !project.is_unsaved;
            const canRequestClosure = canManageWbs && isActivePlan && !pendingClosure;
            const canReopenProject = isFullAccess && project.wbs_status === "closed";
            // phase240: owner, or the owner's supervisor (owner on leave), on a
            // started normal project. The database enforces the same rule.
            const ownerReportsTo = people.find((p) => p.id === project.owner_id)?.reports_to ?? null;
            const pendingRebaseline = rebaselineReq?.status === "pending" ? rebaselineReq : null;
            const canRequestRebaseline =
              REBASELINE_ENABLED && isActivePlan && !project.is_operational && !!me &&
              (me.id === project.owner_id || (!!ownerReportsTo && ownerReportsTo === me.id)) &&
              !pendingRebaseline && !pendingClosure;
            // phase242: owner, anyone above the owner, or Full Access; not on
            // closed projects or while another project request is pending.
            const isAboveOwner = (() => {
              let cur = people.find((p) => p.id === project.owner_id)?.reports_to ?? null;
              for (let i = 0; cur && i < 20; i++) {
                if (cur === me?.id) return true;
                cur = people.find((p) => p.id === cur)?.reports_to ?? null;
              }
              return false;
            })();
            const canTransferOwnership =
              OWNER_TRANSFER_ENABLED && !!me && project.wbs_status !== "closed" && !project.is_unsaved &&
              (me.id === project.owner_id || isFullAccess || isAboveOwner) &&
              !ownerTransfer && !pendingRebaseline && !pendingClosure && !pendingBaselineRequest;
            const declinedRebaseline =
              rebaselineReq?.status === "rejected" &&
              (!activeBaseline || (rebaselineReq.decided_at ?? "") > activeBaseline.captured_at)
                ? rebaselineReq
                : null;
            const saveLabel = isDraft ? (project.is_unsaved ? "Save & Continue" : "Save Draft") : "Save Changes";

            return (
              <>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
                  {/* 2026-10-22 (Sandra): a new, unsaved draft saves from the blue
                      "Save draft & continue" button in Project Information only. */}
                  {canEditWbs && project.wbs_status !== "closed" && !project.is_unsaved && (
                    <button
                      className="btn-secondary"
                      disabled={saving}
                      onClick={saveDraft}
                    >
                      {saving ? "Saving…" : saveLabel}
                    </button>
                  )}

                  {canRequestStart && (
                    <button
                      className="btn-primary"
                      disabled={workflowBusy || saving || hasUnsavedChanges}
                      title={hasUnsavedChanges ? "Save your latest changes before requesting project start." : "Request approval to lock the baseline and start the project."}
                      onClick={handleRequestBaseline}
                    >
                      Request Start Project
                    </button>
                  )}

                  {isDraft && !!pendingBaselineRequest && (
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        minHeight: 32,
                        padding: "0 10px",
                        borderRadius: 999,
                        background: "var(--warning-bg, #fff7ed)",
                        color: "var(--warning-text, #b45309)",
                        fontSize: 11.5,
                        fontWeight: 700,
                        border: "1px solid var(--warning-border, #fed7aa)",
                      }}
                    >
                      Start Project Requested · Awaiting Approval
                    </span>
                  )}

                  {(canRequestClosure || canRequestRebaseline || canTransferOwnership) && (
                    <div style={{ position: "relative" }}>
                      <button
                        className="btn-primary"
                        disabled={workflowBusy || saving || hasUnsavedChanges}
                        title={hasUnsavedChanges ? "Save your latest changes before sending a request." : "Send a request for approval: re-baseline the plan or close the project."}
                        onClick={() => setRequestMenuOpen((o) => !o)}
                        style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                      >
                        Request <ChevronDown size={14} />
                      </button>
                      {requestMenuOpen && (
                        <>
                          <div onClick={() => setRequestMenuOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 40 }} />
                          <div
                            role="menu"
                            style={{ position: "absolute", right: 0, top: "calc(100% + 6px)", zIndex: 41, width: 280, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, boxShadow: "0 8px 24px rgba(15,41,66,0.12)", padding: 6 }}
                          >
                            {([
                              canRequestRebaseline && {
                                key: "rebaseline",
                                label: "Re-baseline",
                                hint: `Re-plan the remaining work as Baseline V${(activeBaseline?.version_number ?? 1) + 1}`,
                                run: () => setRebaselineOpen(true),
                              },
                              canTransferOwnership && {
                                key: "transfer",
                                label: "Transfer Ownership",
                                hint: "Hand the project to a new owner from a date you choose",
                                run: () => setOwnerTransferOpen(true),
                              },
                              canRequestClosure && {
                                key: "close",
                                label: "Close Project",
                                hint: "Prepare and submit a Project Closure request",
                                run: () => {
                                  setClosureFormOpen(true);
                                  window.setTimeout(() => document.getElementById("project-closure-section")?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
                                },
                              },
                            ].filter(Boolean) as { key: string; label: string; hint: string; run: () => void }[]).map((it) => (
                              <button
                                key={it.key}
                                role="menuitem"
                                onClick={() => {
                                  setRequestMenuOpen(false);
                                  it.run();
                                }}
                                style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: "none", borderRadius: 6, padding: "8px 10px", cursor: "pointer" }}
                                onMouseEnter={(e) => (e.currentTarget.style.background = "var(--hover-bg)")}
                                onMouseLeave={(e) => (e.currentTarget.style.background = "none")}
                              >
                                <span style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "var(--navy)" }}>{it.label}</span>
                                <span style={{ display: "block", fontSize: 11, color: "var(--muted)", marginTop: 2 }}>{it.hint}</span>
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {isActivePlan && !!pendingClosure && (
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        minHeight: 32,
                        padding: "0 10px",
                        borderRadius: 999,
                        background: "var(--warning-bg, #fff7ed)",
                        color: "var(--warning-text, #b45309)",
                        fontSize: 11.5,
                        fontWeight: 700,
                        border: "1px solid var(--warning-border, #fed7aa)",
                      }}
                    >
                      Closure Requested · Awaiting Approval
                    </span>
                  )}

                  {canReopenProject && (
                    <button className="btn-secondary" disabled={workflowBusy} onClick={handleReopenProject}>
                      Reopen Project
                    </button>
                  )}

                  {ownerTransfer && (
                    <span
                      title={ownerTransfer.handover_note}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 8,
                        minHeight: 32,
                        padding: "0 10px",
                        borderRadius: 6,
                        background: "var(--warning-bg, #fff7ed)",
                        color: "var(--warning-text, #b45309)",
                        fontSize: 11.5,
                        fontWeight: 700,
                        border: "1px solid var(--warning-border, #fed7aa)",
                      }}
                    >
                      Owner → {people.find((p) => p.id === ownerTransfer.to_owner)?.name ?? "new owner"} on {formatDate(ownerTransfer.handover_date)} ·{" "}
                      {ownerTransfer.status === "pending_approval"
                        ? `Awaiting ${people.find((p) => p.id === ownerTransfer.routed_to)?.name ?? "approval"}`
                        : ownerTransfer.status === "pending_acceptance"
                          ? "Awaiting acceptance"
                          : "Accepted"}
                      {(me?.id === ownerTransfer.requested_by || me?.id === ownerTransfer.from_owner || isFullAccess) && (
                        <button
                          onClick={async () => {
                            const ok = await confirm({ title: "Withdraw this transfer?", message: "The project keeps its current owner.", confirmLabel: "Withdraw" });
                            if (!ok) return;
                            const { error } = await supabase.rpc("withdraw_owner_transfer", { p_transfer_id: ownerTransfer.id });
                            if (error) await alert({ title: "Couldn't withdraw it", message: ownerTransferErrorText(error) });
                            loadAll(true);
                          }}
                          style={{ background: "none", border: "none", padding: 0, color: "var(--accent)", fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}
                        >
                          Withdraw
                        </button>
                      )}
                    </span>
                  )}

                  {pendingRebaseline && (
                    <span
                      title={`Sent ${formatDate(pendingRebaseline.requested_at.slice(0, 10))} · ${rebaselineReasonLabel(pendingRebaseline.reason_category)}: ${pendingRebaseline.justification}`}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 8,
                        minHeight: 32,
                        padding: "0 10px",
                        borderRadius: 6,
                        background: "var(--warning-bg, #fff7ed)",
                        color: "var(--warning-text, #b45309)",
                        fontSize: 11.5,
                        fontWeight: 700,
                        border: "1px solid var(--warning-border, #fed7aa)",
                      }}
                    >
                      Re-baseline V{pendingRebaseline.to_version} requested · Awaiting {people.find((p) => p.id === pendingRebaseline.routed_to)?.name ?? "approval"}
                      {me?.id === pendingRebaseline.requested_by && (
                        <button
                          onClick={async () => {
                            const ok = await confirm({
                              title: "Withdraw the re-baseline request?",
                              message: "The plan stays on the current baseline. You can send a new request later.",
                              confirmLabel: "Withdraw request",
                            });
                            if (!ok) return;
                            const { error } = await supabase.rpc("withdraw_rebaseline_request", { p_request_id: pendingRebaseline.id });
                            if (error) await alert({ title: "Couldn't withdraw the request", message: rebaselineErrorText(error) });
                            loadAll(true);
                          }}
                          style={{ background: "none", border: "none", padding: 0, color: "var(--accent)", fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}
                        >
                          Withdraw
                        </button>
                      )}
                    </span>
                  )}
                </div>

                {declinedRebaseline && (
                  <span style={{ fontSize: 10.5, color: "var(--danger-text)" }}>
                    Re-baseline V{declinedRebaseline.to_version} declined by {people.find((p) => p.id === declinedRebaseline.decided_by)?.name ?? "the approver"}
                    {declinedRebaseline.decision_notes ? `: ${declinedRebaseline.decision_notes}` : "."}
                  </span>
                )}

                {project.is_unsaved ? null : hasUnsavedChanges && project.wbs_status !== "closed" ? (
                  <span style={{ fontSize: 10.5, color: "var(--warning-text, #b45309)" }}>
                    Save your latest changes before sending a workflow request.
                  </span>
                ) : project.scoping_effort_mode ? (
                  <span style={{ fontSize: 10.5, color: "var(--muted)" }}>
                    All changes saved.
                  </span>
                ) : project.wbs_status === "draft" ? (
                  <span style={{ fontSize: 10.5, color: "var(--muted)" }}>
                    Draft not saved yet.
                  </span>
                ) : null}
              </>
            );
          })()}
        </div>
      </div>

      {pendingBaselineRequest && (
        <div
          className="card"
          style={{ padding: "8px 14px", marginBottom: 10, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", background: "var(--warning-bg, #fff7ed)" }}
        >
          <span style={{ fontSize: 12, fontWeight: 700, color: "var(--warning-text, #b45309)" }}>Start Project requested</span>
          <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
            Awaiting approval from someone flagged to approve baselines (User Management).
          </span>
          {canDecideBaselineRequest && (
            <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
              <button className="btn-secondary" disabled={workflowBusy} onClick={() => handleDecideBaselineRequest(false)}>
                Reject
              </button>
              <button className="btn-primary" disabled={workflowBusy} onClick={() => handleDecideBaselineRequest(true)}>
                Start Project
              </button>
            </div>
          )}
        </div>
      )}

      {pendingClosure && (
        <div
          className="card"
          style={{ padding: "8px 14px", marginBottom: 10, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", background: "var(--warning-bg, #fff7ed)" }}
        >
          <span style={{ fontSize: 12, fontWeight: 700, color: "var(--warning-text, #b45309)" }}>Closure requested</span>
          <span style={{ fontSize: 11.5, color: "var(--muted)" }}>Awaiting approval to lock in Final Scope.</span>
          {canDecideClosure && (
            <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
              <button className="btn-secondary" disabled={workflowBusy} onClick={() => handleDecideClosure(false)}>
                Reject
              </button>
              <button className="btn-primary" disabled={workflowBusy} onClick={() => handleDecideClosure(true)}>
                Approve Close Project
              </button>
            </div>
          )}
        </div>
      )}

      {/* Sandra, 2026-07-29: previously this whole section (fields, effort
          summary, task table, Gantt, Utilization) only rendered when NOT
          locked -- a locked/closed project showed nothing but a one-line
          message instead of its actual plan. Now the message is a slim
          banner and the full content always renders underneath, with
          canEditWbs gating individual field/control editability instead
          of gating visibility of the whole page. */}
      {/* Sandra, 2026-07-29: removed the separate locked/closed message
          card that used to sit here -- redundant with the top status
          banner's own colored bg + hint text right above it. */}
      {/* Design spec item 6 follow-up (Sandra, 2026-07-29): Revision
          Summary + Revision History now live in a genuine right rail
          alongside the main content (not a full-width toggle panel like
          before), matching her reference mockup. Main content is the
          flex:1 left column; the rail is a fixed-width sibling. */}
          {wbsView === "wbs" && !project.is_unsaved && (() => {
            const fc = summaries.manual;
            const startTxt = project.start_date ? formatDate(project.start_date.slice(0, 10)) : "—";
            const endTxt = fc.end ? formatDate(fc.end) : project.end_date ? formatDate(project.end_date.slice(0, 10)) : "—";
            const taskCount = orderedTasks.filter((t) => t.depth === 0).length;
            const initials = (owner?.name ?? "?").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
            const needCount = isDraftProject ? detailsMissing.length : 0;
            return (
              <div className="card wbs-summary">
                <div className="wbs-summary-item">
                  <span className="wbs-summary-label">Owner</span>
                  <span className="wbs-summary-value">
                    <span className="wbs-avatar" style={{ background: owner ? colorForPerson(owner) : "#94a3b8" }}>{initials}</span>
                    {owner?.name ?? "No owner yet"}
                  </span>
                </div>
                <div className="wbs-summary-item">
                  <span className="wbs-summary-label">Schedule</span>
                  <span className="wbs-summary-value" title="Project start to forecasted end">
                    <Calendar size={14} color="var(--muted)" /> {startTxt} – {endTxt}
                  </span>
                </div>
                <div className="wbs-summary-item">
                  <span className="wbs-summary-label">Estimated Effort</span>
                  <span className="wbs-summary-value">
                    <Clock size={14} color="var(--muted)" /> <strong>{totalEffortHours} hours</strong> <span style={{ color: "var(--muted)" }}>({taskCount} task{taskCount === 1 ? "" : "s"})</span>
                  </span>
                </div>
                <div className="wbs-summary-item">
                  <span className="wbs-summary-label">Baseline</span>
                  <span className="wbs-summary-value">
                    {activeBaseline ? `V${activeBaseline.version_number} · ${formatDate(activeBaseline.captured_at.slice(0, 10))}` : <span style={{ color: "var(--muted)" }}>{isDraftProject ? "Set at Start Project" : "—"}</span>}
                  </span>
                </div>
                <div className="wbs-summary-actions">
                  {needCount > 0 && (
                    <button type="button" className="wbs-summary-need" onClick={() => setWbsDetailsOpen(true)} title={`Still needed before Start Project: ${detailsMissing.join(", ")}`}>
                      {needCount} detail{needCount === 1 ? "" : "s"} needed before Start Project
                    </button>
                  )}
                  <button type="button" className="wbs-summary-more" aria-expanded={wbsDetailsOpen} onClick={() => setWbsDetailsOpen((v) => !v)}>
                    {wbsDetailsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {wbsDetailsOpen ? "Hide details" : "Show more details"}
                  </button>
                </div>
              </div>
            );
          })()}
          <section className="card" style={{ padding: 16, marginBottom: 14, display: wbsView === "timeline" || (!project.is_unsaved && !wbsDetailsOpen) ? "none" : undefined }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
              <span style={{ width: 28, height: 28, borderRadius: "50%", background: "#1976ed", color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 12.5, fontWeight: 800, flexShrink: 0 }}>1</span>
              <div style={{ fontSize: 14, fontWeight: 750, color: "#17324f" }}>Project Information</div>
              <div style={{ fontSize: 10.5, color: "var(--muted)" }}>
                {project.is_unsaved ? "Step 1 of 2: fill in the 3 basics below and save your draft." : "Basic project details."}
              </div>
              <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8, fontSize: 11, fontWeight: 700 }}>
                {project.is_unsaved ? (
                  <span style={{ padding: "3px 10px", borderRadius: 999, background: basicsMissing.length ? "#eef4ff" : "#ecfdf3", color: basicsMissing.length ? "#1d4ed8" : "#15803d" }}>
                    {3 - basicsMissing.length} of 3 basics done
                  </span>
                ) : project.wbs_status === "draft" ? (
                  <span
                    title={detailsMissing.length ? `Still needed before Start Project: ${detailsMissing.join(", ")}` : "All project details are complete"}
                    style={{ padding: "3px 10px", borderRadius: 999, background: detailsMissing.length ? "#fff7ed" : "#ecfdf3", color: detailsMissing.length ? "#b45309" : "#15803d", cursor: "help" }}
                  >
                    Before Start Project: {PROJECT_DETAIL_FIELDS.length - detailsMissing.length} of {PROJECT_DETAIL_FIELDS.length} details done
                  </span>
                ) : null}
              </div>
            </div>
            {project.is_unsaved && (
              <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "-4px 0 12px 38px", fontSize: 11.5, color: "#304963" }}>
                <span>
                  Start with <strong>Project Name</strong>, <strong>Owner</strong> and <strong>Start Date</strong> to save your draft. Next, you'll complete the remaining project details, which are all required before Start Project.
                </span>
              </div>
            )}

            <div className="wbs-project-setup-layout" style={{ display: "grid", gridTemplateColumns: showProjectDetails ? "minmax(0, 2fr) minmax(300px, 1fr)" : "minmax(0, 1fr)", gap: 18, alignItems: "stretch" }}>
              <div className="wbs-project-info-grid" style={{ display: "grid", gridTemplateColumns: showProjectDetails ? "repeat(5, minmax(0, 1fr))" : "repeat(4, minmax(0, 220px))", gap: "12px 16px", alignContent: "start" }}>
              <label style={{ display: "grid", gap: 5 }}>
                <span style={{ fontSize: 10.5, fontWeight: 700, color: "#304963" }}>Project ID</span>
                <div className="wbs-field-box" style={{ ...infoFieldBoxStyle(true, undefined, true), width: "100%" }}>
                  <span style={{ fontSize: 12.5 }}>P-{String(project.project_number).padStart(4, "0")}</span>
                </div>
              </label>

              <label style={{ display: "grid", gap: 5 }}>
                <span style={{ fontSize: 10.5, fontWeight: 700, color: "#304963" }}>Project Name <span style={{ color: "#d92d20" }}>*</span></span>
                <div className="wbs-field-box" style={{ ...infoFieldBoxStyle(!!project.name, undefined, !canEditWbs), width: "100%" }}>
                  <InlineText value={project.name} editable={canEditWbs} onCommit={(v) => saveProjectField({ name: v })} />
                </div>
              </label>

              <label style={{ display: "grid", gap: 5 }}>
                <span style={{ fontSize: 10.5, fontWeight: 700, color: "#304963" }}>Owner <span style={{ color: "#d92d20" }}>*</span></span>
                <div
                  className="wbs-field-box"
                  title={projectStarted ? "The project has started. Change the owner with Request › Transfer Ownership." : undefined}
                  style={{ ...infoFieldBoxStyle(!!owner, undefined, !canEditWbs || projectStarted), width: "100%" }}
                >
<div style={{ display: "flex", alignItems: "center", width: "100%", minWidth: 0 }}>
                                      <InlineSelect
                                        value={owner?.name ?? ""}
                                        editable={canEditWbs && !projectStarted}
                                        alwaysSelect
                                        searchable
                                        allowEmpty
                                        emptyLabel="No owner"
                                        options={people.map((p) => p.name)}
                                        onCommit={(name) => {
                                          const p = people.find((pp) => pp.name === name);
                                          saveProjectField({ owner_id: p?.id ?? null });
                                        }}
                                      />
                  </div>
                </div>
              </label>

              <label style={{ display: "grid", gap: 5 }}>
                <span style={{ fontSize: 10.5, fontWeight: 700, color: "#304963" }}>Start Date <span style={{ color: "#d92d20" }}>*</span></span>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <div
                    className="wbs-field-box"
                    title={projectStarted ? "The project has started. Its dates move only through an extension or a re-baseline." : undefined}
                    style={{ ...infoFieldBoxStyle(!!project.start_date, undefined, !canEditWbs || anyTaskDone || projectStarted), width: "100%" }}
                  >
<div style={{ display: "flex", alignItems: "center", width: "100%" }}>
                    <InlineDate value={project.start_date} editable={canEditWbs && !anyTaskDone && !projectStarted} onCommit={(v) => saveProjectField({ start_date: v })} />
                      <Calendar size={14} style={{ color: "var(--muted)", marginLeft: "auto", marginRight: 4, pointerEvents: "none" }} />
                    </div>
                  </div>
                </div>
              </label>

              {!showProjectDetails && (
                <div style={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", gap: 12, marginTop: 4 }}>
                  {canEditWbs && (
                    <button type="button" className="btn-primary" disabled={saving || basicsMissing.length > 0} onClick={saveDraft} title={basicsMissing.length ? `Still needed: ${basicsMissing.join(", ")}` : "Save the draft and open WBS planning"}>
                      {saving ? "Saving…" : "Save draft & continue"}
                    </button>
                  )}
                  {basicsMissing.length > 0 && <span style={{ fontSize: 11, color: "var(--muted)" }}>Still needed: {basicsMissing.join(", ")}</span>}
                </div>
              )}
              {showProjectDetails && (<>
              <label style={{ display: "grid", gap: 5 }}>
                <span style={{ fontSize: 10.5, fontWeight: 700, color: "#304963" }}>Priority <span title="Needed before Start Project" style={{ color: "#d97706", fontWeight: 900 }}>●</span></span>
                <div className="wbs-field-box" style={{ ...infoFieldBoxStyle(!!project.priority, undefined, !canEditWbs), width: "100%" }}>
                  <InlineSelect
                    value={project.priority ?? ""}
                    editable={canEditWbs}
                    alwaysSelect
                    searchable
                    allowEmpty
                    emptyLabel="No priority"
                    options={PROJECT_PRIORITY_OPTIONS}
                    onCommit={(value) => saveProjectField({ priority: value || null })}
                  />
                </div>
              </label>

              <label style={{ display: "grid", gap: 5 }}>
                <span style={{ fontSize: 10.5, fontWeight: 700, color: "#304963" }}>Category <span title="Needed before Start Project" style={{ color: "#d97706", fontWeight: 900 }}>●</span></span>
                <div className="wbs-field-box" style={{ ...infoFieldBoxStyle(!!project.category, undefined, !canEditWbs), width: "100%" }}>
<div style={{ display: "flex", alignItems: "center", width: "100%", minWidth: 0 }}>
                                      <InlineSelect value={project.category ?? ""} editable={canEditWbs}
                                        alwaysSelect
                                        searchable allowEmpty emptyLabel="No category" options={categoryPickerOptions} onCommit={(v) => saveProjectField({ category: v || null })} />
                  </div>
                </div>
              </label>

              <label style={{ display: "grid", gap: 5 }}>
                <span style={{ fontSize: 10.5, fontWeight: 700, color: "#304963" }}>Source <span title="Needed before Start Project" style={{ color: "#d97706", fontWeight: 900 }}>●</span></span>
                <div className="wbs-field-box" style={{ ...infoFieldBoxStyle(!!project.source_id, undefined, !canEditWbs), width: "100%" }}>
<div style={{ display: "flex", alignItems: "center", width: "100%", minWidth: 0 }}>
                                      <InlineSelect
                                        value={projectSourceOptions.find((s) => s.id === project.source_id)?.name ?? ""}
                                        editable={canEditWbs}
                                        alwaysSelect
                                        searchable
                                        allowEmpty
                                        emptyLabel="No source"
                                        options={sourcePickerOptions}
                                        onCommit={(name) => {
                                          const src = projectSourceOptions.find((s) => s.name === name);
                                          saveProjectField({ source_id: src?.id ?? null });
                                        }}
                                      />
                  </div>
                </div>
              </label>

              <label style={{ display: "grid", gap: 5 }}>
                <span style={{ fontSize: 10.5, fontWeight: 700, color: "#304963" }}>Planning Type <span title="Needed before Start Project" style={{ color: "#d97706", fontWeight: 900 }}>●</span></span>
                <div className="wbs-field-box" style={{ ...infoFieldBoxStyle(!!project.planning_type_id, undefined, !canEditWbs), width: "100%" }}>
                  <InlineSelect
                    value={projectPlanningTypeOptions.find((t) => t.id === project.planning_type_id)?.name ?? ""}
                    editable={canEditWbs}
                    alwaysSelect
                    searchable
                    allowEmpty
                    emptyLabel="No planning type"
                    options={planningTypePickerOptions}
                    onCommit={(name) => {
                      const type = projectPlanningTypeOptions.find((t) => t.name === name);
                      saveProjectField({ planning_type_id: type?.id ?? null });
                    }}
                  />
                </div>
              </label>

              <label style={{ display: "grid", gap: 5 }}>
                <span style={{ fontSize: 10.5, fontWeight: 700, color: "#304963" }}>Project Type <span title="Needed before Start Project" style={{ color: "#d97706", fontWeight: 900 }}>●</span></span>
                <div className="wbs-field-box" style={{ ...infoFieldBoxStyle(!!project.project_type_id, undefined, !canEditWbs), width: "100%" }}>
<div style={{ display: "flex", alignItems: "center", width: "100%", minWidth: 0 }}>
                                      <InlineSelect
                                        value={projectTypeOptions.find((t) => t.id === project.project_type_id)?.name ?? ""}
                                        editable={canEditWbs}
                                        alwaysSelect
                                        searchable
                                        allowEmpty
                                        emptyLabel="No type"
                                        options={projectTypePickerOptions}
                                        onCommit={(name) => {
                                          const type = projectTypeOptions.find((t) => t.name === name);
                                          saveProjectField({ project_type_id: type?.id ?? null });
                                        }}
                                      />
                  </div>
                </div>
              </label>

              {/* phase161 (Sandra 2026-10-07): per-project "Ongoing container"
                  (e.g. a BAU "Content Revisions" bucket). Project Health shows
                  Ongoing; tasks keep due dates, Overdue and extensions. */}
              {!typeIsOperational && (
                <label
                  title="For an open bucket of small requests (e.g. quick content revisions) rather than a project with an end deliverable. Project Health shows Ongoing and no baseline variance is tracked; tasks keep due dates, Overdue and extension requests."
                  style={{ display: "flex", alignItems: "center", gap: 8, alignSelf: "end", padding: "8px 2px", fontSize: 11.5, color: "#304963", cursor: canManageWbs && canEditWbs && !projectStarted ? "pointer" : "default" }}
                >
                  <input
                    type="checkbox"
                    checked={!!project.is_ongoing_container}
                    disabled={!canManageWbs || !canEditWbs || projectStarted}
                    onChange={(e) => saveProjectField({ is_ongoing_container: e.target.checked, is_operational: e.target.checked })}
                  />
                  <span>
                    <strong>Ongoing container</strong>
                    <span style={{ display: "block", fontSize: 10.5, color: "var(--muted)" }}>Health shows Ongoing; tasks still track due dates</span>
                  </span>
                </label>
              )}

              <label style={{ display: "grid", gap: 5 }}>
                <span style={{ fontSize: 10.5, fontWeight: 700, color: "#304963" }}>Complexity <span title="Needed before Start Project" style={{ color: "#d97706", fontWeight: 900 }}>●</span></span>
                <div className="wbs-field-box" style={{ ...infoFieldBoxStyle(!!project.effort_level, undefined, !canEditWbs), width: "100%" }}>
<div style={{ display: "flex", alignItems: "center", width: "100%", minWidth: 0 }}>
                                      <InlineSelect
                                        value={project.effort_level ? effortLevelLabel(project.effort_level) : ""}
                                        editable={canEditWbs}
                                        alwaysSelect
                                        searchable
                                        allowEmpty
                                        emptyLabel="Not set"
                                        options={PROJECT_EFFORT_LEVEL_OPTIONS.map((lvl) => effortLevelLabel(lvl))}
                                        onCommit={(label) => {
                                          const lvl = PROJECT_EFFORT_LEVEL_OPTIONS.find((l) => effortLevelLabel(l) === label);
                                          saveProjectField({ effort_level: lvl ?? null });
                                        }}
                                      />
                  </div>
                </div>
              </label>

              </>)}
              {activeBaseline && (
                <label style={{ display: "grid", gap: 5 }}>
                  <span style={{ fontSize: 10.5, fontWeight: 700, color: "#304963" }}>Baseline</span>
                  <div className="wbs-field-box" style={{ ...infoFieldBoxStyle(true, undefined, true), width: "100%" }}>
                    <span style={{ fontSize: 12.5 }}>V{activeBaseline.version_number} · {formatDate(activeBaseline.captured_at.slice(0, 10))}</span>
                  </div>
                </label>
              )}
            </div>

              {showProjectDetails && (
              <div style={{ display: "grid", gridTemplateRows: "auto 1fr", minWidth: 0 }}>
                <div style={{ fontSize: 10.5, fontWeight: 700, color: "#304963", marginBottom: 5 }}>Description <span title="Needed before Start Project" style={{ color: "#d97706", fontWeight: 900 }}>●</span></div>
                <div className="wbs-field-box" style={{ ...infoFieldBoxStyle(!!project.description, undefined, !canEditWbs), width: "100%", minHeight: 0, height: "100%", alignItems: "stretch" }}>
                  <InlineTextArea
                    value={project.description ?? ""}
                    editable={canEditWbs}
                    placeholder="What is this project about?"
                    onCommit={(v) => saveProjectField({ description: v })}
                  />
                </div>
              </div>
              )}
            </div>
          </section>

          {wbsView === "wbs" && project.is_unsaved && (
            <div style={{ margin: "-2px 2px 12px", fontSize: 11.5, color: "var(--muted)" }}>
              WBS, resource planning, timeline and forecast sections will appear after Project Information is saved.
            </div>
          )}

          <div style={{ display: project.is_unsaved ? "none" : "contents" }}>
          <div style={{ display: wbsView === "timeline" || !wbsDetailsOpen ? "none" : undefined }}>
          {project.wbs_status !== "closed" && (
            <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", margin: "-2px 2px 12px" }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 9, fontSize: 11.5, fontWeight: 600, color: "var(--text-secondary)", cursor: "pointer", userSelect: "none" }}>
                <span>Show available bandwidth snapshot</span>
                <span style={{ position: "relative", width: 36, height: 20, borderRadius: 999, background: showAvailableBandwidth ? "var(--accent)" : "#cbd5e1", transition: "background .15s ease" }}>
                  <input
                    type="checkbox"
                    checked={showAvailableBandwidth}
                    onChange={(e) => setShowAvailableBandwidth(e.target.checked)}
                    style={{ position: "absolute", opacity: 0, inset: 0, width: "100%", height: "100%", cursor: "pointer", margin: 0 }}
                  />
                  <span style={{ position: "absolute", top: 3, left: showAvailableBandwidth ? 19 : 3, width: 14, height: 14, borderRadius: "50%", background: "#fff", boxShadow: "0 1px 2px rgba(0,0,0,.18)", transition: "left .15s ease", pointerEvents: "none" }} />
                </span>
              </label>
            </div>
          )}

          {/* Project-level summary: fixed total effort (left) + a
              duration comparison bar per mode (right) -- redesigned per
              Sandra's own mockup (2026-07-24): a big "Total Effort
              Needed" number that never changes between modes (a
              "Fixed total effort" pill makes that explicit), next to a
              horizontal bar per mode sized by its own working-day
              duration so the Full Effort vs Conservative Effort
              tradeoff reads visually, not just as two numbers. */}
          {/* Design spec item 5 (Sandra, 2026-07-29): second-row layout --
              this existing Total Effort/Effort Comparison card (Timeline
              Projection) on the LEFT, the new Overall Variance table
              (formerly the toggle-only Compare-with-Baseline panel) on
              the RIGHT, once there's a baseline to compare against. Draft
              projects (no baseline yet) keep the single full-width card
              as before -- there's nothing to show variance against. */}
          {orderedTasks.length > 0 && (
            <>
                        <div
                          style={{
                            display: "grid",
                            // Phase 13 (2026-08-21): Sandra -- "once the baseline is
                            // locked... the width... decreases because there is a
                            // place order for version history in the second column...
                            // lock the version history size to match the first row...
                            // keep the width at full window view." Revision
                            // Summary/History used to be a page-spanning flex sibling
                            // (shrinking the ENTIRE main content -- table, both
                            // Gantts, Utilization snapshot -- for the whole page
                            // height once a baseline existed). Moved into THIS grid
                            // row only, as a 3rd fixed-width column, so everything
                            // below reclaims full page width unconditionally.
                            gridTemplateColumns: project.wbs_status === "draft" ? "1fr" : "1fr 1fr 260px",
                            gap: 12,
                            marginBottom: 12,
                            // Sandra, 2026-07-29: "align the overall variance box
                            // height with the timelines" -- was "start" (each card
                            // sized to its own content, so Overall Variance's shorter
                            // table left visible extra whitespace/mismatch next to
                            // the taller Effort Comparison card). "stretch" makes
                            // both grid cells -- and therefore both .card children --
                            // the same height as whichever is tallest.
                            alignItems: "stretch",
                          }}
                        >
                        <div className="card" style={{ padding: 16, display: "flex", gap: 28, flexWrap: "wrap" }}>
                          <div
                            style={{
                              display: "flex",
                              flexDirection: "column",
                              alignItems: "flex-start",
                              gap: 6,
                              minWidth: 150,
                              paddingRight: 28,
                              borderRight: "1px solid var(--border)",
                            }}
                          >
                            <div style={{ fontSize: 11, fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: 0.3 }}>
                              Total Effort Needed
                            </div>
                            <div style={{ fontSize: 30, fontWeight: 700, color: "var(--navy)", lineHeight: 1.1 }}>
                              {totalEffortHours}
                              <span style={{ fontSize: 15, fontWeight: 600, marginLeft: 3 }}>h</span>
                            </div>
                            <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
                              across {orderedTasks.filter((t) => t.depth === 0).length} task(s)
                            </div>
                          </div>
              
                          <div style={{ flex: 1, minWidth: 340 }}>
                            <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--navy)", marginBottom: 12 }}>Effort Comparison (by Duration)</div>
                            {MODES.map((m, i) => {
                              const s = summaries[m];
                              // Phase 12 (2026-08-21): 3rd mode added -- reuse the same
                              // blue/green/yellow identity everywhere else on the page.
                              const color =
                                m === "full_capacity" ? UTIL_PREVIEW_COLOR.full_capacity : m === "standard" ? UTIL_PREVIEW_COLOR.standard_suggested : UTIL_PREVIEW_COLOR.standard_committed;
                              const rate = m === "full_capacity" ? "7.5 h/day" : null;
                              const maxDuration = Math.max(summaries.full_capacity.durationDays, summaries.manual.durationDays, 1);
                              const widthPct = s.durationDays ? Math.max(18, Math.round((s.durationDays / maxDuration) * 100)) : 0;
                              // Sandra, 2026-07-29 follow-up: label moved ABOVE the bar
                              // (was to its left) per her reference mockup -- same
                              // colors, just the layout direction changed.
                              return (
                                <div key={m} style={{ marginBottom: i === MODES.length - 1 ? 0 : 14 }}>
                                  <div style={{ fontSize: 12, fontWeight: 600, color, marginBottom: 6 }}>
                                    {MODE_LABEL[m]}{rate ? ` (${rate})` : ""}
                                  </div>
                                  <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                                    <div style={{ flex: 1, minWidth: 100 }}>
                                      {s.durationDays ? (
                                        <div
                                          style={{
                                            width: `${widthPct}%`,
                                            minWidth: 90,
                                            background: color,
                                            color: "#fff",
                                            fontSize: 11,
                                            fontWeight: 600,
                                            textAlign: "center",
                                            padding: "6px 8px",
                                            borderRadius: 4,
                                            whiteSpace: "nowrap",
                                          }}
                                        >
                                          {s.durationDays} working day{s.durationDays === 1 ? "" : "s"}
                                        </div>
                                      ) : (
                                        <span style={{ fontSize: 11.5, color: "var(--muted)" }}>no schedule yet</span>
                                      )}
                                    </div>
                                    <div style={{ width: 85, fontSize: 11.5, flexShrink: 0 }}>
                                      <div style={{ fontWeight: 600, color: "var(--muted)", fontSize: 10 }}>Start</div>
                                      <div>{formatDate(s.start)}</div>
                                    </div>
                                    <div style={{ width: 85, fontSize: 11.5, flexShrink: 0 }}>
                                      <div style={{ fontWeight: 600, color: "var(--muted)", fontSize: 10 }}>End</div>
                                      <div>{formatDate(s.end)}</div>
                                    </div>
                                    {!s.complete && s.end && (
                                      <div style={{ fontSize: 11.5, color: "var(--muted)", flexShrink: 0 }}>incomplete</div>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                            {/* Sandra, 2026-07-29 follow-up: removed the "Total Effort
                                reflects the current plan..." helper line entirely. */}
                          </div>
                        </div>
                        {project.wbs_status !== "draft" && (
                          <CompareWithBaselinePanel projectId={project.id} liveTasks={buildTaskSnapshotPayload()} />
                        )}
                      {project.wbs_status !== "draft" && (
                        <div style={{ width: 260, flexShrink: 0 }}>
                          <div className="card" style={{ padding: 14 }}>
                            {/* Sandra, 2026-07-29 follow-up: plain icon+label+value rows,
                                no per-row card/box (per her reference mockup). */}
                            {latestRevisionChanges.length > 0 && (
                              <div style={{ marginBottom: 12, paddingBottom: 12, borderBottom: "1px solid var(--border)" }}>
                                <strong style={{ fontSize: 12.5, color: "var(--navy)" }}>Revision Summary</strong>
                                <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8, fontSize: 11.5 }}>
                                  {[
                                    { icon: <Clock size={13} />, label: "Total effort change", value: `${revisionSummary.totalAddedHours > 0 ? "+" : ""}${revisionSummary.totalAddedHours}h` },
                                    { icon: <ListPlus size={13} />, label: "Total tasks added", value: revisionSummary.tasksAdded },
                                    { icon: <Trash2 size={13} />, label: "Total tasks removed", value: revisionSummary.tasksRemoved },
                                    { icon: <TrendingUp size={13} />, label: "Estimates increased", value: revisionSummary.hoursIncreased },
                                    { icon: <TrendingDown size={13} />, label: "Estimates decreased", value: revisionSummary.hoursDecreased },
                                    { icon: <Calendar size={13} />, label: "Dates changed", value: revisionSummary.datesChanged },
                                    { icon: <Link2 size={13} />, label: "Dependencies changed", value: revisionSummary.dependenciesChanged },
                                    { icon: <User size={13} />, label: "Assignees changed", value: revisionSummary.assigneesChanged },
                                  ].map((row) => (
                                    <div key={row.label} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                      <span style={{ color: "var(--muted)", flexShrink: 0, display: "inline-flex" }}>{row.icon}</span>
                                      <span style={{ flex: 1, color: "var(--text-secondary)" }}>{row.label}</span>
                                      <strong>{row.value}</strong>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                            {/* Round (2026-08-26): the old "Revision History" panel here
                                read from project_revisions/project_revision_changes --
                                the Phase 6 Start Revision/Apply Revision flow, which had
                                gone dead when re-baselining was disabled (see
                                project_capaciq_rebaseline_disabled memory) and always
                                showed "No changes made yet" even on projects with real,
                                visible changes. It was replaced with a "Start Date
                                Change Requests" log; that per-task request/approval
                                feature was itself removed 2026-08-27 (Sandra: start
                                dates only change via Re-baseline now), so this whole
                                panel is gone too. Phase 24 (2026-08-26) revived
                                re-baselining, so project_revision_changes is written to
                                again on each approved re-baseline (see
                                decide_baseline_request) -- the Revision Summary panel
                                above (latestRevisionChanges) and the dedicated Audit
                                Trail page below are the current source of history. */}
                            <button
                              className="btn-secondary"
                              style={{ width: "100%", marginTop: 12 }}
                              onClick={() => navigate(`/projects/${project.id}/audit-trail`)}
                            >
                              View Full Audit Trail
                            </button>
                          </div>
                        </div>
                      )}
                        </div>
              
                        {/* 2026-09-21 (Sandra: "when a project is closed, instead of
                            having a separate page, can we all be routed to the WBS
                            page ... [Baseline/Final/Variance + Automated Insight]
                            followed by [Lessons Learned + Tasks added/grown]") --
                            BaselineReport.tsx's core content, lifted into a shared
                            component (ClosedProjectReportPanel) and rendered right
                            here instead of on its own /baseline route. */}
                        {project.wbs_status === "closed" && (
                          <ClosedProjectReportPanel
                            projectId={project.id}
                            actualCloseDate={project.actual_close_date}
                            lessonsLearnedWorked={project.lessons_learned_worked}
                            lessonsLearnedNotWorked={project.lessons_learned_not_worked}
                          />
                        )}
              
              
            </>
          )}

          {/* Phase 10 (2026-08-21): redesigned per Sandra's spec -- all 4
              scenarios (Committed/Full Effort/Capacity-Based/Manual) now
              render as simultaneous rows per person instead of a tab you
              switch between, so they can be compared at a glance. Pure
              presentation change -- every cell still comes from the exact
              same dailyPointsFor/tierOf formula as before and as the
              standalone Utilization page, just called once per scenario
              via effectiveForMode instead of once for a toggled mode. */}
          {/* 2026-09-21 (Sandra: "when a project is closed ... the
              utilization snapshot will no longer be there") -- hidden via
              display:none rather than not rendering, since finding this
              card's exact matching close tag safely (it spans hundreds of
              lines of nested scenario rows/tables below) is riskier than
              this one-line style change; behavior is identical either
              way for a closed project. */}
          <div className="card" style={{ padding: 14, marginBottom: 12, display: project.wbs_status === "closed" || !showAvailableBandwidth ? "none" : undefined }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4, flexWrap: "wrap" }}>
              <strong style={{ fontSize: 12.5, color: "var(--navy)" }}>Available bandwidth</strong>
              <span
                title="Free hours per person per day: daily capacity minus planned work (PM time counted as booked). Committed = free time before this project; the scenario rows = free time left after this project's plan is added."
                style={{ display: "inline-flex", cursor: "help", color: "var(--muted)" }}
              >
                <Info size={13} />
              </span>
              <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6 }}>
                <button className="planner-nav-btn" title="Previous 4 weeks" onClick={() => setUtilWindowOffset((o) => o - 1)}>
                  <ChevronLeft size={14} />
                </button>
                <span style={{ fontSize: 11.5, fontWeight: 600, color: "var(--navy)" }}>
                  {formatDate(toISO(utilDays[0]))} – {formatDate(toISO(utilDays[utilDays.length - 1]))}
                </span>
                <button className="planner-nav-btn" title="Next 4 weeks" onClick={() => setUtilWindowOffset((o) => o + 1)}>
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
            <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 8 }}>
              Projected rows are previews only -- not saved to schedules until you click Save.
            </div>
            {/* Phase 11 (2026-08-21): Sandra -- "show/hide hours, show/hide
                Full Effort, select which people to show." All three are
                display-only controls; nothing below changes what's
                computed, only what's rendered and to whom.
                Phase 21 (2026-08-24): the single Full-Effort-only toggle
                is now 3 scenario checkboxes -- Forecasted/Capacity-Based/
                Full, colored to match everywhere else on the page. This
                SAME `visibleScenarios` state also filters the Timeline
                (Gantt) sections further down -- "a centralized toggle...
                select which views he wants to see... scenarios and gantt
                will only show forecasted ones." Actual/Committed is
                intentionally NOT one of these checkboxes -- it always
                stays visible as the ground-truth reference row. */}
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
              {/* phase127h: Hours toggle removed -- cells are free hours now. */}
              <span style={{ fontSize: 11, fontWeight: 600, color: "var(--muted)" }}>Scenarios shown:</span>
              {SCENARIO_ORDER.map((key) => {
                const checked = visibleScenarios.has(key);
                return (
                  <label
                    key={key}
                    className={`timeline-segmented-btn${checked ? " active" : ""}`}
                    style={{
                      borderRadius: "var(--radius-sm)",
                      border: `1px solid ${checked ? SCENARIO_COLOR[key] : "var(--border)"}`,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      cursor: "pointer",
                    }}
                    title={`Show/hide ${SCENARIO_LABEL[key]} in the scenario rows below and in the Timeline (Gantt) sections`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setVisibleScenarios((prev) => {
                          const next = new Set(prev);
                          if (next.has(key)) next.delete(key);
                          else next.add(key);
                          return next;
                        })
                      }
                      style={{ margin: 0, accentColor: SCENARIO_COLOR[key] }}
                    />
                    <span style={{ width: 7, height: 7, borderRadius: "50%", background: SCENARIO_COLOR[key], flexShrink: 0 }} />
                    {SCENARIO_LABEL[key]}
                  </label>
                );
              })}
              <UtilPersonFilterButton
                people={people}
                selected={utilPersonFilter}
                open={utilPersonFilterOpen}
                setOpen={setUtilPersonFilterOpen}
                search={utilPersonSearch}
                setSearch={setUtilPersonSearch}
                onChange={setUtilPersonFilter}
                contributorIds={[...new Set([project.owner_id, ...tasks.filter((t) => t.status !== "Cancelled").map((t) => t.assignee_id)].filter((x): x is string => !!x))]}
              />
              <span style={{ width: 1, height: 20, background: "var(--border)", margin: "0 2px" }} />
              {/* Expand all / Collapse all (2026-08-28, Sandra): bulk
                  versions of the per-person "View scenarios" toggle below
                  -- expands (or collapses) every person's 3 scenario rows
                  at once instead of clicking each row individually.
                  Expand-all only expands whoever is CURRENTLY visible
                  under the person filter, so it can't silently expand
                  someone hidden from view; Collapse-all always clears the
                  whole set regardless of the filter, so switching the
                  filter back never leaves a stray person stuck open. */}
              <button
                onClick={() =>
                  setExpandedUtilPeople(
                    new Set((utilPersonFilter ? people.filter((p) => utilPersonFilter.has(p.id)) : people).map((p) => p.id))
                  )
                }
                className="timeline-segmented-btn"
                style={{ borderRadius: "var(--radius-sm)", border: "1px solid var(--border)" }}
                title="Expand every team member's scenario rows"
              >
                Expand all
              </button>
              <button
                onClick={() => setExpandedUtilPeople(new Set())}
                className="timeline-segmented-btn"
                style={{ borderRadius: "var(--radius-sm)", border: "1px solid var(--border)" }}
                title="Collapse every team member's scenario rows"
              >
                Collapse all
              </button>
            </div>
            <div ref={utilSnapshotScrollRef} style={{ overflowX: "auto" }}>
              {/* NOTE (2026-08-26): table-layout:fixed + a <colgroup> was
                  tried here to make Person/Scenario's sticky `left`
                  offsets match their real rendered width, but it
                  interacted badly with `position:sticky` on this
                  particular table -- Chrome computed the Scenario
                  column's width as roughly half its declared 150px even
                  though both the <col> and the <th> agreed on 150px
                  (confirmed live via getComputedStyle; root cause not
                  fully isolated, not worth more time chasing a browser
                  quirk). Reverted to plain auto table layout -- every
                  Person/Scenario header AND body cell already carries its
                  own explicit width + maxWidth + overflow:hidden (see
                  below), which is what actually keeps them from growing
                  past their declared size under auto layout regardless of
                  a long person name or the "Committed (Existing)" label. */}
              <table ref={utilSnapshotTableCallbackRef} className="data-table" style={{ borderCollapse: "collapse" }}>
                <thead>
                  <tr>
                    <th
                      ref={utilPersonThRef}
                      style={{
                        width: utilPersonColW,
                        maxWidth: utilPersonColW,
                        position: "sticky",
                        left: 0,
                        background: "var(--surface)",
                        zIndex: 1,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      Team Member
                      {/* Resizable + always-frozen (2026-08-26, Sandra: "resize the
                          person name columns and freeze it too") -- drag handle on
                          the right edge, same pattern as the WBS table's ResizableTh. */}
                      <span
                        onMouseDown={startUtilPersonColResize}
                        title="Drag to resize"
                        style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: 8, cursor: "col-resize", zIndex: 2 }}
                      />
                    </th>
                    <th
                      ref={utilScenarioThRef}
                      style={{
                        width: 150,
                        position: "sticky",
                        left: utilPersonRenderedW,
                        background: "var(--surface)",
                        zIndex: 1,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      Scenario
                    </th>
                    {utilDays.map((d) => {
                      const iso = toISO(d);
                      const weekend = d.getDay() === 0 || d.getDay() === 6;
                      const holiday = holidaySet.has(iso);
                      return (
                        <th
                          key={iso}
                          style={{
                            width: utilDayColW,
                            minWidth: utilDayColW,
                            padding: utilDayColPadding,
                            fontSize: 10,
                            textAlign: "center",
                            color: weekend || holiday ? "var(--muted)" : undefined,
                          }}
                          title={iso}
                        >
                          {String(d.getMonth() + 1).padStart(2, "0")}/{String(d.getDate()).padStart(2, "0")}
                        </th>
                      );
                    })}
                    <th style={{ minWidth: 64, padding: utilDayColPadding, fontSize: 10, textAlign: "center", borderLeft: "2px solid var(--border)" }} title="Total free hours across the working days shown">
                      Total free
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {(utilPersonFilter ? people.filter((p) => utilPersonFilter.has(p.id)) : people).map((p) => {
                    const visibleModes = UTIL_PREVIEW_MODES.filter((m) => {
                      const key = UTIL_MODE_TO_SCENARIO[m];
                      return !key || visibleScenarios.has(key); // "actual" (no key) always shown
                    });
                    const isExpanded = expandedUtilPeople.has(p.id);
                    function toggleExpanded() {
                      setExpandedUtilPeople((prev) => {
                        const next = new Set(prev);
                        if (next.has(p.id)) next.delete(p.id);
                        else next.add(p.id);
                        return next;
                      });
                    }
                    // phase127j (Sandra 2026-10-01): collapsed people still show their
                    // Committed (Existing) row, so existing free time is visible at a
                    // glance; expanding adds the scenario rows underneath.
                    const rowModes: UtilPreviewMode[] = isExpanded ? visibleModes : ["actual"];
                    return (
                      <Fragment key={p.id}>
                        {rowModes.map((mode, mi) => {
                          const modeEngine = engineForMode[mode];
                          return (
                            <tr key={mode} style={mi === 0 ? { borderTop: "2px solid var(--border)" } : undefined}>
                              {mi === 0 && (
                                <td
                                  rowSpan={rowModes.length}
                                  style={{
                                    fontSize: 12,
                                    fontWeight: 600,
                                    position: "sticky",
                                    left: 0,
                                    width: utilPersonColW,
                                    maxWidth: utilPersonColW,
                                    background: "var(--surface)",
                                    verticalAlign: "top",
                                    paddingTop: 8,
                                    cursor: "pointer",
                                    // see the collapsed-row Person <td> comment above --
                                    // same missing-zIndex bug, same fix.
                                    zIndex: 1,
                                    overflow: "hidden",
                                  }}
                                  onClick={toggleExpanded}
                                >
                                  <span
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "flex-start",
                                      gap: 4,
                                    }}
                                  >
                                    {isExpanded ? <ChevronDown size={12} style={{ flexShrink: 0, marginTop: 1 }} /> : <ChevronRight size={12} style={{ flexShrink: 0, marginTop: 1 }} />}
                                    {/* Same fixed-width bound as the collapsed
                                        row's name span above (see its
                                        comment) -- keeps the PERSON column's
                                        real rendered width identical between
                                        collapsed and expanded states. */}
                                    <span
                                      style={{
                                        display: "inline-block",
                                        width: Math.max(20, utilPersonColW - 34),
                                        overflow: "hidden",
                                        textOverflow: "ellipsis",
                                        whiteSpace: "nowrap",
                                      }}
                                    >
                                      {p.name}
                                    </span>
                                  </span>
                                  <div style={{ fontSize: 10, fontWeight: 500, color: "var(--accent)", marginTop: 2, paddingLeft: 16 }}>
                                    {isExpanded ? "Hide scenarios" : "View scenarios"}
                                  </div>
                                </td>
                              )}
                              <td
                                style={{
                                  fontSize: 10.5,
                                  position: "sticky",
                                  left: utilPersonRenderedW,
                                  width: 150,
                                  maxWidth: 150,
                                  background: "var(--surface)",
                                  color: UTIL_PREVIEW_COLOR[mode],
                                  fontWeight: 600,
                                  whiteSpace: "nowrap",
                                  // see the Person <td> comments above -- same
                                  // missing-zIndex bug, same fix.
                                  zIndex: 1,
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                }}
                              >
                                <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                                  <span style={{ width: 7, height: 7, borderRadius: "50%", background: UTIL_PREVIEW_COLOR[mode], flexShrink: 0 }} />
                                  {/* Same fixed-width-bound trick as the
                                      PERSON column above -- the widest label
                                      here ("Committed (Existing)") is exactly
                                      what previously let the SCENARIO column
                                      grow past its declared 150px under auto
                                      layout once expanded. */}
                                  <span
                                    style={{
                                      display: "inline-block",
                                      width: Math.max(20, 150 - 34),
                                      overflow: "hidden",
                                      textOverflow: "ellipsis",
                                      whiteSpace: "nowrap",
                                      verticalAlign: "middle",
                                    }}
                                  >
                                    {UTIL_PREVIEW_LABEL[mode]}
                                  </span>
                                </span>
                              </td>
                              {(() => {
                                // phase127h: per-row window totals for the Total free column.
                                let rowFree = 0;
                                let rowOver = 0;
                                for (const d of utilDays) {
                                  if (!isWorkingDay(d, holidaySet)) continue;
                                  const iso = toISO(d);
                                  const av = utilAvailability(p.id, iso);
                                  if (av?.status === "off") continue;
                                  const cap = dailyCapacityHours(p as UtilPersonRow, av?.status === "half_day");
                                  const f = roundFreeHours(cap - modeEngine.totalFor(p.id, iso));
                                  if (f > 0) rowFree += f;
                                  else if (f < 0) rowOver += -f;
                                }
                                rowTotals.current = { free: roundFreeHours(rowFree), over: roundFreeHours(rowOver) };
                                return null;
                              })()}
                              {utilDays.map((d) => {
                                const iso = toISO(d);
                                if (!isWorkingDay(d, holidaySet)) {
                                  return (
                                    <td key={iso} style={{ textAlign: "center", fontSize: 10.5, color: "var(--muted)", background: "var(--hover-bg)" }}>
                                      –
                                    </td>
                                  );
                                }
                                const av = utilAvailability(p.id, iso);
                                if (av?.status === "off") {
                                  return (
                                    <td
                                      key={iso}
                                      style={{
                                        width: utilDayColW,
                                        maxWidth: utilDayColW,
                                        padding: utilDayColPadding,
                                        overflow: "hidden",
                                        textAlign: "center",
                                        fontSize: 10,
                                        color: "var(--muted)",
                                        background: "#f1f2f4",
                                      }}
                                    >
                                      Off
                                    </td>
                                  );
                                }
                                // 2026-08-31: hours-native end to end, and
                                // identical to Utilization.tsx's own cell
                                // math (planned hours vs the person's real
                                // daily capacity hours). The old
                                // points/STANDARD_DAILY_HOURS round-trip is
                                // gone -- it was algebraically the same
                                // ratio but made the two screens look like
                                // two different calculations, which is
                                // exactly how they drifted apart.
                                const plannedHours = modeEngine.totalFor(p.id, iso);
                                const capacityHours = dailyCapacityHours(p as UtilPersonRow, av?.status === "half_day");
                                // phase127h: Available bandwidth = free hours (reverse of utilization).
                                const freeHours = capacityHours - plannedHours;
                                const tier = bandwidthTier(freeHours, capacityHours);
                                return (
                                  <td
                                    key={iso}
                                    style={{
                                      // 2026-09-03 (Sandra: numbers overflowing left when
                                      // scrolling the snapshot right) -- this <td> had no
                                      // width/overflow containment at all, unlike its own
                                      // <th> (width: 40, minWidth: 40) above, so content
                                      // wider than 40px (e.g. "6.5h / 8.0h" with utilShowHours
                                      // on) just spilled outside the cell's visual bounds.
                                      //
                                      // Follow-up same day: overflow:hidden alone just swapped
                                      // "spills outside the cell" for "silently truncated to
                                      // unreadable" -- e.g. "10.3h/7.5h" clipped down to
                                      // "10.3h/..." with no visible ellipsis-dots even, since
                                      // 40px can't fit ~10 characters at any legible size. The
                                      // real fix is a wider column, but only when the Hours
                                      // toggle is actually on (utilDayColW below) -- with it
                                      // off there's only the 2-3 char percentage to fit, so the
                                      // column stays compact and more days fit on screen.
                                      width: utilDayColW,
                                      maxWidth: utilDayColW,
                                      padding: utilDayColPadding,
                                      overflow: "hidden",
                                      textAlign: "center",
                                      fontSize: 10.5,
                                      background: tier.bg,
                                      color: tier.fg,
                                      fontWeight: 600,
                                      lineHeight: 1.35,
                                    }}
                                    title={`${p.name} · ${UTIL_PREVIEW_LABEL[mode]} · ${iso} · ${tier.label}: ${formatFreeHours(freeHours)} free (booked ${plannedHours.toFixed(1)}h of ${capacityHours.toFixed(1)}h)${av?.status === "half_day" ? " · half day" : ""}`}
                                  >
                                    <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{formatFreeHours(freeHours)}</div>
                                  </td>
                                );
                              })}
                              <td
                                style={{ textAlign: "center", fontSize: 10.5, fontWeight: 700, color: "var(--navy)", borderLeft: "2px solid var(--border)", padding: utilDayColPadding, whiteSpace: "nowrap" }}
                                title={`${p.name} · ${UTIL_PREVIEW_LABEL[mode]} · ${rowTotals.current.free.toFixed(1)}h free across the working days shown${rowTotals.current.over > 0 ? ` · ${rowTotals.current.over.toFixed(1)}h overbooked` : ""}`}
                              >
                                {rowTotals.current.free.toFixed(1)}h
                                {rowTotals.current.over > 0 && (
                                  <div style={{ fontSize: 9, fontWeight: 600, color: "var(--danger-text)" }}>−{rowTotals.current.over.toFixed(1)}h over</div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </Fragment>
                    );
                  })}
                  {people.length === 0 && (
                    <tr>
                      <td colSpan={UTIL_WINDOW_DAYS + 3} style={{ padding: 10, color: "var(--muted)", fontSize: 12 }}>
                        No active people to show.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {/* Tier legend (2026-08-31). This panel had none at all, so its
                colours could not be checked against the Utilization page's --
                and it was in fact running a superseded 5-tier scale. Rendered
                from the SAME UTIL_LEGEND constant the Utilization page uses,
                so the two can never describe different boundaries again. */}
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 10, alignItems: "center" }}>
              {BANDWIDTH_LEGEND.map(({ pct, label, tone }) => (
                <div key={label} style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 10.5 }}>
                  <span className={`status-pill ${tone}`}>{pct}</span>
                  <span style={{ color: "var(--muted)" }}>{label}</span>
                </div>
              ))}
            </div>
          </div>

          </div>
          {/* 2026-09-21 (Sandra): collapsible "Work Breakdown Structure
              and Gantt" header -- closed projects only. Everything below
              this point through the end of the Gantt sections is wrapped
              in a display:none toggle rather than conditionally
              rendered, so this change doesn't require moving or
              restructuring any of that existing JSX. */}
          {wbsView === "wbs" && project.wbs_status === "closed" && (
            <button
              onClick={() => setWbsDetailsExpanded((v) => !v)}
              className="card"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                width: "100%",
                padding: "10px 14px",
                marginBottom: 12,
                background: "var(--surface)",
                border: "1px solid var(--border)",
                cursor: "pointer",
                fontSize: 12.5,
                fontWeight: 600,
                color: "var(--navy)",
                textAlign: "left",
              }}
            >
              <ChevronDown size={14} style={{ transform: wbsDetailsExpanded ? "rotate(0deg)" : "rotate(-90deg)", transition: "transform 0.15s" }} />
              Work Breakdown Structure and Gantt
              <span style={{ marginLeft: "auto", fontSize: 11.5, fontWeight: 400, color: "var(--muted)" }}>
                {wbsDetailsExpanded ? "Click to collapse" : "Click to expand"}
              </span>
            </button>
          )}
          <div style={{ display: wbsView === "wbs" && project.wbs_status === "closed" && !wbsDetailsExpanded ? "none" : undefined }}>
          <div style={{ display: wbsView === "timeline" ? "none" : undefined }}>

          {/* 2026-10-22 (Sandra): phase progress cards back above the WBS; click one to show only that phase. */}
          {isLifecycle && phaseKpis.length > 0 && orderedTasks.length > 0 && (
            <div className="wbs-phase-kpis">
              {phaseKpis.map((k) => {
                const c = PHASE_COLORS[k.key] ?? PHASE_COLORS.analysis;
                const on = wbsFilterPhase === k.key;
                return (
                  <button
                    key={k.key}
                    type="button"
                    className={`wbs-phase-kpi${on ? " on" : ""}`}
                    style={on ? { borderColor: c.fg, boxShadow: `0 0 0 1px ${c.fg}`, background: c.bg } : undefined}
                    onClick={() => setWbsFilterPhase(on ? "" : k.key)}
                    aria-pressed={on}
                    title={on ? "Click again to show all phases" : `Show only ${k.label} tasks`}
                  >
                    <span className="wbs-phase-kpi-label">
                      <span style={{ width: 8, height: 8, borderRadius: 2, background: c.fg, flexShrink: 0 }} />
                      {k.label}
                    </span>
                    <span className="wbs-phase-kpi-nums">
                      <strong>{k.total ? `${k.pct}%` : "–"}</strong>
                      <span>{k.total ? `${k.done} of ${k.total} done${k.active ? ` · ${k.active} in progress` : ""}` : "No tasks yet"}</span>
                    </span>
                    <span className="wbs-phase-kpi-bar">
                      <span style={{ width: `${k.pct}%`, background: c.fg }} />
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="card wbs-workspace-head">
            <div className="wbs-head-row">
              <span className="wbs-head-icon" aria-hidden="true"><ListPlus size={17} /></span>
              <div style={{ minWidth: 0 }}>
                <div className="wbs-head-title">Work Breakdown Structure</div>
                <div className="wbs-head-sub">
                  {isSessionProject
                    ? "Manage scheduled Training Delivery sessions and their status, facilitator, hours, and dates."
                    : isLifecycle
                      ? "Add tasks and organize your plan by phases or modules. Use templates to get started quickly."
                      : "Break the project into tasks and define the effort, assignee, and schedule."}
                </div>
              </div>
              <div className="wbs-head-controls">
                {hasModules && (
                  <span className="wbs-head-group">
                    <span className="wbs-seg-label">Group by</span>
                    <span className="wbs-seg" role="group" aria-label="Group by">
                      {(["phase", "module"] as const).map((mode) => (
                        <button key={mode} type="button" aria-pressed={(moduleView ? "module" : "phase") === mode} className={(moduleView ? "module" : "phase") === mode ? "on" : ""} onClick={() => setWbsGroupMode(mode)}>
                          {mode === "phase" ? "Phase" : "Module"}
                        </button>
                      ))}
                    </span>
                  </span>
                )}
                <span className="wbs-head-group">
                  <span className="wbs-seg-label">View</span>
                  <span className="wbs-seg" role="group" aria-label="Columns">
                    {WBS_PRESETS.map((p) => (
                      <button key={p} type="button" aria-pressed={wbsPreset === p} className={wbsPreset === p ? "on" : ""} title={WBS_PRESET_HINT[p]} onClick={() => setWbsPreset(p)}>
                        {WBS_PRESET_LABEL[p]}
                      </button>
                    ))}
                  </span>
                </span>
              </div>
            </div>
            <div className="wbs-toolbar-row">
              {orderedTasks.length > 0 && (
                <>
                  <label className="wbs-search">
                    <Search size={13} />
                    <input value={wbsSearch} onChange={(e) => setWbsSearch(e.target.value)} placeholder="Search tasks" aria-label="Search tasks" />
                    {wbsSearch && (
                      <button type="button" onClick={() => setWbsSearch("")} aria-label="Clear search" style={{ border: "none", background: "transparent", padding: 0, cursor: "pointer", color: "var(--muted)", display: "inline-flex", width: "auto" }}>
                        <XIcon size={12} />
                      </button>
                    )}
                  </label>
                  {hasModules && (
                    <select className={wbsFilterModule ? "on" : ""} value={wbsFilterModule} onChange={(e) => setWbsFilterModule(e.target.value)} aria-label="Module">
                      <option value="">All modules</option>
                      {wbsModuleNames.map((n) => (
                        <option key={n} value={n}>{n}</option>
                      ))}
                    </select>
                  )}
                  <select className={wbsFilterAssignee ? "on" : ""} value={wbsFilterAssignee} onChange={(e) => setWbsFilterAssignee(e.target.value)} aria-label="Assignee">
                    <option value="">All assignees</option>
                    <option value="__none">Unassigned</option>
                    {wbsAssigneeOptions.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                  <select className={wbsFilterStatus ? "on" : ""} value={wbsFilterStatus} onChange={(e) => setWbsFilterStatus(e.target.value)} aria-label="Status">
                    <option value="">All statuses</option>
                    {["Not Started", "In Progress", "Done", "Cancelled"].map((v) => (
                      <option key={v} value={v}>{v}</option>
                    ))}
                  </select>
                  {wbsWorkTypeOptions.length > 0 && (
                    <select className={wbsFilterWorkType ? "on" : ""} value={wbsFilterWorkType} onChange={(e) => setWbsFilterWorkType(e.target.value)} aria-label="Work Type">
                      <option value="">All work types</option>
                      {wbsWorkTypeOptions.map((w) => (
                        <option key={w.id} value={w.id}>{w.name}</option>
                      ))}
                    </select>
                  )}
                  {wbsFiltersActive && (
                    <button type="button" className="wbs-clear-btn" onClick={clearWbsFilters}>
                      <XIcon size={12} /> Clear{wbsFilterPhase ? ` (${lifecyclePhases.find((x) => x.key === wbsFilterPhase)?.label ?? "phase"})` : ""}
                    </button>
                  )}
                </>
              )}
              <div className="wbs-toolbar-actions">
                {orderedTasks.length > 0 && (
                  <button type="button" className="btn-secondary" onClick={refreshDates} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <RefreshCw size={13} /> Refresh Dates
                  </button>
                )}
                {canEditWbs && isSessionProject && (
                  <button type="button" className="btn-primary" onClick={() => setShowAddSession(true)} title="Add a Training Delivery session" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <Plus size={13} /> Add Session
                  </button>
                )}
                {canEditWbs && canAddTasks && !isSessionProject && (
                  isLifecycle ? (
                    <button
                      type="button"
                      className="btn-primary wbs-add-btn"
                      aria-haspopup="menu"
                      aria-expanded={!!wbsAddMenu}
                      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setWbsAddMenu(wbsAddMenu ? null : { x: r.right, y: r.bottom + 4 }); }}
                    >
                      <Plus size={13} /> Add task <span className="wbs-add-caret"><ChevronDown size={13} /></span>
                    </button>
                  ) : (
                    <button type="button" className="btn-primary" onClick={() => { clearWbsFilters(); void addTopLevelTask(); }} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <Plus size={13} /> Add task
                    </button>
                  )
                )}
              </div>
            </div>
          </div>

          {/* Sandra, 2026-07-29: "move the refresh dates button a bit
              lower, aligned with the legends" -- was its own right-
              aligned row above the legend; now shares one row with the
              legend (legend left, button right) so they read as a
              single control strip instead of two stacked ones. */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, marginBottom: 8, flexWrap: "wrap" }}>
            {Object.keys(baselineTasksById).length > 0 ? (
              // Design spec item 4/7 (Sandra, 2026-07-29): change-type
              // legend for the Changes vs Baseline column below.
              <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", fontSize: 11, color: "var(--text-secondary)" }}>
                {([
                  ["task_added", "New"],
                  ["hours_increased", "Increased"],
                  ["hours_decreased", "Decreased"],
                  ["date_changed", "Date changed"],
                  ["dependency_changed", "Dependency changed"],
                  ["assignee_changed", "Assignee changed"],
                ] as const).map(([key, label]) => (
                  <span key={key} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <span style={{ width: 7, height: 7, borderRadius: "50%", background: CHANGE_DOT_COLOR[key], flexShrink: 0 }} />
                    {label}
                  </span>
                ))}
              </div>
            ) : (
              <span />
            )}
            <span />
          </div>
          {selectedTaskIds.size > 0 && (
            <div
              className="card"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                margin: "0 0 8px",
                padding: "7px 10px",
                borderColor: "#cfe0f3",
                background: "#f8fbff",
                position: "sticky",
                left: 0,
                zIndex: 6,
              }}
            >
              <span style={{ fontSize: 11.5, fontWeight: 700, color: "#17324f", marginRight: 4 }}>
                {selectedTaskIds.size} task{selectedTaskIds.size === 1 ? "" : "s"} selected
              </span>
              <button type="button" className="btn-secondary" onClick={() => setBulkMoveOpen(true)} style={{ padding: "5px 10px" }}>
                Move
              </button>
              <button type="button" className="btn-secondary" onClick={() => void bulkAssignSelected()} style={{ padding: "5px 10px" }}>
                Assign
              </button>
              {canAddTasks && (
                <button type="button" className="btn-secondary" onClick={() => void bulkDuplicateSelected()} style={{ padding: "5px 10px" }}>
                  Duplicate
                </button>
              )}
              {project?.wbs_status === "draft" ? (
                <button type="button" className="btn-secondary" onClick={() => void bulkDeleteSelected()} style={{ padding: "5px 10px", color: "var(--danger-text)" }}>
                  Delete
                </button>
              ) : (
                <button type="button" className="btn-secondary" onClick={() => setBulkCancelOpen(true)} style={{ padding: "5px 10px", color: "var(--danger-text)" }}>
                  Cancel
                </button>
              )}
              <button type="button" onClick={clearTaskSelection} style={{ marginLeft: "auto", border: "none", background: "transparent", color: "var(--muted)", cursor: "pointer", fontSize: 11.5 }}>
                Clear selection
              </button>
            </div>
          )}
          {renderMilestonePicker()}
          <div style={{ display: orderedTasks.length === 0 ? "none" : "flex", alignItems: "center", gap: 14, margin: "0 2px 7px", fontSize: 10.5, color: "var(--muted)" }}>
            <span><span className="wbs-required-start">●</span> Required before Start Project</span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><span style={{ width: 10, height: 10, borderRadius: 2, background: "#fff", border: "1px solid #cfd8e3" }} /> Editable</span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><span style={{ width: 10, height: 10, borderRadius: 2, background: "#f3f5f7", border: "1px solid #dfe4ea" }} /> Auto-calculated / read-only</span>
            <span style={{ marginLeft: "auto" }}>Keyboard: Enter adds the next row · Tab moves across fields · Shift+Tab moves back</span>
          </div>
          {/* 2026-10-14 (Sandra): the table scrolls inside its own box so the
              column headers stay visible on long WBS lists. */}
          {/* 2026-10-22 (Sandra): one vertical scroll -- the page. The box only
              scrolls sideways; the header row follows the page (see the
              wbs-float-head effect) so it stays visible on long lists. */}
          <div className="card wbs-scroll-box" style={{ padding: 0, overflowX: "auto", overflowY: "hidden" }}>
            <table
              className="data-table"
              style={{
                // 2.0: an empty project shows just the phase rows, full width, no column headers.
                width: orderedTasks.length === 0 ? "100%" :
                  WBS_GUTTER_WIDTH +
                  wbsVisibleCols.reduce((sum, k) => sum + wbsColWidth(k), 0) +
                  wbsVisibleDateWidths.reduce((sum, w) => sum + w, 0),
                tableLayout: "fixed",
                minWidth: "100%",
              }}
            >
              {/* colgroup drives the actual rendered column widths under
                  table-layout:fixed -- more reliable than per-<th> widths
                  alone given this header spans two rows (rowSpan/colSpan
                  mixed), where browsers can be inconsistent about which
                  row's widths "win". */}
              {orderedTasks.length > 0 && (
              <colgroup>
                <col style={{ width: WBS_GUTTER_WIDTH }} />
                {wbsVisibleCols.map((k) => (
                  <col key={k} style={{ width: wbsColWidth(k) }} />
                ))}
                {wbsVisibleDateWidths.map((w, i) => (
                  <col key={`d${i}`} style={{ width: w }} />
                ))}
              </colgroup>
              )}
              <thead className="wbs-float-head" style={{ position: "relative", zIndex: 6, background: "var(--surface)", boxShadow: "0 1px 0 var(--border)", display: orderedTasks.length === 0 ? "none" : undefined }}>
                <tr>
                  <th
                    rowSpan={2}
                    className="row-gutter-cell"
                    style={{ width: WBS_GUTTER_WIDTH, minWidth: WBS_GUTTER_WIDTH, ...(wbsGutterStickyStyle(false) ?? {}) }}
                  />
                  <ResizableTh colKey="task">Task <span className="wbs-required-start" title="Required before Start Project">●</span></ResizableTh>
                  {colOn("depends_on") && <ResizableTh colKey="depends_on">Depends on</ResizableTh>}
                  {colOn("assignee") && <ResizableTh colKey="assignee">Assignee <span className="wbs-required-start" title="Required on leaf tasks before Start Project">●</span></ResizableTh>}
                  {colOn("status") && <ResizableTh colKey="status" title="Read-only here. Change status from Tasks or the Next step buttons.">Status</ResizableTh>}
                  {colOn("work_type") && <ResizableTh colKey="work_type">Work Type</ResizableTh>}
                  {colOn("output_type") && <ResizableTh colKey="output_type">Output Type <span className="wbs-required-start" title="Required on leaf tasks before Start Project">●</span></ResizableTh>}
                  {colOn("output_count") && <ResizableTh colKey="output_count">Output Count</ResizableTh>}
                  {colOn("effort_hours") && <ResizableTh colKey="effort_hours">Estimated Hours <span className="wbs-required-start" title="Required on leaf tasks before Start Project">●</span></ResizableTh>}
                  {colOn("spent_hrs") && <ResizableTh colKey="spent_hrs">Logged Hours</ResizableTh>}
                  {colOn("effort") && <ResizableTh colKey="effort">Effort</ResizableTh>}
                  {colOn("changes") && (
                    <ResizableTh colKey="changes" title="vs the active Baseline">
                      Changes vs Baseline
                    </ResizableTh>
                  )}
                  {dateOn.slice(0, 3).some(Boolean) && (
                    <th colSpan={dateOn.slice(0, 3).filter(Boolean).length} style={{ textAlign: "center", ...modeColStyle("manual") }} title="Mirrors Capacity-Based until edited, then freezes -- this is what Save always records">
                      Forecasted
                    </th>
                  )}
                  {dateOn.slice(3).some(Boolean) && (
                    <th colSpan={dateOn.slice(3).filter(Boolean).length} style={{ textAlign: "center", ...modeColStyle("full_capacity") }} title="Read-only reference -- edit dates under Forecasted instead">
                      Theoretical
                    </th>
                  )}
                </tr>
                <tr>
                  {dateOn[0] && <th style={{ width: 110, ...modeColStyle("manual") }}>Start</th>}
                  {dateOn[1] && <th style={{ width: 100, ...modeColStyle("manual") }}>End Date</th>}
                  {dateOn[2] && <th style={{ width: 90, ...modeColStyle("manual") }}>Duration (days)</th>}
                  {dateOn[3] && <th style={{ width: 110, ...modeColStyle("full_capacity") }}>Start</th>}
                  {dateOn[4] && <th style={{ width: 100, ...modeColStyle("full_capacity") }}>End Date</th>}
                  {dateOn[5] && <th style={{ width: 90, ...modeColStyle("full_capacity") }}>Duration (days)</th>}
                </tr>
              </thead>
              <tbody>
                {orderedTasks.length === 0 && !isLifecycle && (
                  <tr>
                    <td colSpan={WBS_TOTAL_COLS} style={{ padding: "14px 14px", fontSize: 11.5, color: "var(--muted)" }}>
                      <span style={{ position: "sticky", left: 14 }}>No tasks yet.{canEditWbs && canAddTasks ? " Use Add task to create the first one." : ""}</span>
                    </td>
                  </tr>
                )}
                {wbsShownItems.map((it) => {
                  if (it.kind !== "task") return renderLifecycleRow(it);
                  const t = it.t;
                  const isParent = t.depth === 0 && hasChildren(t.id);
                  const assignee = people.find((p) => p.id === t.assignee_id);
                  const dependsOnIds = dependsOnIdsFor(t.id);
                  const draggedTask = draggedTaskId ? orderedTasks.find((x) => x.id === draggedTaskId) : undefined;
                  const validDropTarget =
                    !!draggedTask && draggedTask.id !== t.id && draggedTask.depth === t.depth && draggedTask.parent_task_id === t.parent_task_id;
                  // Sandra, 2026-07-29: a Done task's fields are frozen
                  // here too, not just its dates (see the computeEntry
                  // Done-lock above) -- during a revision canEditWbs is
                  // true for the whole page, but a completed task
                  // shouldn't still look editable. rowEditable gates
                  // every editable control in this row; the row itself
                  // gets a light gray fill so it visually reads as
                  // locked even while the rest of the table is open.
                  const rowLocked = isLockedStatus(t.status);
                  const rowEditable = canEditWbs && !rowLocked;
                  const glyph = statusGlyph(t.status);
                  return (
                    <tr
                      key={t.id}
                      className={[
                        "wbs-task-row",
                        selectedTaskIds.has(t.id) ? "wbs-selected" : "",
                        dragOverTaskId === t.id && validDropTarget ? "row-drop-target" : "",
                      ].filter(Boolean).join(" ")}
                      style={rowLocked ? { background: "var(--hover-bg)" } : undefined}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (dragOverTaskId !== t.id) setDragOverTaskId(t.id);
                      }}
                      onDragLeave={() => setDragOverTaskId((prev) => (prev === t.id ? null : prev))}
                      onDrop={() => {
                        if (draggedTaskId && validDropTarget && !wbsFiltersActive) reorderTask(draggedTaskId, t.id);
                        setDraggedTaskId(null);
                        setDragOverTaskId(null);
                      }}
                    >
                      {/* Round 18 (2026-07-28): removed the dragged row's
                          own opacity restyle -- DataTable.tsx's proven
                          row-drag (used on Projects & Tasks, where the
                          grip works) never restyles the SOURCE row mid-
                          drag, only the drop target; re-rendering the
                          dragged element's own style while its native
                          drag is in flight is a plausible reason a
                          structurally-identical gutter column still
                          didn't drag on this page. Also: the drop-target
                          highlight now only lights up on a row that's
                          actually a valid target (same depth + same
                          parent -- reorder is siblings-only), so hovering
                          over an invalid target (e.g. a different
                          task's sub-task) no longer looks like a normal
                          drop zone that silently does nothing. */}
                      <td
                        className="row-gutter-cell"
                        onClick={(e) => e.stopPropagation()}
                        style={wbsGutterStickyStyle(true, rowLocked)}
                      >
                        <div className="wbs-row-gutter-controls">
                          {(rowEditable || (canEditWbs && t.status === "Cancelled")) && (
                            <input
                              type="checkbox"
                              className="wbs-row-select"
                              checked={selectedTaskIds.has(t.id)}
                              onChange={() => undefined}
                              onClick={(e) => { e.stopPropagation(); selectTaskWithModifiers(t.id, e); }}
                              aria-label={`Select ${t.name}`}
                              title="Select task · Shift+click to select a range"
                            />
                          )}
                          {rowEditable && !wbsFiltersActive && (
                            <span
                              className="row-grip-btn wbs-row-grip"
                              draggable
                              onDragStart={() => setDraggedTaskId(t.id)}
                              onDragEnd={() => {
                                setDraggedTaskId(null);
                                setDragOverTaskId(null);
                              }}
                              title="Drag to reorder among sibling tasks"
                            >
                              <GripVertical size={13} />
                            </span>
                          )}
                        </div>
                      </td>
                      <td className={rowEditable ? "wbs-editable-cell" : "wbs-readonly-cell"} title={t.name} style={{ overflow: "hidden", ...(wbsColStickyStyle("task", true, rowLocked) ?? {}) }}>
                        <div style={{ paddingLeft: t.depth * 16, fontWeight: t.depth === 0 ? 600 : 400, display: "flex", alignItems: "center", gap: 4 }}>
                          <span title={glyph.title} style={{ display: "inline-flex", flexShrink: 0 }}>
                            <glyph.Icon size={13} color={glyph.color} />
                          </span>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <InlineText
                              value={shortNameInModuleView(t)}
                              editable={rowEditable}
                              bold={t.depth === 0}
                              dataNavId={`task-name-${t.id}`}
                              onCommit={(v) => saveTaskField(t.id, { name: fullNameFromModuleView(t, v) })}
                              onEnter={() => {
                                if (!rowEditable || wbsFiltersActive) return;
                                if (t.depth === 0) {
                                  void addTopLevelTask();
                                } else {
                                  const parent = orderedTasks.find((x) => x.id === t.parent_task_id && x.depth === 0);
                                  if (parent) void addSubtask(parent);
                                }
                              }}
                            />
                          </div>
                          {!!wbsNoteCounts.byTask[t.id] && (
                            <button
                              type="button"
                              tabIndex={-1}
                              onClick={(e) => { e.stopPropagation(); setWbsNotes({ taskId: t.id }); }}
                              title={`${wbsNoteCounts.byTask[t.id]} note${wbsNoteCounts.byTask[t.id] === 1 ? "" : "s"} on this task`}
                              className="note-bubble-btn has-notes"
                            >
                              <MessageCircle size={12} />
                              <span className="note-bubble-count">{wbsNoteCounts.byTask[t.id]}</span>
                            </button>
                          )}
                          <span className="wbs-row-actions">
                          {rowEditable && canAddTasks && t.depth === 0 && subtasksAllowed(t) && (
                            <button
                              className="add-subtask-btn"
                              tabIndex={-1}
                              onClick={() => addSubtask(t)}
                              title="Add sub-task"
                              aria-label="Add sub-task"
                            >
                              <Plus size={14} />
                            </button>
                          )}
                          {(rowEditable || (canEditWbs && t.status === "Cancelled")) && (
                            <button
                              className="add-subtask-btn"
                              tabIndex={-1}
                              onClick={(e) => {
                                const rect = e.currentTarget.getBoundingClientRect();
                                setRowActionsMenu({ taskId: t.id, x: rect.right, y: rect.bottom + 4 });
                              }}
                              title="More actions"
                              aria-label="More task actions"
                            >
                              <MoreHorizontal size={14} />
                            </button>
                          )}
                          </span>
                        </div>
                      </td>
                      {colOn("depends_on") && (
                      <td className={rowEditable ? "wbs-editable-cell" : "wbs-readonly-cell"} style={{ position: "relative", ...(wbsColStickyStyle("depends_on", true, rowLocked) ?? {}) }}>
                        <DependsOnPicker
                          task={t}
                          allTasks={orderedTasks}
                          dependsOnIds={dependsOnIds}
                          isOpen={depPickerOpenFor === t.id}
                          editable={rowEditable}
                          onToggle={() => setDepPickerOpenFor((prev) => (prev === t.id ? null : t.id))}
                          onClose={() => setDepPickerOpenFor(null)}
                          onAdd={(depId) => addDependency(t.id, depId)}
                          onRemove={(depId) => requestRemoveDependency(t.id, depId)}
                        />
                        {/* 2026-09-10: non-blocking dependency warning --
                            cancelling a task never blocks the cancel or
                            the tasks that depend on it, but a PM should
                            see at a glance that a dependency now points at
                            a dead end and probably needs re-linking. Same
                            small-icon-with-title convention as the rest of
                            this row (e.g. the status glyph) rather than a
                            new banner/toast pattern. */}
                        {dependsOnIds.some((depId) => tasks.find((x) => x.id === depId)?.status === "Cancelled") && (
                          <span
                            title="Depends on a cancelled task -- consider re-linking this dependency."
                            style={{ position: "absolute", top: 2, right: 2, display: "inline-flex", color: "var(--danger-text)" }}
                          >
                            <AlertTriangle size={12} />
                          </span>
                        )}
                      </td>
                      )}
                      {colOn("assignee") && (
                      <td className={rowEditable && !isParent && !assigneeLocked ? "wbs-editable-cell" : "wbs-readonly-cell"} style={wbsColStickyStyle("assignee", true, rowLocked)} title={!isParent && assigneeLocked ? assigneeLockedTip : undefined}>
                        {isParent ? (
                          (() => {
                            const { multiple } = parentAssigneeState(t.id);
                            if (multiple) {
                              return (
                                <span
                                  style={{ fontSize: 11.5, color: "var(--muted)", fontStyle: "italic" }}
                                  title="This task's own sub-tasks are assigned to more than one team member -- pick a single Assignee on each sub-task instead."
                                >
                                  Multiple
                                </span>
                              );
                            }
                            return assignee ? (
                              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }} title="Mirrors its sub-tasks -- all currently assigned to the same team member.">
                                <span style={{ width: 8, height: 8, borderRadius: "50%", background: colorForPerson(assignee), flexShrink: 0 }} />
                                {assignee.name}
                              </span>
                            ) : (
                              <span style={{ fontSize: 11.5, color: "var(--muted)" }}>Unassigned</span>
                            );
                          })()
                        ) : (
                          <InlineSelect
                            value={assignee?.name ?? ""}
                            editable={rowEditable && !assigneeLocked}
                            searchable
                            // phase126k: after Start Project an assignee can be changed, never removed.
                            allowEmpty={project?.wbs_status === "draft" || !t.assignee_id}
                            emptyLabel="Unassigned"
                            options={people.map((p) => p.name)}
                            renderReadOnly={(v) =>
                              v ? (
                                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                                  <span
                                    style={{
                                      width: 8,
                                      height: 8,
                                      borderRadius: "50%",
                                      background: colorForPerson(assignee),
                                      flexShrink: 0,
                                    }}
                                  />
                                  {v}
                                </span>
                              ) : (
                                "Unassigned"
                              )
                            }
                            onCommit={(name) => {
                              const p = people.find((pp) => pp.name === name);
                              saveTaskField(t.id, { assignee_id: p?.id ?? null });
                            }}
                          />
                        )}
                      </td>
                      )}
                      {colOn("status") && (
                        <td className="wbs-readonly-cell" style={wbsColStickyStyle("status", true, rowLocked)} title="Read-only here. Change status from Tasks or the Next step buttons.">
                          <span className={`status-pill ${TASK_STATUS_PILL_TONE[t.status ?? "Not Started"] ?? "neutral"}`} style={{ fontSize: 9.5 }}>{t.status ?? "Not Started"}</span>
                        </td>
                      )}
                      {colOn("work_type") && (
                      <td className={rowEditable && !isParent ? "wbs-editable-cell" : "wbs-readonly-cell"} style={wbsColStickyStyle("work_type", true, rowLocked)}>
                        {isParent ? (
                          <span style={{ fontSize: 11.5, color: "var(--muted)" }} title="Not applicable -- a parent task's own Work Type is already represented by its sub-tasks.">
                            N/A
                          </span>
                        ) : (
                          (() => {
                            const currentWt = workTypes.find((w) => w.id === t.work_type_id);
                            // Active work types for the picker, plus the
                            // task's own currently-set Work Type even if it
                            // was since deactivated, so its historical
                            // label doesn't just vanish from the dropdown.
                            const pickable = workTypes.filter((w) => w.is_active || w.id === t.work_type_id);
                            return (
                              <InlineSelect
                                value={currentWt?.name ?? ""}
                                editable={rowEditable}
                            searchable
                                allowEmpty
                                emptyLabel="—"
                                options={pickable.map((w) => w.name)}
                                onCommit={(v) => {
                                  const match = pickable.find((w) => w.name === v);
                                  // 2026-10-04 (Sandra): a Work Type mapped to exactly
                                  // one (active) Output Type fills it in automatically,
                                  // e.g. Training Delivery -> Session. Otherwise the
                                  // Output Type is left as it was.
                                  const onlyOutput = match
                                    ? outputTypes.filter(
                                        (o) => o.is_active && workTypeOutputTypes.some((m) => m.work_type_id === match.id && m.output_type_id === o.id)
                                      )
                                    : [];
                                  // 2026-10-22 (Sandra): an Output Type that doesn't belong to the
                                  // new Work Type is cleared (e.g. QA Record under Learning Design &
                                  // Analysis), so the right one gets picked.
                                  const fits = !t.output_type_id || !match || onlyOutput.length === 0 || onlyOutput.some((o) => o.id === t.output_type_id);
                                  const wtPatch: Partial<TaskRow> = onlyOutput.length === 1 && !isParent
                                    ? { work_type_id: match!.id, output_type_id: onlyOutput[0].id }
                                    : fits
                                      ? { work_type_id: match?.id ?? null }
                                      : { work_type_id: match!.id, output_type_id: null, output_count: null };
                                  if (!fits && onlyOutput.length > 1 && !isParent) {
                                    setOutputPickDlg({ taskId: t.id, wtId: match!.id, wtName: match!.name, options: onlyOutput.map((o) => ({ id: o.id, name: o.name })), choice: "" });
                                    return;
                                  }
                                  // Guard rail: a review / sign-off must say which task it checks.
                                  const isCheck = match && (match.name === QA_WORK_TYPE || match.name === SIGNOFF_WORK_TYPE);
                                  if (isCheck && !isParent && (isLifecycle && isR1Project(project)) && !dependencies.some((d) => d.task_id === t.id)) {
                                    setReviewLinkDlg({ taskId: t.id, patch: wtPatch, kind: match!.name, choice: "" });
                                    return;
                                  }
                                  saveTaskField(t.id, wtPatch);
                                }}
                              />
                            );
                          })()
                        )}
                      </td>
                      )}
                      {colOn("output_type") && (
                      <td className={rowEditable && !isParent && !!t.work_type_id ? "wbs-editable-cell" : "wbs-readonly-cell"} style={wbsColStickyStyle("output_type", true, rowLocked)}>
                        {/* 2026-09-24 (Sandra): parent rows are N/A for Output Type too,
                            same as Work Type / Output Count -- outputs belong to the
                            sub-tasks that produce them. */}
                        {isParent ? (
                          <span style={{ fontSize: 11.5, color: "var(--muted)" }} title="Not applicable -- a parent task's outputs are counted on its sub-tasks.">
                            N/A
                          </span>
                        ) : (() => {
                          const currentOt = outputTypes.find((o) => o.id === t.output_type_id);
                          // Phase 23 (2026-08-25): conditional Output Type --
                          // Sandra: "I want the output be conditional based
                          // on task type." Once a Work Type is mapped to at
                          // least one Output Type, only those (plus the
                          // active-or-already-set rule from before) are
                          // pickable; with no Work Type set, or a Work Type
                          // that has zero mapped rows, every active Output
                          // Type is offered so nothing is ever unpickable.
                          const mappedOutputTypeIds = t.work_type_id
                            ? new Set(workTypeOutputTypes.filter((m) => m.work_type_id === t.work_type_id).map((m) => m.output_type_id))
                            : null;
                          const pickableOt = outputTypes.filter(
                            (o) =>
                              (o.is_active || o.id === t.output_type_id) &&
                              (!mappedOutputTypeIds || mappedOutputTypeIds.size === 0 || mappedOutputTypeIds.has(o.id) || o.id === t.output_type_id)
                          );
                          // Sandra, 2026-08-26: Output Type shouldn't be
                          // pickable at all until a Work Type is chosen
                          // first (leaf tasks only -- parent rows never
                          // carry a Work Type, that's N/A by design, so
                          // they stay open per the "every task gets
                          // Output Type" rule from the original Materials
                          // Output ship).
                          const needsWorkTypeFirst = !t.work_type_id;
                          if (needsWorkTypeFirst) {
                            // 2026-10-04: a quiet disabled field with a tooltip
                            // instead of a click-to-alert dialog.
                            return (
                              <span
                                aria-disabled="true"
                                title={rowEditable ? "Select a Work Type first — Output Type options depend on it." : undefined}
                                style={{
                                  display: "block",
                                  width: "100%",
                                  padding: "3px 4px",
                                  color: "var(--muted)",
                                  opacity: 0.55,
                                  fontSize: 11.5,
                                  cursor: rowEditable ? "not-allowed" : "default",
                                }}
                              >
                                —
                              </span>
                            );
                          }
                          return (
                            <InlineSelect
                              value={currentOt?.name ?? ""}
                              editable={rowEditable}
                            searchable
                              allowEmpty
                              emptyLabel="—"
                              options={pickableOt.map((o) => o.name)}
                              onCommit={(v) => {
                                const match = pickableOt.find((o) => o.name === v);
                                saveTaskField(t.id, { output_type_id: match?.id ?? null });
                              }}
                            />
                          );
                        })()}
                      </td>
                      )}
                      {colOn("output_count") && (
                      <td className={canEditWbs && !isParent && t.status !== "Done" ? "wbs-editable-cell" : "wbs-readonly-cell"} style={wbsColStickyStyle("output_count", true, rowLocked)}>
                        {t.output_type_id && outputTypes.find((o) => o.id === t.output_type_id)?.counts_deliverable === false ? (
                          <span style={{ color: "var(--muted)", fontSize: 11.5 }} title="This Output Type isn't counted as a deliverable (Site Settings), so Output Count is always 0.">0 · not counted</span>
                        ) : (
                        <InlineNumber
                          value={t.output_count}
                          // Sandra, 2026-08-26: "I can't edit output count.
                          // I think it's locked because all tasks are
                          // done." Correct diagnosis -- the DB's own
                          // enforce_done_task_lock trigger only locks
                          // scoping fields (name/hours/effort/work
                          // type/assignee/start date), NOT output_count,
                          // so this was purely a frontend over-lock at the
                          // time.
                          //
                          // 2026-09-22 (Sandra: "make sure output count
                          // can no longer be edited if task status is
                          // marked done") -- REVERSES the above: now that
                          // Done itself is gated behind the completion-
                          // confirm dialog on Projects.tsx (which already
                          // shows/asks about Output Count at that exact
                          // moment, see [[project_capaciq_actual_completion_drives_done_2026_09_22]]),
                          // it's fine -- intended, even -- for Output
                          // Count to lock once Done, same as it locks on
                          // Project Closed or a parent row.
                          editable={canEditWbs && !isParent && t.status !== "Done"}
                          onCommit={(v) => saveTaskField(t.id, { output_count: v })}
                        />
                        )}
                      </td>
                      )}
                      {colOn("effort_hours") && (
                      <td className={rowEditable && !isParent ? "wbs-editable-cell" : "wbs-readonly-cell"} style={wbsColStickyStyle("effort_hours", true, rowLocked)}>
                        <span title={isParent ? "Computed from this task's own sub-tasks (sum of their Estimated Hours)" : undefined}>
                          <InlineNumber
                            value={t.estimated_hours}
                            editable={rowEditable && !isParent}
                            onCommit={(v) => saveTaskField(t.id, { estimated_hours: v })}
                          />
                        </span>
                      </td>
                      )}
                      {colOn("spent_hrs") && (
                      <td className="wbs-readonly-cell" style={{ fontVariantNumeric: "tabular-nums", ...(wbsColStickyStyle("spent_hrs", true, rowLocked) ?? {}) }}>{formatHours(spentHoursFor(t.id))}</td>
                      )}
                      {colOn("effort") && (
                      <td className="wbs-readonly-cell" style={wbsColStickyStyle("effort", true, rowLocked)}>
                        {isParent ? (
                          <span style={{ fontSize: 11.5, color: "var(--muted)" }} title="Not applicable -- a parent task's own effort is already represented by its sub-tasks' own Effort/points, so it doesn't carry a separate value.">
                            N/A
                          </span>
                        ) : (
                          // Phase 12 (2026-08-20): Effort is no longer
                          // independently pickable -- it's always computed
                          // from Scoped Hours by the DB trigger
                          // (derive_task_effort, supabase/phase12_migration.sql),
                          // so this is now a plain read-only chip, same as
                          // the main Tasks page. A "Very Heavy" result gets
                          // a small non-blocking hint suggesting the task
                          // be split up -- purely informational.
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                            {t.effort ? (
                              <span className={`status-pill ${TASK_EFFORT_DEFAULT_TONES[t.effort] ?? "neutral"}`}>{t.effort}</span>
                            ) : (
                              <span style={{ fontSize: 11.5, color: "var(--muted)" }}>—</span>
                            )}
                            {t.effort === "Very Heavy" && (
                              <span title="Very Heavy (over 24 planned effort hours) -- consider breaking this task into smaller sub-tasks.">
                                <AlertTriangle size={12} color="var(--warning-text)" />
                              </span>
                            )}
                          </span>
                        )}
                      </td>
                      )}
                      {colOn("changes") && (
                      <td className="wbs-readonly-cell" style={wbsColStickyStyle("changes", true, rowLocked)}>
                        {(() => {
                          // Sandra, 2026-07-29: "omit the notes column and
                          // just put the values in the changes vs baseline,
                          // following the legend colors in the text" --
                          // merged the old dot-only Changes column and the
                          // separate Notes column into one: each note now
                          // renders as text colored by its own change kind
                          // (same CHANGE_DOT_COLOR palette as the legend),
                          // instead of a row of plain dots plus a second
                          // column repeating the same info as gray text.
                          if (Object.keys(baselineTasksById).length === 0) return <span style={{ color: "var(--muted)" }}>—</span>;
                          const { kinds, notes } = taskBaselineDiff(t, isParent);
                          if (kinds.length === 0) return <span style={{ color: "var(--muted)" }}>No change</span>;
                          return (
                            <span style={{ display: "inline-flex", gap: 8, flexWrap: "wrap" }}>
                              {kinds.map((k, i) => (
                                <span key={`${k}-${i}`} style={{ fontSize: 11.5, fontWeight: 600, color: CHANGE_DOT_COLOR[k] }} title={k.replace(/_/g, " ")}>
                                  {notes[i]}
                                </span>
                              ))}
                            </span>
                          );
                        })()}
                      </td>
                      )}
                      {/* Phase 21: render order matches the reordered
                          header above -- Forecasted, Capacity-Based, Full. */}
                      {pickDateCells(renderModeCells(t, "manual", isParent), dateOn.slice(0, 3))}
                      {/* Capacity-Based column removed 2026-08-26 */}
                      {pickDateCells(renderModeCells(t, "full_capacity", isParent), dateOn.slice(3))}
                    </tr>
                  );
                })}
                {wbsFiltersActive && (
                  <tr>
                    <td colSpan={WBS_TOTAL_COLS} style={{ padding: "9px 12px", fontSize: 11.5, color: "var(--muted)", background: "#fbfdff" }}>
                      <span style={{ position: "sticky", left: 12 }}>
                        {wbsShownItems.some((x) => x.kind === "task") ? "Showing filtered tasks." : "No tasks match these filters."} Clear filters to reorder or add tasks.{" "}
                        <button type="button" onClick={clearWbsFilters} style={{ border: "none", background: "transparent", color: "var(--accent)", fontWeight: 600, cursor: "pointer", padding: 0, fontSize: 11.5, width: "auto" }}>
                          Clear filters
                        </button>
                      </span>
                    </td>
                  </tr>
                )}
                {canEditWbs && canAddTasks && !wbsFiltersActive && !isLifecycle && (
                  <tr>
                    <td colSpan={WBS_TOTAL_COLS} className="add-row-cell">
                      <div className="add-row-trigger" onClick={addTopLevelTask}>
                        <Plus size={12} />
                        New task
                      </div>
                    </td>
                  </tr>
                )}
                {canEditWbs && !canAddTasks && (
                  <tr>
                    <td colSpan={WBS_TOTAL_COLS} style={{ padding: "8px 12px", fontSize: 11.5, color: "var(--muted)" }}>
                      Only the project owner or a Full Access user can add tasks to this project.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {orderedTasks.length === 0 && !isSessionProject && (
            <div className="wbs-guidance" role="note">
              <Info size={15} color="var(--accent)" />
              <span>
                <strong>Tip:</strong> Start with a task in the relevant phase or use a template. You can also add modules later if this is a multi-module project.
              </span>
              <Link to="/knowledge-base?q=WBS" className="wbs-guidance-link">Learn more about planning in Tempo</Link>
            </div>
          )}

          </div>
          {wbsView === "timeline" && (
            <div className="card" style={{ padding: "12px 14px", marginBottom: 4, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <div style={{ fontSize: 14, fontWeight: 750, color: "#17324f" }}>Timeline</div>
              <div style={{ fontSize: 10.5, color: "var(--muted)" }}>Same schedule as the WBS. Change dates in the WBS tab.</div>
              {isLifecycle && (
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", fontSize: 10.5, color: "var(--muted)" }}>
                  {lifecyclePhases
                    .filter((ph) => includedMilestones.some((m) => m.phase_key === ph.key))
                    .map((ph) => (
                      <span key={ph.key} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <span style={{ width: 10, height: 6, borderRadius: 2, background: (PHASE_COLORS[ph.key] ?? PHASE_COLORS.analysis).fg }} />
                        {ph.label}
                      </span>
                    ))}
                </div>
              )}
              <div style={{ marginLeft: "auto", display: "flex", gap: 6, alignItems: "center" }}>
                <span className="wbs-seg-label">Show</span>
                {SCENARIO_ORDER.map((key) => {
                  const on = visibleScenarios.has(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`wbs-chip${on ? " on" : ""}`}
                      style={on ? { borderColor: SCENARIO_COLOR[key] } : undefined}
                      onClick={() =>
                        setVisibleScenarios((prev) => {
                          const next = new Set(prev);
                          if (next.has(key)) next.delete(key);
                          else next.add(key);
                          return next;
                        })
                      }
                    >
                      <span style={{ width: 7, height: 7, borderRadius: "50%", background: on ? SCENARIO_COLOR[key] : "#cbd5e1" }} />
                      {SCENARIO_LABEL[key]}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {wbsView === "timeline" && orderedTasks.length === 0 && (
            <div className="card" style={{ padding: "16px 18px", marginTop: 12, fontSize: 11.5, color: "var(--muted)" }}>
              No schedule yet. Add tasks with a start date and estimated hours in the WBS tab.
            </div>
          )}
          {/* Timeline (Gantt) -- all 3 scenarios stacked (2026-07-28:
              previously just whichever mode was toggled active; Sandra
              asked for all side by side since the scoping table above
              already shows all 3 regardless of toggle). renderGantt(mode)
              below is the same markup as before, just parameterized
              instead of reading `activeMode` directly, called once per
              MODE. Phase 21 (2026-08-24): now filtered by the same
              `visibleScenarios` centralized toggle that filters the
              Utilization snapshot rows -- "select which views he wants
              to see... scenarios and gantt will only show forecasted
              ones." Order comes for free from MODES' own Phase 21
              reorder (Forecasted, Capacity-Based, Full). */}
          {wbsView === "timeline" && MODES.filter((mode) => visibleScenarios.has(MODE_TO_SCENARIO[mode])).map((mode) => {
            const { startDate: ganttStartDate, days: ganttDays, widthPx: ganttWidthPx } = ganttMetricsFor(chainByMode[mode]);
            return (
              <div key={mode} className="card" style={{ padding: 14, marginTop: 12, display: orderedTasks.length === 0 ? "none" : undefined }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
                  <strong style={{ fontSize: 12.5, color: "var(--navy)" }}>Timeline (Gantt) — {MODE_LABEL[mode]}</strong>
                </div>
                {ganttDays.length === 0 ? (
                  <div style={{ fontSize: 12, color: "var(--muted)", padding: "6px 0" }}>
                    No schedule yet -- add a Start date and Estimated hours to at least one task to see the timeline.
                  </div>
                ) : (
                  <div style={{ overflowX: "auto" }}>
                    {/* Sandra, 2026-07-24: "is it ok if we show dependencies via
                        a light broken or thin line just to show relationship?"
                        -- a single SVG overlay (`ganttConnectors()` below)
                        spans the whole header+rows area so an elbow line can be
                        drawn from any predecessor row to any successor row
                        (they're rarely adjacent). This wrapping div is what
                        that overlay is absolutely positioned against; nothing
                        else changed about the header/row markup below, just
                        moved their shared `minWidth` up onto this one wrapper
                        instead of repeating it on every row. Read-only lines
                        only -- NOT the deferred drag-to-create-a-dependency
                        feature, which is a separate, bigger interaction and
                        still not started. */}
                    <div style={{ position: "relative", minWidth: GANTT_NAME_COL_WIDTH + ganttWidthPx }}>
                    <div style={{ display: "flex" }}>
                      <div style={{ width: GANTT_NAME_COL_WIDTH, flexShrink: 0, position: "sticky", left: 0, background: "var(--surface)", zIndex: 1 }} />
                      <div style={{ position: "relative", width: ganttWidthPx, height: 24, flexShrink: 0 }}>
                        {ganttDays.map((d, i) => {
                          const iso = toISO(d);
                          const offDay = !isWorkingDay(d, holidaySet);
                          const isFirstOfMonth = d.getDate() === 1 || i === 0;
                          return (
                            <div
                              key={iso}
                              title={iso}
                              style={{
                                position: "absolute",
                                left: i * GANTT_DAY_WIDTH,
                                top: 0,
                                width: GANTT_DAY_WIDTH,
                                height: "100%",
                                fontSize: 9.5,
                                textAlign: "center",
                                color: offDay ? "var(--muted)" : "var(--text)",
                                background: offDay ? "var(--hover-bg)" : undefined,
                                fontWeight: isFirstOfMonth ? 700 : 400,
                                borderLeft: isFirstOfMonth ? "1px solid var(--border)" : undefined,
                              }}
                            >
                              {String(d.getMonth() + 1).padStart(2, "0")}/{String(d.getDate()).padStart(2, "0")}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                    {orderedTasks.map((t) => {
                      const entry = chainByMode[mode].get(t.id);
                      const isParent = t.depth === 0 && hasChildren(t.id);
                      const assignee = people.find((p) => p.id === t.assignee_id);
                      // 2026-10-14 (Sandra): on new-lifecycle projects the bars use the
                      // phase colour (same as the WBS phase headers); older projects keep
                      // the assignee colour.
                      const ganttPhase = isLifecycle ? taskPhaseById.get(t.depth === 0 ? t.id : t.parent_task_id ?? "") ?? taskPhaseById.get(t.id) ?? null : null;
                      const barColor = ganttPhase && PHASE_COLORS[ganttPhase] ? PHASE_COLORS[ganttPhase].fg : assignee ? colorForPerson(assignee) : UNASSIGNED_BAR_COLOR;
                      return (
                        <div key={t.id} style={{ display: "flex" }}>
                          <div
                            style={{
                              width: GANTT_NAME_COL_WIDTH,
                              flexShrink: 0,
                              position: "sticky",
                              left: 0,
                              background: "var(--surface)",
                              zIndex: 1,
                              fontSize: 11.5,
                              fontWeight: t.depth === 0 ? 600 : 400,
                              paddingLeft: 8 + t.depth * 16,
                              paddingRight: 8,
                              height: 26,
                              display: "flex",
                              alignItems: "center",
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              borderBottom: "1px solid var(--hover-bg)",
                            }}
                            title={assignee ? `${t.name} \u00b7 ${assignee.name}` : t.name}
                          >
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>{t.name}</span>
                            {assignee && (
                              <span
                                style={{
                                  marginLeft: 5,
                                  flexShrink: 0,
                                  fontSize: 10,
                                  fontWeight: 400,
                                  color: "var(--muted)",
                                }}
                              >
                                &middot; {assignee.name}
                              </span>
                            )}
                          </div>
                          <div style={{ position: "relative", width: ganttWidthPx, height: 26, flexShrink: 0, borderBottom: "1px solid var(--hover-bg)" }}>
                            {ganttDays.map((d) => {
                              const iso = toISO(d);
                              if (isWorkingDay(d, holidaySet)) return null;
                              return (
                                <div
                                  key={iso}
                                  style={{
                                    position: "absolute",
                                    left: ganttDayOffsetPx(ganttStartDate, iso),
                                    top: 0,
                                    bottom: 0,
                                    width: GANTT_DAY_WIDTH,
                                    background: "var(--hover-bg)",
                                  }}
                                />
                              );
                            })}
                            {entry ? (
                              <div
                                title={`${t.name} · ${assignee?.name ?? "Unassigned"} · ${formatDate(entry.start)} → ${formatDate(entry.end)}`}
                                style={{
                                  position: "absolute",
                                  left: ganttDayOffsetPx(ganttStartDate, entry.start),
                                  width: ganttBarWidthPx(entry.start, entry.end),
                                  top: isParent ? 9 : 4,
                                  height: isParent ? 8 : 18,
                                  background: barColor,
                                  opacity: isParent ? 0.55 : 1,
                                  borderRadius: 4,
                                  display: "flex",
                                  alignItems: "center",
                                  paddingLeft: 5,
                                  color: "#fff",
                                  fontSize: 9.5,
                                  fontWeight: 600,
                                  whiteSpace: "nowrap",
                                  overflow: "hidden",
                                }}
                              >
                                {!isParent && entry.durationDays}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                    <svg
                      width={GANTT_NAME_COL_WIDTH + ganttWidthPx}
                      height={GANTT_HEADER_HEIGHT + orderedTasks.length * GANTT_ROW_HEIGHT}
                      style={{ position: "absolute", top: 0, left: 0, pointerEvents: "none" }}
                    >
                      {/* Sandra, 2026-07-28: wants the dependency connectors
                          to read as arrows, not bare lines -- two markers
                          (neutral gray / conflict amber, matching each
                          path's own stroke) so the arrowhead color always
                          matches the line it's attached to. */}
                      <defs>
                        <marker id={`gantt-arrow-neutral-${mode}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                          <path d="M0,0 L8,4 L0,8 Z" fill="var(--muted, #8a94a6)" />
                        </marker>
                        <marker id={`gantt-arrow-conflict-${mode}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                          <path d="M0,0 L8,4 L0,8 Z" fill="var(--warning-text, #b45309)" />
                        </marker>
                      </defs>
                      {ganttConnectors(chainByMode[mode], mode, ganttStartDate)}
                    </svg>
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          </div>

      {/* 2026-09-07 (Sandra: "move those fields at the bottom of the WBS
          page"): Actual Project Close Date + Lessons Learned moved down
          here from the Project Details strip/right-under-Description spot
          they originally shipped in (same day, see
          [[project_capaciq_closure_actual_date_signoff_lessons_learned_2026_09_07]])
          -- these are end-of-project reflection fields, filled in once
          work is basically done, so they read better as the last thing on
          the page rather than competing with Name/Owner/Start date up top. */}
      {wbsView === "wbs" && (closureFormOpen || !!pendingClosure || project.wbs_status === "closed") && (
        <section id="project-closure-section" className="card" style={{ padding: 14, marginTop: 12, marginBottom: 12, borderColor: pendingClosure ? "var(--warning-border, #fed7aa)" : "var(--border)" }}>
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: "var(--navy)" }}>Project Closure</div>
              <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 3 }}>
                {project.wbs_status === "closed"
                  ? "Closure details captured for this completed project."
                  : pendingClosure
                    ? "Closure request submitted. These details are now part of the approval request."
                    : "Confirm the actual end date and capture wins / lessons learned, then submit the Project Closure request."}
              </div>
            </div>
            {!pendingClosure && project.wbs_status !== "closed" && (
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="btn-secondary" onClick={() => setClosureFormOpen(false)} disabled={workflowBusy}>
                  Cancel
                </button>
                <button type="button" className="btn-primary" onClick={handleRequestClosure} disabled={workflowBusy}>
                  {workflowBusy ? "Submitting…" : "Submit Project Closure Request"}
                </button>
              </div>
            )}
          </div>
          <div style={{ display: "grid", gap: 12 }}>
                  <div style={{ padding: 12, border: "1px solid var(--border)", borderRadius: 8, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", background: "var(--surface)" }}>
                    <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--navy)" }}>Actual Project End Date:</span>
                    <div className="wbs-field-box" style={fieldBoxStyle(!!project.actual_close_date, 110, !canEditWbs)}>
                      <InlineDate
                        value={project.actual_close_date ?? defaultActualCloseDate()}
                        editable={canEditWbs && !pendingClosure}
                        onCommit={(v) => saveProjectField({ actual_close_date: v })}
                      />
                    </div>
                    {!project.actual_close_date && defaultActualCloseDate() && (
                      <span style={{ fontSize: 11, color: "var(--muted)" }}>Default: latest task completion date -- change it if the work wrapped on a different day</span>
                    )}
                    <span
                      title="When the work on this project actually wrapped -- may be earlier than the Signed Off Date above if approval happens later. Required before requesting closure."
                      style={{ display: "inline-flex", cursor: "help", flexShrink: 0 }}
                    >
                      <Info size={13} style={{ color: "var(--muted)" }} />
                    </span>
                  </div>
            
                  {/* Lessons Learned -- added 2026-09-07 (Sandra: "ask for lesson
                      learned, what worked and what did not work"). Two separate
                      fields (her explicit call over one combined free-text box) so
                      closed projects can be scanned for recurring themes later. Same
                      canEditWbs gate as the rest of this page, required before
                      Closure (see handleRequestClosure/handleDecideClosure's
                      missingProjectFields gate above) -- NOT at Start Project, since
                      there's nothing to reflect on yet that early. Also surfaced on
                      the Report page (BaselineReport.tsx) once a project is closed. */}
                  <div style={{ padding: 12, border: "1px solid var(--border)", borderRadius: 8, display: "flex", gap: 14, flexWrap: "wrap", background: "var(--surface)" }}>
                    <div style={{ flex: "1 1 300px", minWidth: 260 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--navy)", marginBottom: 6 }}>What Worked / Wins:</div>
                      <div className="wbs-field-box" style={fieldBoxStyle(!!project.lessons_learned_worked, undefined, !canEditWbs)}>
                        <InlineTextArea
                          value={project.lessons_learned_worked ?? ""}
                          editable={canEditWbs && !pendingClosure}
                          placeholder="What went well on this project?"
                          onCommit={(v) => saveProjectField({ lessons_learned_worked: v })}
                        />
                      </div>
                    </div>
                    <div style={{ flex: "1 1 300px", minWidth: 260 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--navy)", marginBottom: 6 }}>What Didn’t Work / Lessons Learned:</div>
                      <div className="wbs-field-box" style={fieldBoxStyle(!!project.lessons_learned_not_worked, undefined, !canEditWbs)}>
                        <InlineTextArea
                          value={project.lessons_learned_not_worked ?? ""}
                          editable={canEditWbs && !pendingClosure}
                          placeholder="What would you do differently next time?"
                          onCommit={(v) => saveProjectField({ lessons_learned_not_worked: v })}
                        />
                      </div>
                    </div>
                  </div>
            
            
          </div>
        </section>
      )}

      {/* Design spec item 8 (Sandra, 2026-07-29): bottom status bar --
          mirrors the top banner's status chip but adds forward-looking
          "what's next" copy and the workflow's next actions, so someone
          scrolled to the bottom of a long task list/Gantt doesn't have to
          scroll back up to see what to do next. Deliberately kept
          alongside the top banner rather than replacing it (decision #3
          in [[project_capaciq_wbs_ui_redesign_plan]]). */}
      <div
        className="card"
        style={{
          marginTop: 12,
          padding: "12px 14px",
          display: "flex",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
          background: wbsMeta.bg,
          borderColor: wbsMeta.border,
        }}
      >
        <span style={{ fontSize: 12, fontWeight: 700, color: wbsMeta.color }}>{stageLabel}</span>
        <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
          {project.wbs_status === "draft" && !pendingBaselineRequest && !declinedBaselineRequest && "Start Project once scoping is final to start tracking against it."}
          {project.wbs_status === "draft" && !!pendingBaselineRequest && "Waiting on an approver to lock this in as the Baseline."}
          {project.wbs_status === "draft" && !pendingBaselineRequest && !!declinedBaselineRequest && wbsMeta.hint}
          {isOperationalStarted && (isSessionProject ? "Ongoing Training Delivery project -- trainers add their own sessions here with Add Session. No baseline variance is tracked; close it at the end of the quarter." : "Ongoing container -- add tasks as requests come in. Tasks keep due dates, Overdue and extension requests; no baseline variance is tracked at project level. Close it at the end of the period.")}
          {!isOperationalStarted && project.wbs_status === "baseline_locked" && "This is the official commitment. You can keep editing -- close the project once work is complete."}
          {!isOperationalStarted && project.wbs_status === "changed_after_baseline" &&
            (REBASELINE_ENABLED
              ? `This plan differs from Baseline V${activeBaseline?.version_number ?? 1}, and variance is measured against it. If scope, priority or resourcing changed for good, the owner can request a re-baseline. Close the project once work is complete.`
              : "This plan differs from the original baseline. Baselines are locked once by design -- variance tracking measures against the original. Close the project once work is complete.")}
          {project.wbs_status === "revision_in_progress" && "This project has a legacy revision in progress -- view the audit trail for its history."}
          {project.wbs_status === "closed" && "Final Scope is locked. View the audit trail for a full history of every change."}
        </span>
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
          {project.wbs_status !== "draft" && (
            <button className="btn-secondary" onClick={() => navigate(`/projects/${project.id}/audit-trail`)}>
              View Audit Trail
            </button>
          )}
          {/* Close Project moved into the top banner's Actions menu
              (2026-08-27, Sandra: "add an action button instead and from
              there pick Re-Baseline and Close project") -- same
              handleRequestClosure handler, same visibility condition,
              just no longer duplicated as its own button down here. */}
        </div>
      </div>
          </div>
    </div>
  );
}

// "Depends on" picker -- a lightweight multi-select popover, built local to
// this file since no shared multi-select component exists yet elsewhere in
// the app (InlineSelect is single-value only). Round 1 of task dependencies
// (2026-07-24): Finish-to-Start only, same-project only, set via this
// dropdown -- drag-linking directly on the Gantt chart is a deferred
// follow-up, not built here. Selecting a predecessor does NOT lock or
// compute this task's own Start date; it only feeds the conflict-warning
// check back in the parent (dependencyConflict), since Sandra chose to
// keep Start freely editable rather than making it computed like a
// parent-task rollup.
//
// Round 12 fix (Sandra: "the dependency list is hidden. Unable to see the
// rest of the list. Scroll is not working either"): the popover used to be
// `position: absolute` inside this cell's own `<td>`, which sits inside the
// table's `overflowX: auto` wrapper card -- any ancestor with `overflow`
// set clips an absolutely-positioned descendant to its own box once the
// popover would otherwise extend past it (same class of bug already
// documented once before for a different table, see
// [[feedback_table_cell_popover_clipping]]). Fixed by portaling the
// popover straight to `document.body` with `position: fixed`, positioned
// from the trigger button's own `getBoundingClientRect()` at open time --
// nothing about it lives inside the table's DOM subtree anymore, so no
// ancestor's overflow/clipping rule can touch it. Also flips to render
// ABOVE the button instead of below when there isn't enough room left in
// the viewport underneath it.
// Phase 3 (2026-07-28): generalized "Compare with Baseline" -- unlike
// BaselineReport.tsx (which only ever compares against the FINAL close-out
// snapshot), this can be opened at any point once a baseline exists, and
// diffs the active Baseline (project_baselines, is_active = true) against
// whatever is live on screen right now (passed in as `liveTasks`, the same
// snapshot shape the lock/apply/decide RPCs persist -- see
// buildTaskSnapshotPayload above).
interface BaselineTaskSnapshot {
  task_id: string;
  name: string;
  estimated_hours: number | null;
}
interface LiveTaskSnapshot {
  task_id: string;
  name: string;
  estimated_hours: number | null;
  parent_task_id: string | null;
  status?: string | null;
}
function CompareWithBaselinePanel({ projectId, liveTasks }: { projectId: string; liveTasks: LiveTaskSnapshot[] }) {
  const [baseline, setBaseline] = useState<{ version_number: number; total_est_hours: number; task_count: number; captured_at: string } | null>(null);
  const [baselineTasks, setBaselineTasks] = useState<BaselineTaskSnapshot[]>([]);
  // Sandra, 2026-07-29: "Overall Variance" was hardcoding the Current Plan
  // label as baseline.version_number + 1 -- always "V2" no matter how many
  // revisions had actually been applied since that baseline was locked
  // (she was on Revision 5 but the panel still said "Current Plan V2").
  // Fix: count APPLIED revisions whose applied_at is after this baseline's
  // captured_at, and add that count on top of the baseline version instead
  // of always assuming exactly one change.
  const [appliedSinceBaseline, setAppliedSinceBaseline] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      const { data: bl } = await supabase
        .from("project_baselines")
        .select("id,version_number,total_est_hours,task_count,captured_at")
        .eq("project_id", projectId)
        .eq("is_active", true)
        .maybeSingle();
      if (!active) return;
      if (bl) {
        const baselineRow = bl as { id: string; version_number: number; total_est_hours: number; task_count: number; captured_at: string };
        setBaseline(baselineRow);
        const [{ data: blt }, { data: appliedRevs }] = await Promise.all([
          supabase.from("project_baseline_tasks").select("task_id,name,estimated_hours").eq("baseline_id", baselineRow.id),
          supabase
            .from("project_revisions")
            .select("id")
            .eq("project_id", projectId)
            .eq("status", "applied")
            .gt("applied_at", baselineRow.captured_at),
        ]);
        if (active) {
          setBaselineTasks((blt as BaselineTaskSnapshot[]) ?? []);
          setAppliedSinceBaseline((appliedRevs ?? []).length);
        }
      } else {
        setBaseline(null);
        setBaselineTasks([]);
        setAppliedSinceBaseline(0);
      }
      if (active) setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [projectId]);

  // Cancelled tasks are excluded from both totals below -- Sandra, 2026-09-10:
  // cancelling is meant to read exactly like the task was removed from scope
  // for baseline-comparison purposes (same net effect as deleting it would
  // have), even though the row itself stays visible elsewhere in the WBS for
  // audit/history. Without this exclusion, a cancelled task's frozen
  // estimated_hours kept counting toward "Current Plan" hours/task-count
  // forever, so cancelling a task never moved either variance number --
  // silently hiding real descoping from the Overall Variance panel.
  const activeLiveTasks = liveTasks.filter((t) => t.status !== "Cancelled");
  const liveTotalHours = activeLiveTasks.filter((t) => !t.parent_task_id).reduce((sum, t) => sum + (t.estimated_hours ?? 0), 0);
  const liveTaskCount = activeLiveTasks.length;

  const baselineIds = new Set(baselineTasks.map((t) => t.task_id));
  const liveIds = new Set(liveTasks.map((t) => t.task_id));
  const added = liveTasks.filter((t) => !baselineIds.has(t.task_id));
  const removed = baselineTasks.filter((t) => !liveIds.has(t.task_id));
  const changed = liveTasks
    .filter((t) => baselineIds.has(t.task_id))
    .map((t) => ({ live: t, base: baselineTasks.find((b) => b.task_id === t.task_id)! }))
    .filter(({ live, base }) => (live.estimated_hours ?? 0) !== (base.estimated_hours ?? 0));

  const hoursVariance = baseline ? liveTotalHours - baseline.total_est_hours : 0;
  const taskVariance = baseline ? liveTaskCount - baseline.task_count : 0;
  const currentPlanLabel = baseline ? `Current Plan V${baseline.version_number + appliedSinceBaseline}` : "Current Plan";

  function varianceCell(delta: number, suffix: string) {
    if (delta === 0) return <span style={{ color: "var(--muted)" }}>No variance</span>;
    return (
      <span style={{ color: "var(--warning-text, #b45309)", fontWeight: 600 }}>
        {delta > 0 ? "+" : ""}
        {delta}
        {suffix}
      </span>
    );
  }

  return (
    // Design spec item 5 (Sandra, 2026-07-29): renamed from "Compare with
    // Baseline" to "Overall Variance", restyled from stat-pair blocks to
    // the reference's more literal Metric/Baseline/Current-Plan/Variance
    // table layout. Same underlying data/logic (Phase 3's baseline vs
    // live-tasks diff) -- this is a presentation change only, per decision
    // #2 in [[project_capaciq_wbs_ui_redesign_plan]] (full per-field diff
    // depth stays deferred; this is still the aggregate-only comparison).
    <div className="card" style={{ padding: 14 }}>
      <strong style={{ fontSize: 12.5, color: "var(--navy)" }}>Overall Variance</strong>
      {loading ? (
        <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 6 }}>Loading…</div>
      ) : !baseline ? (
        <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 6 }}>No baseline locked yet.</div>
      ) : (
        <>
          <table style={{ width: "100%", marginTop: 8, fontSize: 12 }}>
            <thead>
              <tr>
                <th style={{ textAlign: "left", padding: "4px 6px", color: "var(--muted)", fontSize: 11, fontWeight: 600 }}>Metric</th>
                <th style={{ textAlign: "left", padding: "4px 6px", color: "var(--muted)", fontSize: 11, fontWeight: 600 }}>Baseline V{baseline.version_number}</th>
                <th style={{ textAlign: "left", padding: "4px 6px", color: "var(--muted)", fontSize: 11, fontWeight: 600 }}>{currentPlanLabel}</th>
                <th style={{ textAlign: "left", padding: "4px 6px", color: "var(--muted)", fontSize: 11, fontWeight: 600 }}>Variance</th>
              </tr>
            </thead>
            <tbody>
              <tr style={{ borderTop: "1px solid var(--border)" }}>
                <td style={{ padding: "5px 6px" }}>Est. hours</td>
                <td style={{ padding: "5px 6px" }}>{baseline.total_est_hours}h</td>
                <td style={{ padding: "5px 6px" }}>{liveTotalHours}h</td>
                <td style={{ padding: "5px 6px" }}>{varianceCell(hoursVariance, "h")}</td>
              </tr>
              <tr style={{ borderTop: "1px solid var(--border)" }}>
                <td style={{ padding: "5px 6px" }}>Task count</td>
                <td style={{ padding: "5px 6px" }}>{baseline.task_count}</td>
                <td style={{ padding: "5px 6px" }}>{liveTaskCount}</td>
                <td style={{ padding: "5px 6px" }}>{varianceCell(taskVariance, "")}</td>
              </tr>
            </tbody>
          </table>
          {/* Sandra, 2026-07-29 follow-up: removed the per-task
              added/removed/changed detail list that used to sit below
              this table -- redundant now that the task list's own
              Changes vs Baseline + Notes columns show the same
              per-task detail directly. */}
        </>
      )}
    </div>
  );
}

// Round 2 of the WBS UI redesign (Sandra, 2026-07-29): consolidates the
// header's growing button row (Start Revision/Re-baseline/Revision
// History/Compare with Baseline) into one "Actions" dropdown, leaving
// just the single primary CTA (Lock Baseline / Close Project / Apply
// Revision, whichever applies to the current status) visible directly.
// Same portal-to-document.body pattern as DependsOnPicker below, since a
// locally `absolute` popover risks the same table/card clipping issue
// noted in [[feedback_table_cell_popover_clipping]].
function ActionsMenu({ items }: { items: { label: string; onClick: () => void; disabled?: boolean }[] }) {
  const [isOpen, setIsOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const MENU_WIDTH = 200;

  if (items.length === 0) return null;

  function handleToggle() {
    if (!isOpen && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      const left = Math.max(4, Math.min(rect.right - MENU_WIDTH, document.documentElement.clientWidth - MENU_WIDTH - 4));
      setPos({ top: rect.bottom + 4, left });
    }
    setIsOpen((v) => !v);
  }

  return (
    <div style={{ position: "relative" }}>
      <button ref={btnRef} className="btn-secondary" onClick={handleToggle}>
        Actions <ChevronDown size={14} />
      </button>
      {isOpen &&
        pos &&
        createPortal(
          <>
            <div style={{ position: "fixed", inset: 0, zIndex: 1000 }} onClick={() => setIsOpen(false)} />
            <div
              className="card"
              style={{
                position: "fixed",
                top: pos.top,
                left: pos.left,
                width: MENU_WIDTH,
                padding: 4,
                zIndex: 1001,
                boxShadow: "0 4px 14px rgba(0,0,0,0.18)",
              }}
            >
              {items.map((it) => (
                <button
                  key={it.label}
                  disabled={it.disabled}
                  onClick={() => {
                    setIsOpen(false);
                    it.onClick();
                  }}
                  style={{
                    display: "block",
                    width: "100%",
                    textAlign: "left",
                    background: "transparent",
                    border: "none",
                    padding: "7px 10px",
                    fontSize: 12,
                    borderRadius: 6,
                    cursor: it.disabled ? "default" : "pointer",
                    color: it.disabled ? "var(--muted)" : "var(--text)",
                  }}
                  onMouseEnter={(e) => {
                    if (!it.disabled) e.currentTarget.style.background = "var(--hover-bg)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "transparent";
                  }}
                >
                  {it.label}
                </button>
              ))}
            </div>
          </>,
          document.body
        )}
    </div>
  );
}

function DependsOnPicker({
  task,
  allTasks,
  dependsOnIds,
  isOpen,
  editable = true,
  onToggle,
  onClose,
  onAdd,
  onRemove,
}: {
  task: TaskRow & { depth: number };
  allTasks: (TaskRow & { depth: number })[];
  dependsOnIds: string[];
  isOpen: boolean;
  editable?: boolean;
  onToggle: () => void;
  onClose: () => void;
  onAdd: (depId: string) => void;
  onRemove: (depId: string) => void;
}) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; openUp: boolean } | null>(null);
  const [query, setQuery] = useState("");
  // Scheduling-engine audit (2026-08-31), Fix 2: never offer a task's own
  // parent or its own sub-tasks as dependency candidates. A parent's dates
  // are DERIVED from its children (the rollup effect owns those columns),
  // so a parent<->child "Depends on" link made that effect and the
  // dependency auto-pilot effect overwrite each other every commit, which
  // React reports as "Maximum update depth exceeded" -- a hard page hang.
  // (addDependency refuses the same pair server-side of the UI, in case
  // one already exists in the data.)
  const candidates = allTasks.filter((t) => t.id !== task.id && t.id !== task.parent_task_id && t.parent_task_id !== task.id);
  const visibleCandidates = candidates.filter((t) => !query.trim() || t.name.toLowerCase().includes(query.trim().toLowerCase()));
  const selectedNames = dependsOnIds
    .map((id) => allTasks.find((t) => t.id === id)?.name)
    .filter((n): n is string => !!n);

  const PANEL_WIDTH = 240;
  const PANEL_MAX_HEIGHT = 260;

  function handleToggle() {
    if (!isOpen && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      const roomBelow = window.innerHeight - rect.bottom;
      const openUp = roomBelow < PANEL_MAX_HEIGHT && rect.top > roomBelow;
      setPos({
        top: openUp ? rect.top - 4 : rect.bottom + 4,
        left: Math.min(rect.left, window.innerWidth - PANEL_WIDTH - 8),
        openUp,
      });
    }
    if (!isOpen) setQuery("");
    onToggle();
  }

  return (
    <div style={{ position: "relative" }}>
      <button
        ref={btnRef}
        type="button"
        disabled={!editable}
        onClick={editable ? handleToggle : undefined}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 5,
          width: "100%",
          textAlign: "left",
          background: "transparent",
          border: "none",
          cursor: editable ? "pointer" : "default",
          padding: "3px 4px",
          borderRadius: 4,
          fontSize: 11.5,
          color: selectedNames.length ? "var(--text)" : "var(--muted)",
        }}
        title={editable ? (selectedNames.length ? selectedNames.join(", ") : "No dependencies -- click to add") : selectedNames.join(", ") || undefined}
      >
        <Link2 size={12} style={{ flexShrink: 0, color: "var(--muted)" }} />
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {selectedNames.length ? selectedNames.join(", ") : "None"}
        </span>
      </button>

      {editable &&
        isOpen &&
        pos &&
        createPortal(
          <>
            {/* Transparent click-outside-to-close backdrop, same trick used
                elsewhere for lightweight popovers in this app rather than a
                document-level event listener. */}
            <div style={{ position: "fixed", inset: 0, zIndex: 1000 }} onClick={onClose} />
            <div
              className="card"
              style={{
                position: "fixed",
                top: pos.openUp ? undefined : pos.top,
                bottom: pos.openUp ? window.innerHeight - pos.top : undefined,
                left: pos.left,
                width: PANEL_WIDTH,
                maxHeight: PANEL_MAX_HEIGHT,
                overflowY: "auto",
                zIndex: 1001,
                padding: 6,
                boxShadow: "0 4px 14px rgba(0,0,0,0.18)",
              }}
            >
              <div style={{ padding: "2px 2px 6px" }}>
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search tasks..."
                  style={{ width: "100%", padding: "6px 8px", fontSize: 11.5, border: "1px solid var(--border)", borderRadius: 5, outline: "none" }}
                />
              </div>
              {candidates.length === 0 && <div style={{ fontSize: 11.5, color: "var(--muted)", padding: 4 }}>No other tasks yet.</div>}
              {candidates.length > 0 && visibleCandidates.length === 0 && <div style={{ fontSize: 11.5, color: "var(--muted)", padding: 4 }}>No matching tasks.</div>}
              {visibleCandidates.map((c) => {
                const checked = dependsOnIds.includes(c.id);
                return (
                  <label
                    key={c.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "4px 4px",
                      fontSize: 11.5,
                      cursor: "pointer",
                      borderRadius: 3,
                    }}
                  >
                    <input type="checkbox" checked={checked} onChange={() => (checked ? onRemove(c.id) : onAdd(c.id))} />
                    <span style={{ paddingLeft: c.depth * 10, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.name}</span>
                  </label>
                );
              })}
            </div>
          </>,
          document.body
        )}
    </div>
  );
}

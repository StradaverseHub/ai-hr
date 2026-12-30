// OneHR CSF port, C1d (piece 10x): the coordinator's date planner, source_module_dates whole. Source: OneHR @ rev-a, source_module_dates (310 lines): bind (the TS port has
// no app module to bind: the platform is handed in), step_words / step_name, replan_flags 89, _flag_words, _row, planner_view 126, _parse, _order_problems, save_plan_dates 200, _is_passed,
// _unshown_posted, _other_coordinator_ids, step_name_any, _tell_other_coordinators; constants UNIT_SHOWN, GROUP_SHOWN, SIGNOFF_LIMITS, _RSQ.
// Rules kept from S: the coordinator sets every milestone; per unit five dates (fewer by kind), per group sign-off and EXCO; "units" / "single" / "none" decide which rows show;
// a passed date (before today MYT) is locked and a new date may not be in the past; the order is checked wherever a CHANGED date is one of the two compared; an absent field is unchanged, an
// empty one is refused; only a step the unit's kind shows may be posted; a group date moved tells the group's OTHER coordinators, once each, in waves; flags are worked out on read, never stored;
// a save is one transaction (the caller commits) that writes NOTHING when it refuses. Seams (the platform and the other pieces own them, so the test scripts them, logged the same way on both
// sides): the scope's coordinates, month_dates / month_dates_group / signoff_kind / coord_mode_units (source_module), log_activity, event_audit, pending_dates_moved, build_mail, queue_mail, the wave rules and clock.
// The SQL writers (csf_unit_dates, csf_group_dates upserts) are the store's.
import { Refuse, dshort } from "./csf-checkin-pure";
import type { Row } from "./csf-checkin-view";
import { PyDate, PyError, pyStr, truthy, type Dict } from "./csf-py";
import { pyStrip } from "./csf-pytext";
import { DATES_KIND } from "./csf-review-mail";
import { GROUP_STEPS, type MonthDates, UNIT_STEPS, type WaveRules, monthName, unitName } from "./csf-review-notify";

export type Kind = "none" | "single" | "units";
/** source_module_admin:71 */
export const MIN_FY = 2020;
export const MAX_FY = 2040;
/** source_module:60 */
export const CSF_SIDE_PATH = "/dashboard?view=csf";
const RSQ = "’";   // _RSQ

export const UNIT_SHOWN: Record<Kind, readonly string[]> = {
  units: ["drop_on", "owners_by", "send_on", "review_on", "mmm_on"],
  none: ["drop_on", "owners_by", "send_on", "review_on", "mmm_on"],
  single: ["drop_on", "owners_by", "send_on", "mmm_on"],
};
export const GROUP_SHOWN: Record<Kind, readonly string[]> = { units: ["signoff_on", "exco_on"], single: ["signoff_on", "exco_on"], none: ["exco_on"] };
/** The step a group's sign-off date limits: a "units" unit's BU CEO review, a "single" unit's send. */
export const SIGNOFF_LIMITS: Partial<Record<Kind, string>> = { units: "review_on", single: "send_on" };

export interface DatesStore {
  /** db.in_transaction */
  inTransaction(): boolean;
  /** db.execute("BEGIN IMMEDIATE") */
  begin(): void;
  /** INSERT INTO csf_unit_dates(business_group, company, fy, month, <cols>, set_by, set_at) VALUES (?,?,?,?,<?..>,?, datetime('now')) ON CONFLICT(business_group, company, fy, month)
   *  DO UPDATE SET <col=excluded.col..>, set_by=excluded.set_by, set_at=excluded.set_at; `cols` is [column, ISO date] in step order. */
  upsertUnitDates(bg: unknown, company: unknown, fy: unknown, month: number, cols: ReadonlyArray<readonly [string, string]>, setBy: unknown): void;
  /** The same for csf_group_dates(business_group, fy, month, ...) ON CONFLICT(business_group, fy, month). */
  upsertGroupDates(bg: unknown, fy: unknown, month: number, cols: ReadonlyArray<readonly [string, string]>, setBy: unknown): void;
  /** SELECT * FROM users WHERE id=? */
  userRow(id: unknown): Row | null;
}

export interface DatesPlatform {
  displayCompany(bg: unknown, company: unknown): string | null;
  displayBg(bg: unknown): string | null;
  /** A.email_wave_rules() */
  waveRules(): WaveRules;
  /** A._utc_now() */
  utcNow(): Date;
  /** A._email_wave_at(i, rules, start) */
  emailWaveAt(i: number, rules: WaveRules, start: Date): string | null;
}

export interface DatesDeps {
  /** C.csf_scope(u, db).coordinates(bg, company) */
  coordinates(u: Row, bg: unknown, company: unknown): boolean;
  /** C.month_dates(db, bg, company, fy, month): null when csf_periods has no such month (it reads the tables again on every call) */
  monthDates(bg: unknown, company: unknown, fy: unknown, month: number): MonthDates | null;
  /** C.month_dates_group(db, bg, fy, month): the group's units' dates */
  monthDatesGroup(bg: unknown, fy: unknown, month: number): Map<string, MonthDates>;
  /** C.signoff_kind(db, bg, company) */
  signoffKind(bg: unknown, company: unknown): Kind;
  /** C.coord_mode_units(db): {unitKey(bg, company): [coordinator ids]} (the key is csf-checkin-work's unitKey, a JSON [bg, company]) */
  coordModeUnits(): Map<string, unknown[]>;
  /** C.log_activity(db, plan_id, fy, month, kind, role, actor_id, detail=): the new row's id */
  logActivity(planId: unknown, fy: unknown, month: number, kind: string, role: string, actorId: unknown, detail: string): number;
  /** DE.event_audit(db, u, action, plan, [(label, field, old, new)]) */
  eventAudit(u: Row, action: string, plan: Row, changes: Array<readonly [string, string, unknown, unknown]>): void;
  /** RV.pending_dates_moved(db) */
  pendingDatesMoved(): void;
  /** RV.build_mail(db, key, user, vals, path, fy=): [subject, html] */
  buildMail(key: string, user: Row, vals: Dict, path: string, fy: unknown): [string, string];
  /** RV.queue_mail(db, kind, user, subject, body, detail, actor_id, send_after, batch): the outbox id, or null when nothing was queued */
  queueMail(kind: string, user: Row, subject: string, body: string, detail: string, actorId: unknown, sendAfter: string | null, batch: string): number | null;
}

export interface DatesCtx { store: DatesStore; platform: DatesPlatform; deps: DatesDeps }

/** step_words: [name, what it is] of a step for a kind, in the page's words. KeyError for a key that is no step. */
export function stepWords(key: string, kind: string): [string, string] {
  if (key === "drop_on") return ["Drop in the report", `You load the month${RSQ}s figures`];
  if (key === "owners_by") return ["Owners answer by", "Each ask starts with this date. You can change it when you ask"];
  if (key === "send_on") return ["Verify and send", `You send to your ${kind === "single" ? "BG CEO" : "BU CEO"}`];
  if (key === "review_on") return ["BU CEO review", "Your BU CEO approves, or sends KPIs back to you"];
  if (key === "mmm_on") return ["Management meeting", kind === "single" ? "Reads the report you sent" : `Reads the BU CEO${RSQ}s approved report`];
  if (key === "signoff_on") {
    if (kind === "single") return ["BG CEO review and sign-off", "Approves, or sends KPIs back to you"];
    return ["BG CEO sign-off", "Unit by unit. Can send a KPI back to its BU CEO"];
  }
  if (key === "exco_on") {
    const what: Record<string, string> = { units: "Copies go out as each unit is signed off", single: "Copies go out on sign-off", none: `Copies go out on your BU CEO${RSQ}s approval` };
    if (!Object.hasOwn(what, kind)) throw new PyError("KeyError", kind);
    return ["Group committee", what[kind]!];
  }
  throw new PyError("KeyError", key);
}

export const stepName = (key: string, kind: string): string => stepWords(key, kind)[0];
const day = (iso: unknown): string => dshort(iso);
const lt = (a: unknown, b: unknown): boolean => String(a) < String(b);   // ISO text compares as text in S
const gt = (a: unknown, b: unknown): boolean => String(a) > String(b);

function shown(kind: string, table: Record<string, readonly string[]>): readonly string[] {
  if (!Object.hasOwn(table, kind)) throw new PyError("KeyError", kind);
  return table[kind]!;
}

/** replan_flags: the step keys of ONE unit's month that now fall after the group's dates, in the unit's step order. [] when nothing is out of order or the month has no calendar row. Reads only. */
export function replanFlags(ctx: DatesCtx, bg: unknown, company: unknown, fy: unknown, month: number, kind: Kind | null = null, md: MonthDates | null = null): string[] {
  const k: Kind = kind !== null && truthy(kind) ? kind : ctx.deps.signoffKind(bg, company);
  const m = md !== null && truthy(md) ? md : ctx.deps.monthDates(bg, company, fy, month);
  if (m === null) return [];
  const limited = SIGNOFF_LIMITS[k];
  const out: string[] = [];
  for (const key of shown(k, UNIT_SHOWN)) {
    if ((key === limited && gt(m[key], m.signoff_on)) || gt(m[key], m.exco_on)) out.push(key);
  }
  return out;
}

function flagWords(key: string, md: MonthDates, kind: Kind): string {
  const parts: string[] = [];
  if (key === SIGNOFF_LIMITS[kind] && gt(md[key], md.signoff_on)) parts.push(`falls after the ${stepName("signoff_on", kind)} (${day(md.signoff_on)})`);
  if (gt(md[key], md.exco_on)) parts.push(`falls after Group committee (${day(md.exco_on)})`);
  return parts.length ? `This ${parts.join(" and ")}. Plan it again.` : "";
}

export interface PlannerRow { key: string; name: string; what: string; iso: unknown; day: string; locked: boolean; locked_words: string; flagged: boolean; flag: string; from_plan: boolean }

function row(key: string, kind: Kind, md: MonthDates, iso: string, flaggedWords = ""): PlannerRow {
  const [name, what] = stepWords(key, kind);
  const d = md[key];
  const locked = lt(d, iso);
  return { key, name, what, iso: d, day: day(d), locked, locked_words: locked ? `Passed on ${day(d)}, so it is locked.` : "", flagged: truthy(flaggedWords), flag: flaggedWords, from_plan: md.source[key] === "plan" };
}

/** planner_view: what the planner dialog needs for one unit's month; null when csf_periods has no such month. Reads only. */
export function plannerView(ctx: DatesCtx, plan: Row, month: number, iso: string): Dict | null {
  const { deps, platform } = ctx;
  const bg = plan.business_group, co = plan.company, fy = plan.fy;
  const md = deps.monthDates(bg, co, fy, month);
  if (md === null) return null;
  const kind = deps.signoffKind(bg, co);
  const flags = replanFlags(ctx, bg, co, fy, month, kind, md);
  const mname = monthName(month);
  const grp = platform.displayBg(bg);
  const grpS = pyStr(grp);
  const nUnits = deps.monthDatesGroup(bg, fy, month).size || 1;
  const unitRows = shown(kind, UNIT_SHOWN).map((k) => row(k, kind, md, iso, flags.includes(k) ? flagWords(k, md, kind) : ""));
  const groupRows = shown(kind, GROUP_SHOWN).map((k) => row(k, kind, md, iso));
  let gHead: string, gSub: string;
  if (kind === "none") {
    gHead = `The business group${RSQ}s dates`;
    gSub = "One set for every unit in the group.";
  } else if (kind === "single") {
    gHead = `${grpS}${RSQ}s dates`;
    gSub = "You set these for the business group.";
  } else {
    gHead = `${grpS}${RSQ}s dates`;
    gSub = nUnits > 1 ? `One set for all ${nUnits} units. Any ${grpS} coordinator can change them, and the others are told.`
      : `One set for the group${RSQ}s unit. Any ${grpS} coordinator can change them, and the others are told.`;
  }
  return {
    kind, fy, month, mname, today: iso, unit: unitName(platform, plan), group: grp, url: `/csf/coordinator/${String(plan.id)}/${String(fy)}/${month}/dates`,
    title: `Plan ${mname}${RSQ}s dates`, save: `Save ${mname}${RSQ}s dates`,
    intro: `Set the date for each step. Until you save, the CSF admin${RSQ}s dates stand. Everyone sees your dates on their own steps.`,
    unit_rows: unitRows, group_head: gHead, group_sub: gSub, group_rows: groupRows, flag_n: flags.length, flag_title: flags.length ? `${flags.length} of your dates need a new plan` : "",
  };
}

/** _parse: the posted date of `key`: null when the field is absent (unchanged), the ISO text when valid; Refuse for an empty or unreadable one. */
export function parseDate(form: Dict, key: string, kind: Kind): string | null {
  if (!Object.hasOwn(form, key)) return null;
  const v = form[key];
  const raw = pyStrip(truthy(v) ? String(v) : "");
  const name = stepName(key, kind);
  if (!raw) throw new Refuse(`${name}: pick a date. Leave a date alone to keep it, but an empty one is not a date.`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new Refuse(`${name}: that is not a date.`);
  let d: PyDate;
  try {
    d = PyDate.fromIso(raw);
  } catch {
    throw new Refuse(`${name}: that is not a date.`);
  }
  if (!(MIN_FY <= d.y && d.y <= MAX_FY + 1)) throw new Refuse(`${name}: ${raw} is too far from this year.`);
  return raw;
}

/** _order_problems: the sentences naming every pair of dates out of order in `neu` (the dates that would stand), among the pairs that include a changed step. */
export function orderProblems(neu: Record<string, string>, changed: ReadonlySet<string>, kind: Kind): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const need = (a: string, b: string): void => {
    const id = JSON.stringify([a, b]);
    if (seen.has(id) || (!changed.has(a) && !changed.has(b))) return;
    seen.add(id);
    if (gt(neu[a], neu[b])) {
      const na = stepName(a, kind), nb = stepName(b, kind);
      out.push(`${na} (${day(neu[a])}) is after ${nb} (${day(neu[b])}). ${na} must be on or before ${nb}.`);
    }
  };
  const chain = shown(kind, UNIT_SHOWN);
  for (let i = 0; i + 1 < chain.length; i++) need(chain[i]!, chain[i + 1]!);
  if (Object.hasOwn(SIGNOFF_LIMITS, kind)) {
    need(SIGNOFF_LIMITS[kind]!, "signoff_on");
    need("signoff_on", "exco_on");
  }
  for (const k of chain) need(k, "exco_on");
  return out;
}

/** _is_passed: before today (MYT). Today itself has not passed. */
export const isPassed = (d: unknown, iso: string): boolean => lt(d, iso);

/** _unshown_posted: the first posted step key the unit's kind does not show, else null. */
export function unshownPosted(form: Dict, kind: Kind): string | null {
  const ok = [...shown(kind, UNIT_SHOWN), ...shown(kind, GROUP_SHOWN)];
  return [...UNIT_STEPS, ...GROUP_STEPS].find((k) => Object.hasOwn(form, k) && !ok.includes(k)) ?? null;
}

/** _other_coordinator_ids: the users who coordinate a unit of the business group, minus the actor, each once, ascending. */
export function otherCoordinatorIds(deps: DatesDeps, bg: unknown, actorId: unknown): unknown[] {
  const ids = new Set<unknown>();
  for (const [key, uids] of deps.coordModeUnits()) {
    const [ubg] = JSON.parse(key) as [unknown, unknown];
    if (ubg !== bg) continue;
    for (const uid of uids) if (uid !== actorId) ids.add(uid);
  }
  return [...ids].sort((a, b) => (a as number) - (b as number));
}

/** step_name_any: a step's name when no kind is to hand. */
export const stepNameAny = (key: string): string => stepName(key, "units");

/** _tell_other_coordinators: one email to each OTHER coordinator of a unit in the plan's group, in waves, through the outbox. Returns how many were queued. */
function tellOtherCoordinators(ctx: DatesCtx, plan: Row, month: number, kind: Kind, neu: Record<string, string>, actorId: unknown, activityId: number): number {
  const { store, platform, deps } = ctx;
  const bg = plan.business_group, fy = plan.fy;
  const ids = otherCoordinatorIds(deps, bg, actorId);
  if (!ids.length) return 0;
  const sh = shown(kind, GROUP_SHOWN);
  const dates = sh.map((k) => `${stepName(k, kind)} ${day(neu[k])}`).join(", ");
  const vals: Dict = {
    group: platform.displayBg(bg), month: monthName(month), fy: String(fy), dates, signoff: sh.includes("signoff_on") ? day(neu.signoff_on) : "", exco: day(neu.exco_on),
  };
  const rules = platform.waveRules();
  const start = platform.utcNow();
  const batch = `csf-dates-${activityId}`;
  let n = 0;
  for (const uid of ids) {
    const user = store.userRow(uid);
    if (user === null) continue;
    const [subject, body] = deps.buildMail(DATES_KIND, user, vals, CSF_SIDE_PATH, fy);
    if (truthy(deps.queueMail(DATES_KIND, user, subject, body, `csf_dates:act${activityId}`, actorId, platform.emailWaveAt(n, rules, start), batch))) n += 1;
  }
  return n;
}

/** The two upserts of save_plan_dates (the SQL a store runs): `cols` are the column names in step order; the parameters are [bg, (company,) fy, month, ...dates, set_by]. */
export function unitDatesUpsert(cols: readonly string[]): string {
  return `INSERT INTO csf_unit_dates(business_group, company, fy, month, ${cols.join(", ")}, set_by, set_at) VALUES (?,?,?,?,${cols.map(() => "?").join(",")},?, datetime('now')) `
    + `ON CONFLICT(business_group, company, fy, month) DO UPDATE SET ${cols.map((c) => `${c}=excluded.${c}`).join(", ")}, set_by=excluded.set_by, set_at=excluded.set_at`;
}
export function groupDatesUpsert(cols: readonly string[]): string {
  return `INSERT INTO csf_group_dates(business_group, fy, month, ${cols.join(", ")}, set_by, set_at) VALUES (?,?,?,${cols.map(() => "?").join(",")},?, datetime('now')) `
    + `ON CONFLICT(business_group, fy, month) DO UPDATE SET ${cols.map((c) => `${c}=excluded.${c}`).join(", ")}, set_by=excluded.set_by, set_at=excluded.set_at`;
}

export interface SaveDatesOut { moved: string[]; group_moved: string[]; mailed: number; detail: string }

/** save_plan_dates: THE writer of a coordinator's plan dates. `form` is the posted fields (a step's key is its field name). Raises Refuse, in plain words naming the step, for someone who is not this
 * unit's CSF coordinator, a bad or empty date, a change to a passed date, a new date in the past, or dates out of order; and writes NOTHING then. Otherwise, in the caller's one transaction (it
 * commits): both tables, the activity (dates_set, and group_dates_set when a group date moved) and the notices to the group's other coordinators. */
export function savePlanDates(ctx: DatesCtx, u: Row, plan: Row, month: number, form: Dict, iso: string): SaveDatesOut {
  const { store, deps } = ctx;
  const bg = plan.business_group, co = plan.company, fy = plan.fy;
  if (!deps.coordinates(u, bg, co)) throw new Refuse(`Only this unit${RSQ}s CSF coordinator can plan its dates.`);
  if (deps.monthDates(bg, co, fy, month) === null) throw new Refuse("This month has no dates in the CSF calendar yet.");
  const kind = deps.signoffKind(bg, co);
  const unitKeys = shown(kind, UNIT_SHOWN), groupKeys = shown(kind, GROUP_SHOWN);
  const bad = unshownPosted(form, kind);
  if (bad !== null) throw new Refuse(`${stepNameAny(bad)} is not a step for this unit, so it has no date to set.`);
  if (!store.inTransaction()) store.begin();   // one writer at a time: the group's dates are shared, and the dates in force are read again under the lock
  const cur = deps.monthDates(bg, co, fy, month);
  if (cur === null) throw new PyError("TypeError", "'NoneType' object is not subscriptable");
  const posted: Record<string, string> = {};
  for (const key of [...unitKeys, ...groupKeys]) {
    const v = parseDate(form, key, kind);
    if (v !== null) posted[key] = v;
  }
  if (!Object.keys(posted).length) throw new Refuse("There is no date to save.");
  const changed = Object.keys(posted).filter((k) => posted[k] !== cur[k]);
  for (const key of changed) {
    const name = stepName(key, kind);
    if (isPassed(cur[key], iso)) throw new Refuse(`${name} was ${day(cur[key])} and has passed, so it cannot move.`);
    if (isPassed(posted[key], iso)) throw new Refuse(`${name}: ${day(posted[key])} is in the past. Pick today or a later day.`);
  }
  const neu: Record<string, string> = {};
  for (const k of [...unitKeys, ...groupKeys]) neu[k] = Object.hasOwn(posted, k) ? posted[k]! : (cur[k] as string);
  const problems = orderProblems(neu, new Set(changed), kind);
  if (problems.length) throw new Refuse(problems.join(" "));
  const unitCols = unitKeys.filter((k) => Object.hasOwn(posted, k));
  const groupCols = groupKeys.filter((k) => Object.hasOwn(posted, k));
  if (unitCols.length) store.upsertUnitDates(bg, co, fy, month, unitCols.map((c) => [c, posted[c]!] as const), u.id);
  if (groupCols.length) store.upsertGroupDates(bg, fy, month, groupCols.map((c) => [c, posted[c]!] as const), u.id);
  const moved = changed.filter((k) => unitKeys.includes(k));
  const groupMoved = changed.filter((k) => groupKeys.includes(k));
  if (changed.length) deps.eventAudit(u, "csf_plan_dates", plan, changed.map((k) => [`month ${month}`, stepName(k, kind), cur[k], posted[k]] as const));
  const names = (ks: readonly string[]): string => ks.map((k) => stepName(k, kind)).join(", ");
  let mailed = 0;
  if (moved.length || groupMoved.length) deps.logActivity(plan.id, fy, month, "dates_set", "coordinator", u.id, names([...moved, ...groupMoved]));
  if (groupMoved.length) {
    const act = deps.logActivity(plan.id, fy, month, "group_dates_set", "coordinator", u.id, names(groupMoved));
    mailed = tellOtherCoordinators(ctx, plan, month, kind, neu, u.id, act);
  }
  if (moved.length || groupMoved.length) deps.pendingDatesMoved();   // today's unsent pending items emails follow the new dates
  const detail = `planned ${monthName(month)} dates${moved.length || groupMoved.length ? `: ${names([...moved, ...groupMoved])}` : ", nothing moved"}`;
  return { moved, group_moved: groupMoved, mailed, detail };
}

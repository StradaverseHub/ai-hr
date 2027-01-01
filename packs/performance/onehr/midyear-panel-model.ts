/**
 * Mid-Year slice 4: 360 panels. The rater cap, the panel size (each with No maximum) and rater privacy, ported from
 * OneHR (app.py at cc994df2). Parity: scripts/onehr-parity/slice_midyear_4.py runs OneHR's own code on the synthetic
 * rows of cases-midyear-4.json; test/onehr-midyear-4.test.ts asserts this file equals that fixture. The admin_panel
 * route's own order (add one, add ticked, restore) and the masking done inside routes are hand-cased there, with lines.
 *
 * Not the same rule as panel-build-model.ts `peerCap`: that is the bulk build's own peer-only limit (default 10, counting
 * the peers that one build hands out). OneHR's rater cap counts every active row a person rates in the cycle, in any
 * role (_assessor_load), default 4 (build_assignments.ASSESSOR_CAP), and holds for every add path and every admin.
 *
 * The world is the caller's working set for one transaction: the writers below change it in place, as OneHR's
 * statements change the database, and log each write in `writes` for the store to persist.
 */

export type Id = number | string;
/** app_settings values as stored: a number as text, "none" for No maximum, or absent. */
export type PanelSettings = { readonly panel_size?: string | null; readonly assessor_cap?: string | null };
/** cycles.panel_size / cycles.assessor_cap: a cycle's own value (0 = No maximum), or null for the default. */
export type PanelCycleRules = { readonly id: Id; readonly panelSize: number | string | null; readonly assessorCap: number | string | null };
export type PanelUser = { readonly id: Id; readonly fullName: string | null; readonly employeeId: string; managerId: Id | null };
export type PanelAssignment = {
  readonly id: Id; readonly cycleId: Id; readonly subjectId: Id; readonly assessorId: Id;
  relationship: string; archived: boolean; archiveReason: string | null; archivedBy: Id | null;
  readonly status: string; readonly submittedAt: string | null;
  /** The random rank kept on the panel row (performance_onehr_panel.rater_rank). */
  readonly raterRank: string;
};
export type PanelWrite =
  | { op: 'archive'; id: Id; reason: string; by: Id | null }
  | { op: 'restore'; id: Id; relationship?: string }
  | { op: 'relabel'; id: Id; relationship: string }
  | { op: 'delete'; id: Id }
  | { op: 'insert'; id: Id; cycleId: Id; subjectId: Id; assessorId: Id; relationship: string }
  | { op: 'setManager'; subjectId: Id; managerId: Id };
export type PanelWorld = {
  settings: PanelSettings; cycles: PanelCycleRules[]; users: PanelUser[]; assignments: PanelAssignment[];
  writes: PanelWrite[];
  /** The store's id for a new assignment; OneHR's SQLite takes the highest id plus one. */
  nextId?: () => Id;
};

/** app.py 237. */
export const PANEL_TARGET = 5;
/** build_assignments.py 381: the engine's own rater cap, the default when the super admin set none. */
export const ASSESSOR_CAP = 4;
/** app.py 135005-135007. */
export const RF_SHOWN = 3;
export const RF_REL_WORD: Readonly<Record<string, string>> = { line_manager: 'Line manager', matrix_manager: 'Matrix manager', peer: 'Peer', direct_report: 'Direct report' };
export const RF_REL_ORDER: Readonly<Record<string, number>> = { line_manager: 0, matrix_manager: 1, peer: 2, direct_report: 3 };
/** app.py 120110-120114 (_RATED_OUT_REASONS): rows these took out come back when the person is rated again. */
export const PARTICIPANT_OUT_REASON = 'Taken out of the cycle on Participants';
export const ROLE_OUT_REASON = 'Their user role leaves out 360 feedback about them';
export const PROFILE_OUT_REASON = 'Their job details no longer take part in the cycle';
export const RATED_OUT_REASONS: readonly string[] = [PARTICIPANT_OUT_REASON, ROLE_OUT_REASON, PROFILE_OUT_REASON];

/** Python's int() on a stored value: whole-number text (surrounding whitespace allowed) or a number (truncated). */
function pyInt(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === 'string' && /^\s*[+-]?\d+\s*$/.test(v)) return Number.parseInt(v.trim(), 10);
  throw new TypeError('not an integer');
}
const falsy = (v: unknown) => v === null || v === undefined || v === '' || v === 0 || v === false;

/** default_panel_size (app.py 21746): "none" = No maximum (null); unset or unreadable = PANEL_TARGET. */
export function defaultPanelSize(settings: PanelSettings): number | null {
  const v = settings.panel_size;
  if (v === 'none') return null;
  try { return falsy(v) ? PANEL_TARGET : pyInt(v); } catch { return PANEL_TARGET; }
}

/** effective_panel_size (app.py 21787): the cycle's own (0 = No maximum), else the default. `cycle` is the cycle in
 *  view (_config_cycle: the admin's viewed cycle, else the active one); the caller resolves it. */
export function effectivePanelSize(settings: PanelSettings, cycle: PanelCycleRules | null): number | null {
  if (cycle && cycle.panelSize !== null && cycle.panelSize !== undefined) {
    try { return pyInt(cycle.panelSize) || null; } catch { /* unreadable: the default */ }
  }
  return defaultPanelSize(settings);
}

/** default_assessor_cap (app.py 21982): "none" = No maximum; unset or unreadable = ASSESSOR_CAP. */
export function defaultAssessorCap(settings: PanelSettings): number | null {
  const v = settings.assessor_cap;
  if (v === 'none') return null;
  try { return falsy(v) ? ASSESSOR_CAP : pyInt(v); } catch { return ASSESSOR_CAP; }
}

/** effective_assessor_cap (app.py 21995): the cycle's own (0 = No maximum), else the default. One value for the bulk
 *  build, every add by hand and the panel import. */
export function effectiveAssessorCap(settings: PanelSettings, cycle: PanelCycleRules | null): number | null {
  if (cycle && cycle.assessorCap !== null && cycle.assessorCap !== undefined) {
    try { return pyInt(cycle.assessorCap) || null; } catch { /* unreadable: the default */ }
  }
  return defaultAssessorCap(settings);
}

/** _is_letter_grade (app.py 21675): a grade that is not a whole number (H, GM). */
export function isLetterGrade(jg: string | number | null | undefined): boolean {
  if (jg === null || jg === undefined) return false;
  try { pyInt(jg); return false; } catch { return true; }
}

/** _target_panel_size (app.py 21689): a letter grade's panel is 1; else the panel size (null = No maximum). */
export function targetPanelSize(jg: string | number | null | undefined, panelSize: number | null): number | null {
  return isLetterGrade(jg) ? 1 : panelSize;
}

/** cap_words (app.py 22004). */
export const capWords = (cap: number | null) => (cap === null ? 'no maximum' : String(cap));

/** _parse_cap_form (app.py 22012): [cap, null] with 0 for No maximum, [null, null] when the form did not send it (a
 *  partial post leaves it), or [null, error]. ASSESSOR_CAP_CHOICES = 1..20. */
export function parseCapForm(form: Readonly<Record<string, string | null | undefined>>): [number | null, string | null] {
  if (!Object.prototype.hasOwnProperty.call(form, 'assessor_cap')) return [null, null];
  const v = (form.assessor_cap || '').trim();
  if (v === 'none') return [0, null];
  let cap: number;
  try { cap = pyInt(v); } catch { return [null, 'The most people one person rates must be a whole number, or No maximum.']; }
  if (cap < 1 || cap > 20) return [null, 'The most people one person rates must be between 1 and 20, or No maximum.'];
  return [cap, null];
}

/** _assessor_load (app.py 123386): how many people each id rates in the cycle, active rows, any role or status. */
export function assessorLoad(assignments: readonly PanelAssignment[], cycleId: Id, ids: readonly (Id | null | undefined)[]): Map<Id, number> {
  const out = new Map<Id, number>();
  for (const i of ids) if (!falsy(i) && !out.has(i as Id)) out.set(i as Id, 0);
  for (const a of assignments) if (a.cycleId === cycleId && !a.archived && out.has(a.assessorId)) out.set(a.assessorId, out.get(a.assessorId)! + 1);
  return out;
}

/** _rater_cap_refusal (app.py 123399): why the assessor can't be given one more person to rate, or null. The super
 *  admin's rule; it holds for every admin, the super admin included. */
export function raterCapRefusal(world: PanelWorld, cycleId: Id, assessorId: Id, load?: number | null): string | null {
  const cyc = world.cycles.find((c) => c.id === cycleId) ?? null;
  // OneHR: effective_assessor_cap(cyc) if cyc else default_assessor_cap(); here a null cycle already means the default.
  const cap = effectiveAssessorCap(world.settings, cyc);
  if (cap === null) return null;
  const n = load !== undefined && load !== null ? load : (assessorLoad(world.assignments, cycleId, [assessorId]).get(assessorId) ?? 0);
  if (n < cap) return null;
  const who = world.users.find((u) => u.id === assessorId);
  return `${who ? who.fullName : 'This person'} already rates ${n} ${n === 1 ? 'person' : 'people'} this cycle, the most allowed. The super admin sets that limit in 360 Feedback › Settings › Rules.`;
}

function write(world: PanelWorld, w: PanelWrite): void {
  world.writes.push(w);
  const row = 'id' in w && w.op !== 'insert' ? world.assignments.find((a) => a.id === w.id) : undefined;
  switch (w.op) {
    case 'archive': if (row) { row.archived = true; row.archiveReason = w.reason; row.archivedBy = w.by; } break;
    case 'restore': if (row) { row.archived = false; row.archiveReason = null; row.archivedBy = null; if (w.relationship) row.relationship = w.relationship; } break;
    case 'relabel': if (row) row.relationship = w.relationship; break;
    case 'delete': world.assignments = world.assignments.filter((a) => a.id !== w.id); break;
    case 'insert': world.assignments.push({ id: w.id, cycleId: w.cycleId, subjectId: w.subjectId, assessorId: w.assessorId, relationship: w.relationship, archived: false, archiveReason: null, archivedBy: null, status: 'pending', submittedAt: null, raterRank: crypto.randomUUID() }); break;
    case 'setManager': { const u = world.users.find((x) => x.id === w.subjectId); if (u) u.managerId = w.managerId; break; }
  }
}
const byId = (a: PanelAssignment, b: PanelAssignment) => cmp(a.id, b.id);
function cmp(a: Id | null, b: Id | null): number {
  if (a === b) return 0;
  if (a === null) return -1; // SQLite sorts NULL first
  if (b === null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a) < String(b) ? -1 : 1;
}
function newId(world: PanelWorld): Id {
  if (world.nextId) return world.nextId();
  return world.assignments.reduce((m, a) => (typeof a.id === 'number' && a.id > m ? a.id : m), 0) + 1;
}

/** _rated_360_sync (app.py 120117), the first add path: whether the person is rated in the cycle decides their rows.
 *  Not rated: live rows archived with `reason`. Rated again: rows taken out for a _RATED_OUT_REASONS reason come back,
 *  each within its rater's cap read afresh (_rater_cap_refusal). Returns [archived, back, kept back by the cap]. */
export function rated360Sync(world: PanelWorld, actorId: Id, cycleId: Id | null, subjectId: Id, reason: string, rated: (subjectId: Id) => boolean): [number, number, number] {
  if (cycleId === null) return [0, 0, 0];
  if (!world.users.some((u) => u.id === subjectId)) return [0, 0, 0];
  const mine = (a: PanelAssignment) => a.cycleId === cycleId && a.subjectId === subjectId;
  if (!rated(subjectId)) {
    const live = world.assignments.filter((a) => mine(a) && !a.archived);
    for (const a of live) write(world, { op: 'archive', id: a.id, reason, by: actorId });
    return [live.length, 0, 0];
  }
  let back = 0, kept = 0;
  for (const r of world.assignments.filter((a) => mine(a) && a.archived && RATED_OUT_REASONS.includes(a.archiveReason ?? '')).sort(byId)) {
    if (raterCapRefusal(world, cycleId, r.assessorId)) { kept += 1; continue; }
    write(world, { op: 'restore', id: r.id });
    back += 1;
  }
  return [0, back, kept];
}

export type LineConflict = { id: Id; status: string; assessorId: Id; employeeId: string | null; fullName: string | null };
/** _line_manager_conflict (app.py 123315): the subject's other active line manager row on the panel, or null. The
 *  assessor must be a user (OneHR joins users). */
export function lineManagerConflict(world: PanelWorld, subjectId: Id, cycleId: Id, newAssessorId: Id): LineConflict | null {
  for (const a of [...world.assignments].sort(byId)) {
    if (a.subjectId !== subjectId || a.cycleId !== cycleId || a.archived || a.relationship !== 'line_manager' || a.assessorId === newAssessorId) continue;
    const u = world.users.find((x) => x.id === a.assessorId);
    if (u) return { id: a.id, status: a.status, assessorId: a.assessorId, employeeId: u.employeeId, fullName: u.fullName };
  }
  return null;
}

export type LineManagerChange = { displaced: LineConflict | null; displacedAction: 'reassigned' | 'archived' | 'removed' | null; assignmentAction: 'created' | 'updated' | 'capped' | 'no360' | null };
/** _apply_line_manager_change (app.py 123414), the second add path, panel part only. The KPI lines
 *  (_pm_move_lm_lines), the system admin lock (_system_admin_refuse) and the follow-through (_line_changed) are other
 *  slices' writers: the caller runs them. A line manager the cap refuses is still made the line manager, but is not
 *  put on the panel ("capped"); a pair already active adds no one, so the cap does not apply. */
export function applyLineManagerChange(world: PanelWorld, subjectId: Id, newAssessorId: Id, cycleId: Id,
  opts: { disposition?: string; actorId: Id | null; panel?: boolean; gradehNo360: (subjectId: Id, assessorId: Id) => string | null }): LineManagerChange {
  const setManager = () => write(world, { op: 'setManager', subjectId, managerId: newAssessorId });
  if (opts.panel === false) { setManager(); return { displaced: null, displacedAction: null, assignmentAction: null }; }
  const no360 = opts.gradehNo360(subjectId, newAssessorId);
  const conflict = no360 ? null : lineManagerConflict(world, subjectId, cycleId, newAssessorId);
  const result: LineManagerChange = { displaced: conflict, displacedAction: null, assignmentAction: null };
  if (no360) { result.assignmentAction = 'no360'; setManager(); return result; }
  if (conflict) {
    if ((opts.disposition ?? 'reassign') === 'remove') {
      if (conflict.status === 'submitted') { write(world, { op: 'archive', id: conflict.id, reason: 'line manager changed', by: opts.actorId }); result.displacedAction = 'archived'; }
      else { write(world, { op: 'delete', id: conflict.id }); result.displacedAction = 'removed'; }
    } else { write(world, { op: 'relabel', id: conflict.id, relationship: 'matrix_manager' }); result.displacedAction = 'reassigned'; }
  }
  const existing = [...world.assignments].sort(byId).find((a) => a.subjectId === subjectId && a.assessorId === newAssessorId && a.cycleId === cycleId);
  const addsOne = !existing || existing.archived;
  if (addsOne && raterCapRefusal(world, cycleId, newAssessorId)) result.assignmentAction = 'capped';
  else if (existing) { write(world, { op: 'restore', id: existing.id, relationship: 'line_manager' }); result.assignmentAction = 'updated'; }
  else { write(world, { op: 'insert', id: newId(world), cycleId, subjectId, assessorId: newAssessorId, relationship: 'line_manager' }); result.assignmentAction = 'created'; }
  setManager();
  return result;
}

const activeCount = (world: PanelWorld, subjectId: Id, cycleId: Id) => world.assignments.filter((a) => a.subjectId === subjectId && a.cycleId === cycleId && !a.archived).length;
const pairRow = (world: PanelWorld, subjectId: Id, assessorId: Id, cycleId: Id) => world.assignments.find((a) => a.subjectId === subjectId && a.assessorId === assessorId && a.cycleId === cycleId);

export type PanelAddOutcome =
  | { kind: 'refused'; msg: string }
  | { kind: 'line_manager'; change: LineManagerChange }
  | { kind: 'restored'; id: Id }
  | { kind: 'inserted'; id: Id };
/** admin_panel action "add" (app.py 123545-123625), the third add path, from the cap on. The checks before it (found,
 *  in scope, left, Grade H, the cycle's lowest grade) are other slices'; `refusedBefore` carries their answer. A pair
 *  already active skips the cap; the line manager bypasses the panel size (a required org link), then the panel size
 *  (null = No maximum) and the restore of an archived pair. */
export function panelAddOne(world: PanelWorld, a: { subjectId: Id; assessorId: Id; cycleId: Id; relationship: string; panelTarget: number | null; actorId: Id | null;
  disposition?: string; refusedBefore?: string | null; gradehNo360: (subjectId: Id, assessorId: Id) => string | null }): PanelAddOutcome {
  if (a.assessorId === a.subjectId) return { kind: 'refused', msg: "A person can't be their own assessor." };
  if (a.refusedBefore) return { kind: 'refused', msg: a.refusedBefore };
  const pair = pairRow(world, a.subjectId, a.assessorId, a.cycleId);
  if (!(pair && !pair.archived)) {
    const cap = raterCapRefusal(world, a.cycleId, a.assessorId);
    if (cap) return { kind: 'refused', msg: cap };
  }
  if (a.relationship === 'line_manager') {
    return { kind: 'line_manager', change: applyLineManagerChange(world, a.subjectId, a.assessorId, a.cycleId, { disposition: a.disposition ?? 'reassign', actorId: a.actorId, gradehNo360: a.gradehNo360 }) };
  }
  const name = world.users.find((u) => u.id === a.assessorId)?.fullName ?? '';
  if (pair && !pair.archived) return { kind: 'refused', msg: `${name} is already on this panel.` };
  if (a.panelTarget !== null && activeCount(world, a.subjectId, a.cycleId) >= a.panelTarget) {
    return { kind: 'refused', msg: `This panel already has the maximum of ${a.panelTarget} assessors — remove one before adding another.` };
  }
  if (pair) { write(world, { op: 'restore', id: pair.id, relationship: a.relationship }); return { kind: 'restored', id: pair.id }; }
  const id = newId(world);
  write(world, { op: 'insert', id, cycleId: a.cycleId, subjectId: a.subjectId, assessorId: a.assessorId, relationship: a.relationship });
  return { kind: 'inserted', id };
}

/** admin_panel action "add_suggested" (app.py 123632-123695), the fourth add path: the ticked people in form order,
 *  up to the free slots (no limit with No maximum); a ticked person the cap refuses is counted in atCap, never added. */
export function panelAddTicked(world: PanelWorld, a: { subjectId: Id; cycleId: Id; panelTarget: number | null; actorId: Id | null;
  picks: readonly { assessorId: Id; relationship: string }[]; eligible: (assessorId: Id) => boolean; gradehNo360: (subjectId: Id, assessorId: Id) => string | null }) {
  const active = activeCount(world, a.subjectId, a.cycleId);
  const slots = a.panelTarget !== null ? Math.max(0, a.panelTarget - active) : Number.POSITIVE_INFINITY;
  let added = 0, capped = false;
  const atCap: Id[] = [];
  for (const p of a.picks) {
    if (added >= slots) { capped = true; break; }
    if (!(p.relationship in RF_REL_ORDER) || p.assessorId === a.subjectId || !a.eligible(p.assessorId)) continue;
    if (raterCapRefusal(world, a.cycleId, p.assessorId)) { atCap.push(p.assessorId); continue; }
    if (p.relationship === 'line_manager') {
      applyLineManagerChange(world, a.subjectId, p.assessorId, a.cycleId, { disposition: 'reassign', actorId: a.actorId, gradehNo360: a.gradehNo360 });
      added += 1; continue;
    }
    if (pairRow(world, a.subjectId, p.assessorId, a.cycleId)) continue; // UNIQUE(cycle_id, subject_id, assessor_id): IntegrityError, passed
    write(world, { op: 'insert', id: newId(world), cycleId: a.cycleId, subjectId: a.subjectId, assessorId: p.assessorId, relationship: p.relationship });
    added += 1;
  }
  return { added, capped: capped || slots === 0, atCap };
}

/** admin_panel action "restore" (app.py 123742-123765), the fifth add path: Grade H, then the panel size, then the cap. */
export function panelRestore(world: PanelWorld, a: { subjectId: Id; cycleId: Id; assignmentId: Id; panelTarget: number | null; gradehNo360: (subjectId: Id, assessorId: Id) => string | null }): PanelAddOutcome {
  const arch = world.assignments.find((x) => x.id === a.assignmentId && x.subjectId === a.subjectId && x.cycleId === a.cycleId && x.archived);
  const gh = arch ? a.gradehNo360(a.subjectId, arch.assessorId) : null;
  if (gh) return { kind: 'refused', msg: gh };
  if (a.panelTarget !== null && activeCount(world, a.subjectId, a.cycleId) >= a.panelTarget) {
    return { kind: 'refused', msg: `Can't restore — this panel already has the maximum of ${a.panelTarget} assessors. Remove one first.` };
  }
  const cap = arch ? raterCapRefusal(world, a.cycleId, arch.assessorId) : null;
  if (cap) return { kind: 'refused', msg: cap };
  if (arch) write(world, { op: 'restore', id: arch.id });
  return { kind: 'restored', id: a.assignmentId };
}

// ---------------------------------------------------------------------------------------------------------------
// Rater privacy. A rater's NAME beside what they wrote is the super admin's alone; every other admin reads "Rater N",
// N from raterOrder, the one numbering every 360 surface and download shares. The panel shows who is on it and whether they submitted, never when.
// ---------------------------------------------------------------------------------------------------------------

/** Only the super admin sees rater names (admin_subject_detail 119155 `named = is_super`, admin_export_responses
 *  `masked = not is_super`, _rf_360_remarks `named`). */
export const ratersNamedFor = (viewer: { isSuper: boolean }) => viewer.isSuper;

/** _rater_order (app.py 170558): each subject's SUBMITTED, live raters in the fixed shuffle of their stored rank, the
 *  order f360-read and the two downloads use. Drafts and archived ratings take no number. Ids only: the rater is never
 *  in what this returns. */
export function raterOrder(assignments: readonly PanelAssignment[], subjectIds: readonly (Id | null)[], cycleId: Id): Map<Id, Id[]> {
  const want = new Set(subjectIds.filter((s): s is Id => s !== null && s !== undefined));
  const rows = assignments.filter((a) => a.cycleId === cycleId && !a.archived && a.status === 'submitted' && want.has(a.subjectId))
    .sort((a, b) => cmp(a.subjectId, b.subjectId) || cmp(a.raterRank, b.raterRank) || cmp(a.id, b.id));
  const out = new Map<Id, Id[]>();
  for (const r of rows) { const l = out.get(r.subjectId) ?? []; l.push(r.id); out.set(r.subjectId, l); }
  return out;
}

export type FeedbackRemark = { readonly assignmentId: Id; readonly remark: string | null };
/** SQLite TRIM: spaces only. Python strip: all whitespace. OneHR filters with the first and shows the second. */
const sqlTrim = (s: string) => s.replace(/^ +| +$/g, '');
const pyStrip = (s: string) => s.replace(/^[\s\u001c-\u001f\u0085]+|[\s\u001c-\u001f\u0085]+$/g, '');
const kept = (r: FeedbackRemark) => r.remark !== null && sqlTrim(r.remark) !== '';

/** _results_rater_remarks (app.py 159506): the Results download's "Rater n remark" slots, one numbering with
 *  raterOrder; "" where that rater left none, trailing blanks cut, a subject with none left out. Text only. */
export function resultsRaterRemarks(assignments: readonly PanelAssignment[], remarks: readonly FeedbackRemark[], subjectIds: readonly Id[], cycleId: Id): Map<Id, string[]> {
  const order = raterOrder(assignments, subjectIds, cycleId), want = new Set(subjectIds);
  const live = new Map(assignments.filter((a) => a.cycleId === cycleId && !a.archived && a.status === 'submitted' && want.has(a.subjectId)).map((a) => [a.id, a]));
  const text = new Map<Id, string>();
  for (const r of remarks) if (live.has(r.assignmentId) && kept(r)) text.set(r.assignmentId, pyStrip(r.remark!));
  const out = new Map<Id, string[]>();
  for (const [sid, aids] of order) {
    const slots = aids.map((aid) => text.get(aid) ?? '');
    while (slots.length && !slots[slots.length - 1]) slots.pop();
    if (slots.length) out.set(sid, slots);
  }
  return out;
}

export type RfItem = { who: string; sub: string; text: string; none: string };
export type RfBlock = { title: string; sub: string; rows: RfItem[]; more: RfItem[] };
/** _rf_360_remarks (app.py 135179): the record's 360 block. Named (the super admin alone): official name, relationship
 *  and day, line manager first, then by name. Otherwise "Rater N" by raterOrder, with no name, relationship or date:
 *  the identity is never read. `day` formats a stored time as the record does (_st_day(_myt(...))). */
export function rf360Remarks(world: Pick<PanelWorld, 'assignments' | 'users'>, remarks: readonly FeedbackRemark[], subjectId: Id, cycleId: Id, named: boolean, day: (raw: string | null) => string): RfBlock | null {
  const live = world.assignments.filter((a) => a.cycleId === cycleId && a.subjectId === subjectId && !a.archived);
  const rows: { a: PanelAssignment; remark: string; name: string | null }[] = [];
  for (const a of live.filter((x) => x.status === 'submitted').sort(byId)) {
    for (const r of remarks) {
      if (r.assignmentId !== a.id || !kept(r)) continue;
      if (named) { const u = world.users.find((x) => x.id === a.assessorId); if (!u) continue; rows.push({ a, remark: r.remark!, name: u.fullName }); }
      else rows.push({ a, remark: r.remark!, name: null });
    }
  }
  if (!live.length) return null;
  const done = live.filter((a) => a.status === 'submitted').length;
  let items: RfItem[], sub: string;
  if (named) {
    const key = (r: (typeof rows)[number]) => [RF_REL_ORDER[r.a.relationship] ?? 9, (r.name ?? '').toLowerCase()] as const;
    rows.sort((x, y) => { const a = key(x), b = key(y); return a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0); });
    items = rows.map((r) => ({ who: r.name ?? '', sub: `${RF_REL_WORD[r.a.relationship] ?? r.a.relationship} · ${day(r.a.submittedAt)}`, text: pyStrip(r.remark), none: '' }));
    sub = `${done} of ${live.length} submitted · named for admins only`;
  } else {
    const rank = new Map((raterOrder(world.assignments, [subjectId], cycleId).get(subjectId) ?? []).map((aid, i) => [aid, i + 1]));
    items = rows.filter((r) => rank.has(r.a.id)).sort((x, y) => rank.get(x.a.id)! - rank.get(y.a.id)!)
      .map((r) => ({ who: `Rater ${rank.get(r.a.id)!}`, sub: '', text: pyStrip(r.remark), none: '' }));
    sub = `${done} of ${live.length} submitted · raters by number`;
  }
  return { title: 'What their raters wrote', sub, rows: items.slice(0, RF_SHOWN), more: items.slice(RF_SHOWN) };
}

/** admin_subject_detail (app.py 119166-119169): the panel table for an admin who is not the super admin: who and
 *  whether they submitted. Score, submission time and answers never reach the page; "resubmit" needs only whether. */
const PANEL_ROW_KEYS = ['assessor_name', 'assessor_eid', 'assessor_title', 'relationship', 'status'] as const;
export function maskedPanelRow(r: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of PANEL_ROW_KEYS) if (k in r) out[k] = r[k];
  out.reset_at = r.reset_at ? true : null;
  return out;
}

export type PrincipleComment = { readonly criterionId: Id; readonly assignmentId: Id; readonly comment: string | null };
/** statement_agreement numbered (app.py 23660-23668): per-principle comments as "Rater N", sorted by N then text. A
 *  comment of a rater outside raterOrder (a reopened rating) takes no number and is left out. */
export function numberedComments(order: readonly Id[], comments: readonly PrincipleComment[]): Map<Id, { rater: string; rank: number; comment: string }[]> {
  const rank = new Map(order.map((aid, i) => [aid, i + 1]));
  const out = new Map<Id, { rater: string; rank: number; comment: string }[]>();
  for (const c of comments) {
    if (c.comment === null || sqlTrim(c.comment) === '' || !rank.has(c.assignmentId)) continue;
    const n = rank.get(c.assignmentId)!, l = out.get(c.criterionId) ?? [];
    l.push({ rater: `Rater ${n}`, rank: n, comment: c.comment });
    out.set(c.criterionId, l);
  }
  for (const l of out.values()) l.sort((a, b) => a.rank - b.rank || (a.comment < b.comment ? -1 : a.comment > b.comment ? 1 : 0));
  return out;
}

/** admin_export_responses masked (app.py 159610-159619): rows by subject (their first place), then rater number; a row
 *  whose rating has no number is dropped; each carries "Rater N" and nothing of the assessor. */
export function numberResponses<T extends { subjectId: Id; assignmentId: Id }>(rows: readonly T[], order: ReadonlyMap<Id, readonly Id[]>): (T & { rater: string })[] {
  const rank = new Map<Id, number>();
  for (const l of order.values()) l.forEach((aid, i) => rank.set(aid, i + 1));
  const kept = rows.filter((r) => rank.has(r.assignmentId)), pos = new Map<Id, number>();
  for (const r of kept) if (!pos.has(r.subjectId)) pos.set(r.subjectId, pos.size);
  return kept.map((r, i) => ({ r, i })).sort((x, y) => pos.get(x.r.subjectId)! - pos.get(y.r.subjectId)! || rank.get(x.r.assignmentId)! - rank.get(y.r.assignmentId)! || x.i - y.i)
    .map(({ r }) => ({ ...r, rater: `Rater ${rank.get(r.assignmentId)!}` }));
}

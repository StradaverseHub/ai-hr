// Mid-Year slice 2: the line manager's assessment, the moderation chain, on behalf, and the Executive Chairman's rule,
// ported from OneHR app.py at cc994df2. Pure functions over one snapshot (the caller reads it in ONE batched query per
// table, as attach_pm_chains does: WHERE kpi_target_id IN (...), never per line). A writer returns the snapshot after its
// writes (`next`), unchanged on a refusal; the caller persists those rows in one transaction.
//   - the chair rule: _PM_CHAIR_UNMOD_WHY 14469, _pm_chair_unmod_id 14473, _pm_chair_unmoderated 14484,
//     _pm_chair_unmod_subject 14491, _pm_chair_unmod_sql 14499, _pm_chair_unmod_ids 14507, _pm_chair_delegate_barred
//     14516, _pm_default_moderator_id 14524, _pm_default_moderators 14533, _pm_mod_refusal 14539, _pm_mod_ability 14775,
//     _pm_mod_off 14782, _pm_behalf_ability 14788;
//   - the chain: attach_pm_chains 40269, pm_period_locked_for 40364, pm_effective_value 40386, pm_next_approver 40401,
//     _pm_team_mine 58500, _pm_line_actionable_by 58635, _pm_approver_done 99691;
//   - one moderation: _pm_moderate_commit 99255 (with _pm_remark_missing 99238 and its message 99249);
//   - the line manager's overall remark: _pm_manager_remark_write 99699 (300 words refused, never trimmed);
//   - on behalf: _behalf_part_closed, _pm_behalf_lines 99419, _pm_behalf_state 99426, _pm_behalf_drafts 99461,
//     _pm_behalf_draft 99504, _pm_behalf_commit 99528;
//   - _calib_self_msg 17534 (nobody sets their own band), _report_part_refusal 15170.
// Inputs other ports own (each a field of the snapshot): window_closed / window_state (slice 1's windowClosed), the
// leader seat's ability switch (leader_ability_off), _report_takes_part, kpis_bu_only_ids, pm_bu_level_names,
// pm_review_locked, _late_held_rows, the scorer's band pair (_pm_overall_move: the Total KPI score is never worked out
// here, only the two bands come in) and the stored-text screen (ai_draft.stored_text_refusal, source-screen*.ts).
// Not ported (side effects OneHR runs after a write; ai-hr's own services own them): log_activity, the rating record
// refresh, Reopen / late-pass close, the paste-mark recount, KPI Not relevant, pm_attachments (no reader here) and the
// moderation previews and band jump (scorer output, never a Total KPI score on the page).
// Known differences, kept out of the cases: Python's str.split() / strip() whitespace set vs JS's (U+001C-001F, U+FEFF).

import { pySplitWs, pyStrip as pyStripText } from './midyear-py-text';
import { pyFloat, pyTruthy } from './source-rules';
import { checkInFigure, isBuLevel, ratingLineError } from './midyear-checkin-model';

// ---- the snapshot --------------------------------------------------------------------------------------------------

export type ModUser = { id: number; manager_id: number | null };
export type ModResult = {
  actual_value: number | null;
  draft: number | null;
  admin_filled: number | null;
  removed_at: string | null;
};
export type ModApproval = {
  action: 'confirm' | 'adjust' | string;
  original_value: number | null;
  adjusted_value: number | null;
  justification: string | null;
  acted_by: number;
  on_behalf: number | null;
};
/** One pm_kpi_targets row with its pm_kpi_results row, its approver chain (pm_kpi_target_approvers, in seq order: the
 * step's seq is its position, from 1) and its completed steps (pm_kpi_approvals, in seq order, likewise). */
export type ModLine = {
  id: number;
  subject_id: number;
  kpi_name: string | null;
  unit: string | null;
  rate1: number | string | null;
  rate2: number | string | null;
  rate3: number | string | null;
  rate4: number | string | null;
  rate5: number | string | null;
  status: string | null;
  result: ModResult | null;
  chain: number[];
  approvals: ModApproval[];
};
export type ModDraft = { kpi_target_id: number; approver_id: number; adjusted_value: number | null; justification: string | null };
export type ModRemark = { subject_id: number; submitted_by: number; remark: string | null };
export type ModReopen = { cell: string; actor_id: number; subject_id: number; closed_at?: string | null; until_at?: string | null };
/** The chair's settings (_chair_state): the flag (chair_on), the seated chair's users.id, his Moderate tick, the delegate. */
export type ChairState = { on: boolean; chair: number | null; moderate: boolean; delegate: number | null; raises?: boolean };

export type ModWorld = {
  chair: ChairState;
  /** window_closed(cell): the sentence, or null/absent when open (slice 1's windowClosed works it out). */
  windowClosed: Readonly<Record<string, string | null>>;
  /** window_state(cell): 'not_open' | 'open' | 'closed'; absent = 'open'. */
  windowState: Readonly<Record<string, string>>;
  /** _report_takes_part(subject, 'pm'). */
  takesPart: boolean;
  /** leader_ability_off(u, ability): the sentence when the seat's ability is switched off; key 'none' for no ability. */
  abilityOff: Readonly<Record<string, string | null>>;
  /** kpis_bu_only_ids: people every one of whose KPIs is a BU KPI Group People fills. */
  buOnlyIds: readonly number[];
  /** pm_bu_level_names for the subject (lower case, single-spaced). */
  buLevelNames: readonly string[];
  /** _late_held_rows for the subject's own part: a late pass of theirs is held. */
  lateHeld: boolean;
  /** pm_review_locked(subject): the person's own check-in is submitted. */
  reviewLocked: boolean;
  /** _pm_overall_move: [their band, the moderated band] from the scorer (never a Total KPI score). */
  overallMove: readonly [string | null, string | null];
  /** active_pm_period: whether a review is open (the cycle is id 1 in a snapshot: one cycle at a time). */
  period: boolean;
  /** ai_draft.stored_text_refusal(text, who): true when the text reads as an instruction to the AI. */
  storedTextRefusal: (text: string, who: 'self' | 'manager') => boolean;
  users: readonly ModUser[];
  actor: number;
  subject: number;
  lines: readonly ModLine[];
  drafts: readonly ModDraft[];
  remarks: readonly ModRemark[];
  reopens: readonly ModReopen[];
  /** SQLite datetime('now') (UTC, 'YYYY-MM-DD HH:MM:SS'); defaults to the clock. */
  nowUtc?: string;
};

export type ModErr = { reason: string; code: number; msg: string | null };

// ---- small helpers -------------------------------------------------------------------------------------------------

const userOf = (w: ModWorld, id: number | null | undefined) => (id ? w.users.find((u) => u.id === id) : undefined);
const nowUtc = (w: ModWorld) => w.nowUtc ?? new Date().toISOString().slice(0, 19).replace('T', ' ');
/** SQLite TRIM(COALESCE(x,'')) <> '': TRIM with no second argument strips spaces only. */
const sqlNonBlank = (s: string | null) => (s ?? '').replace(/^ +| +$/g, '') !== '';
const pyStrip = pyStripText;
const pyWords = (s: string) => pySplitWs(s).length;

// ---- the Executive Chairman's rule (app.py 14469-14548) ------------------------------------------------------------

export const PM_CHAIR_UNMOD_WHY = "Nobody moderates the Executive Chairman's direct reports while his Moderate tick is off: he sets their "
  + 'bands in his Talent Box.';

/** _pm_chair_unmod_id: the chair's id while the rule applies (flag on, seated, Moderate tick off), else null. A state that
 * cannot be read (no app context in OneHR) is nobody. */
export function chairUnmodId(w: Pick<ModWorld, 'chair'>): number | null {
  const ch = w.chair;
  if (!ch.on) return null;
  if (ch.raises) return null;
  return ch.chair !== null && !ch.moderate ? ch.chair : null;
}
/** _pm_chair_unmoderated: their line manager is the chair and the rule applies (the chair himself aside). */
export function chairUnmoderated(w: Pick<ModWorld, 'chair'>, subjectId: number, managerId: number | null): boolean {
  const cid = chairUnmodId(w);
  return cid !== null && pyTruthy(managerId) && managerId === cid && subjectId !== cid;
}
/** _pm_chair_unmod_subject: the rule's answer by id (one indexed read). */
export function chairUnmodSubject(w: Pick<ModWorld, 'chair' | 'users'>, subjectId: number): boolean {
  const cid = chairUnmodId(w);
  if (cid === null || !subjectId) return false;
  return w.users.some((u) => u.id === subjectId && u.manager_id === cid && u.id !== cid);
}
/** _pm_chair_unmod_sql: the rule as a SQL fragment for a population read ('' when it does not apply). The id is an int. */
export function chairUnmodSql(w: Pick<ModWorld, 'chair'>, alias = 'u'): string {
  const cid = chairUnmodId(w);
  return cid !== null ? ` AND COALESCE(${alias}.manager_id, 0) != ${Math.trunc(cid)}` : '';
}
/** _pm_chair_unmod_ids: everyone the rule covers, one read. */
export function chairUnmodIds(w: Pick<ModWorld, 'chair' | 'users'>): number[] {
  const cid = chairUnmodId(w);
  if (cid === null) return [];
  return w.users.filter((u) => u.manager_id === cid && u.id !== cid).map((u) => u.id).sort((a, b) => a - b);
}
/** _pm_chair_delegate_barred: the delegate no longer stands in for moderation of the chair's direct reports. */
export function chairDelegateBarred(w: Pick<ModWorld, 'chair'>, subjectManagerId: number | null, uid: number | null): boolean {
  const cid = chairUnmodId(w);
  return cid !== null && pyTruthy(subjectManagerId) && subjectManagerId === cid && pyTruthy(uid) && w.chair.delegate === uid;
}
/** _pm_default_moderator_id: the line manager, except the chair's direct reports under the rule (none). */
export function defaultModeratorId(w: Pick<ModWorld, 'chair'>, subjectId: number, managerId: number | null): number | null {
  if (!managerId || !w.chair.on) return managerId;
  return chairUnmoderated(w, subjectId, managerId) ? null : managerId;
}
/** _pm_default_moderators: [moderator] or [] (an EMPTY chain, never [null]). */
export function defaultModerators(w: Pick<ModWorld, 'chair'>, subjectId: number, managerId: number | null): number[] {
  const m = defaultModeratorId(w, subjectId, managerId);
  return m ? [m] : [];
}
/** _pm_mod_refusal: the sentence when the actor is the delegate and the subject is under the rule. */
export function modRefusal(w: ModWorld, actorId: number | null, subjectId: number): string | null {
  if (!subjectId || !actorId) return null;
  const r = userOf(w, subjectId);
  return r && chairDelegateBarred(w, r.manager_id, actorId) ? PM_CHAIR_UNMOD_WHY : null;
}
/** _pm_mod_ability: the line manager's ability when they are the person's line manager, else a matrix manager's. */
export function modAbility(w: ModWorld, actorId: number, subjectId: number): 'lm.moderate' | 'mx.moderate' {
  const r = subjectId ? userOf(w, subjectId) : undefined;
  return r && r.manager_id === actorId ? 'lm.moderate' : 'mx.moderate';
}
const abilityOff = (w: ModWorld, ability: string | null) => w.abilityOff[ability ?? 'none'] ?? null;
/** _pm_mod_off: the chair rule first, then the leader seat's own ability switch. */
export function modOff(w: ModWorld, actorId: number, subjectId: number): string | null {
  return modRefusal(w, actorId, subjectId) || abilityOff(w, modAbility(w, actorId, subjectId));
}
/** _pm_behalf_ability. */
export function behalfAbility(w: ModWorld, actorId: number, subjectId: number): 'lm.behalf' | 'mx.behalf' {
  return modAbility(w, actorId, subjectId) === 'lm.moderate' ? 'lm.behalf' : 'mx.behalf';
}

// ---- words ---------------------------------------------------------------------------------------------------------

const REPORT_PART_WORDS: Readonly<Record<string, string>> = { pm: 'Performance', competency: 'The competency review', tm_rated: 'The 360' };
/** _report_part_refusal. */
export function reportPartRefusal(module: string): string {
  return `${REPORT_PART_WORDS[module] ?? 'This part'} isn't part of this person's review this cycle.`;
}
/** _calib_self_msg: nobody sets their own band, in the words of their part. */
export function calibSelfMsg(tier: string): string {
  if (tier === 'hod') return 'You can\'t review your own band -- your BU CEO does that.';
  if (tier === 'chair') return 'You can\'t place yourself: your own band isn\'t in your Talent Box.';
  return `You can't calibrate your own band -- ${tier === 'buceo' ? 'your BG CEO' : 'the tier above you'} does that.`;
}
export const PM_LABEL_NAMES: Readonly<Record<string, string>> = {
  UA: 'Unacceptable', BE: 'Below Expectation', ME: 'Meet Expectation', AE: 'Above Expectation', OU: 'Outstanding',
};
const PM_BAND_ORDER = ['UA', 'BE', 'ME', 'AE', 'OU'];
export const REVIEW_REMARK_MAX_WORDS = 300;
export const STORE_TEXT_REFUSAL = "Part of that reads like an instruction to the AI rather than a note, so it wasn't saved. "
  + 'Please reword it.';

// ---- the chain (attach_pm_chains 40269) ----------------------------------------------------------------------------

export type ChainStep = { seq: number; approver_id: number };
export type ChainDisplay = { seq: number; status: 'done_adjust' | 'done_confirm' | 'pending' | 'future'; value: number | null; justification: string | null };
export type ChainedLine = ModLine & {
  /** The visible result (a draft hidden unless includeDrafts, a removed one always), else null. */
  visible: ModResult | null;
  approverChain: ChainStep[];
  locked: boolean;
  onBehalf: boolean;
  effectiveValue: number | null;
  nextApprover: ChainStep | null;
  chainDisplay: ChainDisplay[];
};

/** pm_effective_value: the last step's outcome, else the visible result's figure, else null. */
export function effectiveValue(approvals: readonly ModApproval[], visible: ModResult | null): number | null {
  if (approvals.length) {
    const last = approvals[approvals.length - 1]!;
    return last.action === 'adjust' ? last.adjusted_value : last.original_value;
  }
  return visible ? visible.actual_value : null;
}
/** pm_next_approver: the step whose turn it is, or null (empty chain, or every step acted). */
export function nextApprover(chain: readonly ChainStep[], acted: number): ChainStep | null {
  return acted >= chain.length ? null : chain[acted]!;
}

/** attach_pm_chains over a set of lines: one pass, no per-line read. A chain step whose approver has no users row is
 * dropped (OneHR joins users). */
export function attachChains(w: Pick<ModWorld, 'users'>, lines: readonly ModLine[], includeDrafts = false): ChainedLine[] {
  const ids = new Set(w.users.map((u) => u.id));
  return lines.map((t) => {
    const r = t.result;
    const visible = !r || (pyTruthy(r.draft) && !includeDrafts) || pyTruthy(r.removed_at) ? null : r;
    const approverChain = t.chain.map((a, i) => ({ seq: i + 1, approver_id: a })).filter((s) => ids.has(s.approver_id));
    const acted = t.approvals;
    // an admin-filled BU-level line is final at once; _pm_line_actionable_by reads this flag directly
    const locked = (approverChain.length > 0 && acted.length >= approverChain.length) || pyTruthy(visible?.admin_filled);
    const next = nextApprover(approverChain, acted.length);
    const chainDisplay: ChainDisplay[] = approverChain.map((step) => {
      const a = acted[step.seq - 1];
      if (a) {
        return {
          seq: step.seq, status: a.action === 'adjust' ? 'done_adjust' : 'done_confirm',
          value: a.action === 'adjust' ? a.adjusted_value : a.original_value, justification: a.justification,
        };
      }
      return { seq: step.seq, status: next && step.seq === next.seq ? 'pending' : 'future', value: null, justification: null };
    });
    return {
      ...t, visible, approverChain, locked, onBehalf: acted.some((a) => pyTruthy(a.on_behalf)),
      effectiveValue: effectiveValue(acted, visible), nextApprover: next, chainDisplay,
    };
  });
}

/** _pm_line_actionable_by: submitted (or assessed on their behalf), not locked, and this approver's turn. */
export function lineActionableBy(t: ChainedLine, meId: number): boolean {
  return (t.visible !== null || t.onBehalf) && !t.locked && t.nextApprover !== null && t.nextApprover.approver_id === meId;
}
/** _pm_team_mine: only the lines this viewer is in the chain for. */
export function teamMine(meId: number, ts: readonly ChainedLine[]): ChainedLine[] {
  return ts.filter((t) => t.approverChain.some((c) => c.approver_id === meId));
}
/** _pm_approver_done: acted at least once and nothing left actionable: their review of the person is final. */
export function approverDone(meId: number, mine: readonly ChainedLine[]): boolean {
  const acted = mine.some((t) => t.approvals.some((a) => a.acted_by === meId));
  return mine.length > 0 && acted && !mine.some((t) => lineActionableBy(t, meId));
}
const subjectLines = (w: ModWorld, subjectId: number, approvedOnly: boolean) =>
  w.lines.filter((t) => t.subject_id === subjectId && (!approvedOnly || t.status === 'approved'));
const byId = (a: ModLine, b: ModLine) => a.id - b.id;
/** pm_period_locked_for: every approved line has finished its chain; false with no lines at all. */
export function periodLockedFor(w: ModWorld, subjectId: number): boolean {
  const ts = subjectLines(w, subjectId, true);
  if (!ts.length) return false;
  return attachChains(w, ts).every((t) => t.locked);
}

// ---- the overall-band remark rule (99207-99253) --------------------------------------------------------------------

function managerHasRemark(w: ModWorld, meId: number, subjectId: number): boolean {
  return w.remarks.some((m) => m.subject_id === subjectId && m.submitted_by === meId && sqlNonBlank(m.remark));
}
/** _pm_remark_missing: the LINE MANAGER's remark is required once their moderation moves the overall band. */
export function remarkMissing(w: ModWorld, meId: number, subjectId: number): [boolean, string | null, string | null] {
  const [sb, mb] = w.overallMove;
  const moved = sb !== null && mb !== null && PM_BAND_ORDER.includes(sb) && PM_BAND_ORDER.includes(mb) && sb !== mb;
  const applies = userOf(w, subjectId)?.manager_id === meId;
  return [moved && applies && !managerHasRemark(w, meId, subjectId), sb, mb];
}
export function remarkMissingMsg(sb: string | null, mb: string | null): string {
  const nm = (c: string | null) => (c !== null && c in PM_LABEL_NAMES ? PM_LABEL_NAMES[c]! : c || '');
  return `Your moderation moves their overall band from ${nm(sb)} to ${nm(mb)}, so your overall remark is needed first `
    + '(about 50-100 words) -- add it, then lock.';
}

// ---- one moderation (_pm_moderate_commit 99255) --------------------------------------------------------------------

/** The refusal when the step's seq is already taken (OneHR's IntegrityError branch of _pm_moderate_commit). */
export const MODERATE_CONFLICT: ModErr = { reason: 'conflict', code: 409, msg: 'Someone already acted on this line — refresh and try again.' };
/** Likewise for _pm_behalf_commit. */
export const BEHALF_CONFLICT: ModErr = { reason: 'conflict', code: 409, msg: 'Someone already acted on this — refresh and try again.' };

export type ModerateResult ={ ok: true; locked: boolean; effectiveValue: number | null; justification: string | null };
export type Outcome<R> = { res: R | null; err: ModErr | null; next: ModWorld };

const refuse = <R>(w: ModWorld, reason: string, code: number, msg: string | null = null): Outcome<R> =>
  ({ res: null, err: { reason, code, msg }, next: w });

/** Commit and lock one moderation step. `raw` null takes the figure from this approver's draft; '' confirms as is.
 * `justification` null takes the draft's. requireRemarkOnOverallMove is the journey's rule (the classic page: false). */
export function moderateCommit(w: ModWorld, kid: number, raw: string | null, justification: string | null = null,
  requireRemarkOnOverallMove = false): Outcome<ModerateResult> {
  const me = w.actor;
  const target = w.lines.find((t) => t.id === kid);
  const closed = w.windowClosed.pm_approve ?? null;
  if (closed) return refuse(w, 'closed', 409, closed);
  // the seat's ability, switched by the super admin
  const lo = target ? modOff(w, me, target.subject_id) : abilityOff(w, null);
  if (lo) return refuse(w, 'closed', 409, lo);
  if (!target) return refuse(w, 'not_found', 404);
  if (!w.takesPart) return refuse(w, 'not_actionable', 409, reportPartRefusal('pm'));
  const t = attachChains(w, [target])[0]!;
  if (!lineActionableBy(t, me)) return refuse(w, 'not_actionable', 409, 'This line is no longer awaiting your action.');
  const existing = w.drafts.find((d) => d.kpi_target_id === kid && d.approver_id === me);
  let action: 'adjust' | 'confirm';
  let adjusted: number | null;
  if (raw === null) {
    adjusted = existing ? existing.adjusted_value : null;
    action = adjusted !== null ? 'adjust' : 'confirm';
  } else {
    const s = pyStrip(raw);
    if (s) {
      let value: number | null;
      try {
        value = pyFloat(s);
      } catch {
        value = null;
      }
      if (value === null || !Number.isFinite(value)) {
        return refuse(w, 'bad_number', 400, 'Enter a valid number, or leave it blank to confirm as-is.');
      }
      const rl = ratingLineError(target, value); // a rating line is moderated to a whole rating only
      if (rl) return refuse(w, 'bad_rating', 400, rl);
      action = 'adjust';
      adjusted = value;
    } else {
      action = 'confirm';
      adjusted = null;
    }
  }
  const why = justification === null ? (existing ? existing.justification : null) : (pyStrip(justification) || null);
  if (w.storedTextRefusal(why ?? '', 'manager')) return refuse(w, 'screened', 400, STORE_TEXT_REFUSAL);
  const rl2 = ratingLineError(target, adjusted); // also a figure taken from an older draft
  if (rl2) return refuse(w, 'bad_rating', 400, rl2);
  if (requireRemarkOnOverallMove) {
    const [missing, sb, mb] = remarkMissing(w, me, target.subject_id);
    if (missing) return refuse(w, 'needs_remark', 400, remarkMissingMsg(sb, mb));
  }
  // The race: the caller's insert carries UNIQUE(kpi_target_id, seq) at seq = approvals + 1, and a clash is refused as
  // MODERATE_CONFLICT (OneHR's IntegrityError branch); a snapshot alone cannot see a concurrent writer.
  const step: ModApproval = {
    action, original_value: t.effectiveValue, adjusted_value: adjusted, justification: why, acted_by: me, on_behalf: 0,
  };
  const lines = w.lines.map((x) => (x.id === kid ? { ...x, approvals: [...x.approvals, step] } : x));
  const next: ModWorld = { ...w, lines, drafts: w.drafts.filter((d) => !(d.kpi_target_id === kid && d.approver_id === me)) };
  const after = attachChains(next, [lines.find((x) => x.id === kid)!])[0]!;
  return { res: { ok: true, locked: after.locked, effectiveValue: after.effectiveValue, justification: why }, err: null, next };
}

// ---- the line manager's overall remark (_pm_manager_remark_write 99699) --------------------------------------------

/** THE one writer of an approver's own overall remark on a person (one row per subject / cycle / approver). Over 300
 * words is refused, never trimmed; screened; final once this approver's steps are all done. */
export function managerRemarkWrite(w: ModWorld, subjectId: number, remarkIn: string | null): Outcome<{ ok: true }> {
  const me = w.actor;
  const closed = w.windowClosed.pm_approve ?? null;
  if (closed) return refuse(w, 'closed', 409, closed);
  const lo = modOff(w, me, subjectId);
  if (lo) return refuse(w, 'closed', 409, lo);
  if (!w.takesPart) return refuse(w, 'forbidden', 403, reportPartRefusal('pm'));
  const mine = teamMine(me, attachChains(w, [...subjectLines(w, subjectId, false)].sort(byId)));
  if (!mine.length) return refuse(w, 'forbidden', 403);
  if (mine.every((t) => t.locked)) return refuse(w, 'locked', 409, "This person's period is already locked.");
  const remark = pyStrip(remarkIn ?? '');
  if (approverDone(me, mine)) return refuse(w, 'locked', 409, 'Your review of this person is locked -- it can\'t be changed.');
  const n = pyWords(remark);
  if (n > REVIEW_REMARK_MAX_WORDS) {
    return refuse(w, 'too_long', 400, `That's ${n} words: the limit is ${REVIEW_REMARK_MAX_WORDS}. Shorten it: it isn't saved until it fits.`);
  }
  if (remark && w.storedTextRefusal(remark, 'manager')) {
    return refuse(w, 'screened', 400, 'Reword the remark: part of it reads like an instruction rather than a remark.');
  }
  const has = w.remarks.some((m) => m.subject_id === subjectId && m.submitted_by === me);
  let remarks = w.remarks;
  if (has) remarks = remarks.map((m) => (m.subject_id === subjectId && m.submitted_by === me ? { ...m, remark } : m));
  else if (remark) remarks = [...remarks, { subject_id: subjectId, submitted_by: me, remark }];
  return { res: { ok: true }, err: null, next: { ...w, remarks } };
}

// ---- on behalf (99413-99560) ---------------------------------------------------------------------------------------

/** _behalf_part_closed for the KPI check-in (pm_results): closed, theirs to do, no late pass held, no open reopen. */
export function behalfPartClosed(w: ModWorld, cell: string, subjectId: number): boolean {
  if ((w.windowState[cell] ?? 'open') !== 'closed') return false;
  if ((cell === 'pm_results' || cell === 'tc_self') && !w.takesPart) return false;
  if (w.lateHeld) return false;
  const now = nowUtc(w);
  return !w.reopens.some((r) => r.cell === cell && r.actor_id === subjectId && r.subject_id === subjectId
    && (r.closed_at ?? null) === null && ((r.until_at ?? null) === null || r.until_at! > now));
}
/** _pm_behalf_lines: lines with no result of theirs, not locked, this approver next. */
export function behalfLines(meId: number, ts: readonly ChainedLine[]): ChainedLine[] {
  return ts.filter((t) => !t.visible && !t.locked && t.nextApprover !== null && t.nextApprover.approver_id === meId);
}

const BEHALF_CHAIR = 'Nobody can assess their KPI results on their behalf: their line manager is the Executive Chairman, '
  + 'and nobody moderates his direct reports while his Moderate tick is off. He sets their bands in his Talent Box.';

/** _pm_behalf_state: (lines, why_not), THE gate the card, its route and the Team counts share. */
export function behalfState(w: ModWorld, subjectId: number): [ChainedLine[], string | null] {
  const me = w.actor;
  if (!w.period) return [[], "There's no review open."];
  if (!w.takesPart) return [[], reportPartRefusal('pm')];
  if (chairUnmodSubject(w, subjectId)) return [[], BEHALF_CHAIR];
  if (w.buOnlyIds.includes(subjectId)) {
    return [[], 'Every KPI of theirs is a business unit result Group People fills in, so there\'s nothing to assess on their behalf.'];
  }
  // PM_LINE_ORDER: the snapshot's own order (seq, then id)
  const ts = attachChains(w, subjectLines(w, subjectId, true));
  // a BU KPI is Group People's figure, never the line manager's to assess for them
  const bu = { buLevelNames: userOf(w, subjectId) ? w.buLevelNames : [] };
  const lines = behalfLines(me, ts).filter((t) => !isBuLevel(bu, t));
  if (!lines.length || w.reviewLocked) return [[], "There's nothing of theirs waiting on you."];
  if (!behalfPartClosed(w, 'pm_results', subjectId)) return [lines, 'Their KPI check-in is theirs to submit until it closes.'];
  const closed = w.windowClosed.pm_approve ?? null;
  if (closed) return [lines, closed];
  return [lines, abilityOff(w, behalfAbility(w, me, subjectId))];
}

/** _pm_behalf_drafts: the figures this approver has typed (null figures left out). */
function behalfDrafts(w: ModWorld, lineIds: readonly number[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const d of w.drafts) {
    if (d.approver_id === w.actor && lineIds.includes(d.kpi_target_id) && d.adjusted_value !== null) out.set(d.kpi_target_id, d.adjusted_value);
  }
  return out;
}

/** _pm_behalf_draft: save the figure for one line as they type ('' clears it); nothing counts until they confirm. */
export function behalfDraft(w: ModWorld, subjectId: number, kid: number, raw: string | null): Outcome<{ preview: true }> {
  const [lines, why] = behalfState(w, subjectId);
  if (why) return refuse(w, 'closed', 409, why);
  const t = lines.find((x) => x.id === kid);
  if (!t) return refuse(w, 'not_actionable', 409, 'This KPI isn\'t yours to assess.');
  let value: number | null = null;
  if (pyStrip(raw ?? '')) {
    [value] = checkInFigure(raw, t.unit);
    if (value === null) return refuse(w, 'bad_number', 400, 'Enter a number in this KPI\'s unit.');
    const rl = ratingLineError(t, value);
    if (rl) return refuse(w, 'bad_rating', 400, rl);
  }
  const me = w.actor;
  const has = w.drafts.some((d) => d.kpi_target_id === kid && d.approver_id === me);
  const drafts = has
    ? w.drafts.map((d) => (d.kpi_target_id === kid && d.approver_id === me ? { ...d, adjusted_value: value } : d))
    : [...w.drafts, { kpi_target_id: kid, approver_id: me, adjusted_value: value, justification: null }];
  return { res: { preview: true }, err: null, next: { ...w, drafts } };
}

/** _pm_behalf_commit: every line the person never submitted gets the typed figure as this approver's step, flagged
 * on_behalf (never a result of theirs), final as a lock is. Their why (the overall remark) is required. */
export function behalfCommit(w: ModWorld, subjectId: number): Outcome<{ ok: true; n: number }> {
  const [lines, why] = behalfState(w, subjectId);
  if (why) return refuse(w, 'closed', 409, why);
  const drafts = behalfDrafts(w, lines.map((t) => t.id));
  const missing = lines.filter((t) => drafts.get(t.id) === undefined).map((t) => t.kpi_name);
  if (missing.length) return refuse(w, 'incomplete', 409, `Key in a figure for every KPI first: ${missing.join(', ')}.`);
  for (const t of lines) {
    const rl = ratingLineError(t, drafts.get(t.id)!);
    if (rl) return refuse(w, 'bad_rating', 400, `${t.kpi_name}: ${rl}`);
  }
  const me = w.actor;
  const mr = w.remarks.find((m) => m.subject_id === subjectId && m.submitted_by === me);
  if (!(mr && pyStrip(mr.remark ?? ''))) {
    return refuse(w, 'needs_remark', 409, 'Write why first: what you based these figures on. Their HOD and CEOs read it.');
  }
  const ids = new Set(lines.map((t) => t.id));
  const nextLines = w.lines.map((x) => (ids.has(x.id)
    ? { ...x, approvals: [...x.approvals, { action: 'adjust', original_value: null, adjusted_value: drafts.get(x.id)!, justification: null, acted_by: me, on_behalf: 1 }] }
    : x));
  const next: ModWorld = { ...w, lines: nextLines, drafts: w.drafts.filter((d) => !(d.approver_id === me && ids.has(d.kpi_target_id))) };
  return { res: { ok: true, n: lines.length }, err: null, next };
}

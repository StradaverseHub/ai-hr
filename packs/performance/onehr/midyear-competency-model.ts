/**
 * Mid-Year slice 5: the competency self-assessment and the line manager's review, ported from OneHR (app.py at
 * cc994df2). Parity: scripts/onehr-parity/slice_midyear_5.py runs OneHR's own code on the synthetic rows of
 * cases-midyear-5.json; test/onehr-midyear-5.test.ts asserts this file equals that fixture. The two card projections at
 * the bottom (the person's card never names the level; the manager's reads Current / Next level) are hand-cased there.
 *
 * Each person has 5 competencies a cycle (their current and next level: the job architecture's rule, loaded by the
 * import, not decided here). Who takes part is core-participation.ts (`participation(..., 'competency')`): a BG CEO's
 * hand-given user role is Full minus `competency`, so they do no self-assessment and their manager has nothing to
 * review (`takesPart` below is that answer).
 *
 * The world is the caller's working set for one transaction: the writers change it in place, as OneHR's statements
 * change the database, and the store persists it. Outside effects OneHR runs after a write (_reopen_close,
 * _late_close, _rating_record_refresh, log_activity, _feedback_lm_touch) are reported through `hooks.record`, in order.
 */

import { pyIntDecimal, pyIntStrip, pySplitWs, pyStrip as pyStripText } from './midyear-py-text';
export type Id = number | string;
export type TcAnswer = 'yes' | 'no';
export type TcStatus = 'pending' | 'submitted' | 'reviewed' | string;
export type TcSkill = { readonly id: Id; readonly title: string; readonly level: number | null; readonly category: string | null; readonly ability?: string | null };
export type TcAssignment = { readonly id: Id; readonly cycleId: Id; readonly subjectId: Id; readonly skillId: Id; readonly isFuture: boolean; readonly seq: number; addedOpen: boolean };
export type TcAssessment = {
  readonly id: Id; readonly cycleId: Id; readonly subjectId: Id; status: TcStatus; onBehalf: boolean;
  overallRemark: string | null; managerOverallRemark: string | null; reviewedBy: Id | null;
};
export type TcScore = { readonly assessmentId: Id; readonly assignmentId: Id; answer: string | null; managerAnswer: string | null; remark: string | null; managerRemark: string | null };
export type TcSectionRemark = { readonly assessmentId: Id; readonly category: string; remark: string | null; managerRemark: string | null };
export type TcWorld = {
  cycle: Id; skills: TcSkill[]; assignments: TcAssignment[]; assessments: TcAssessment[]; scores: TcScore[]; sectionRemarks: TcSectionRemark[];
  /** The store's id for a new assessment; OneHR's SQLite takes the highest id plus one. */
  nextAssessmentId?: () => Id;
};
/** The cycle's competency points (points_for(db, cid, "tc")): Demonstrate dc / dn, Developing vc / vn. */
export type TcPoints = { readonly dc: number; readonly dn: number; readonly vc: number; readonly vn: number };
export type TcHooks = {
  /** window_closed(db, cell, subject_id): the sentence why the part is closed, or null. */
  windowClosed: (cell: 'tc_self' | 'tc_approve', subjectId?: Id) => string | null;
  /** ai_draft.stored_text_refusal: true when the text reads as an instruction to the AI. */
  refuses: (text: string, who: 'self' | 'manager') => boolean;
  /** _report_takes_part(db, id, "competency"): core-participation's answer for the competency part. */
  takesPart: (subjectId: Id) => boolean;
  /** leader_ability_off(db, u, ability): the sentence when the super admin switched the seat's ability off. */
  abilityOff: (ability: 'lm.competency' | 'lm.behalf') => string | null;
  /** _tc_reports_for(db, manager, cid): the ids this manager reviews (direct reports taking part, with competencies). */
  reportIds: (managerId: Id) => readonly Id[];
  /** _behalf_part_closed(db, "tc_self", cid, id): their self-assessment window closed. */
  selfClosed: (subjectId: Id) => boolean;
  /** _tc_manager_remark_required's (from, to) potential bands, or null. */
  bandMove: (subjectId: Id) => readonly [string | null, string | null] | null;
  /** _module_off_msg("tm"): the sentence when Talent Management is off for the cycle. */
  moduleOff: () => string | null;
  /** own_view_before_release(db, viewer, cid, "pot"): their potential result is not released yet. */
  ownBeforeRelease: (viewerId: Id) => boolean;
  points: TcPoints;
  record?: (effect: string) => void;
};
export type TcUser = { readonly id: Id; readonly demo?: boolean };

/** app.py 23301-23302, 73501, 73783. */
export const TC_ANSWER_DEMONSTRATE = 'yes';
export const TC_ANSWER_DEVELOPING = 'no';
export const TC_ANSWER_LABELS: Readonly<Record<string, string>> = { yes: 'Demonstrate', no: 'Developing' };
const TC_ANSWER_MAP: Readonly<Record<string, TcAnswer>> = { yes: 'yes', demonstrate: 'yes', demonstrated: 'yes', no: 'no', developing: 'no', develop: 'no' };
/** _REVIEW_REMARK_MAX_WORDS (app.py 66576): every remark's ceiling; over it is refused, never trimmed. */
export const REVIEW_REMARK_MAX_WORDS = 300;
/** STORE_TEXT_REFUSAL (app.py 67476). */
export const STORE_TEXT_REFUSAL = "Part of that reads like an instruction to the AI rather than a note, so it wasn't saved. Please reword it.";
const PART_REFUSAL = "The competency review isn't part of this person's review this cycle.";   // _report_part_refusal 15170
const AFFIRM_STUBS = new Set(['yes', 'yeah', 'yep', 'yup', 'sure', 'ok', 'okay', 'of course', 'definitely', 'absolutely', 'i can', 'i can share',
  'yes i can', 'yes i can share', 'yes sure', 'yes please', 'yes i will', 'i will', 'i will share', 'yes of course', 'sounds good', 'will do', 'no problem']);
const COMPETENCY_NOTE_STUBS = new Set(['add example', 'add an example', 'add a note', 'add note', 'add growth example', 'add a growth example',
  'add strength example', 'prepare final submission', 'show competency list', 'show the list', 'i m done', 'no example', 'no thanks',
  'nothing to add', 'type example', 'draft with ai', 'draft it', 'draft it for me', 'help me draft']);

// --- Python's text helpers, as OneHR uses them ---
/** len(text.split()). */
export const wordCount = (text: string): number => pySplitWs(text).length;
const pyStrip = (s: string | null | undefined): string => pyStripText(s ?? '');
const cut = (s: string, n: number): string => [...s].slice(0, n).join('');
/** int(x) for the ids a form or a tool sends; null where Python raises. */
export function pyInt(x: unknown): number | null {
  if (typeof x === 'number' && Number.isFinite(x)) return Math.trunc(x);
  if (typeof x === 'boolean') return x ? 1 : 0;
  if (typeof x === 'string') {
    const n = pyIntDecimal(pyIntStrip(x));
    return n; // an int too big for a double is kept (Infinity), like `int()` that succeeds; the lookup then finds no such id
  }
  return null;
}
/** _reply_is_stub (app.py 66394): empty, under 6 characters, or a bare affirmation / tapped chip. */
export function replyIsStub(text: string | null | undefined, extra: ReadonlySet<string> = new Set()): boolean {
  const t = pyStrip(text);
  if ([...t].length < 6) return true;
  const norm = t.toLowerCase().replace(/[^a-z ]/g, ' ').split(' ').filter(Boolean).join(' ');
  return AFFIRM_STUBS.has(norm) || extra.has(norm);
}

// --- reads ---
const same = (a: Id | null | undefined, b: Id | null | undefined) => a !== null && a !== undefined && b !== null && b !== undefined && String(a) === String(b);
const skillOf = (w: TcWorld, a: TcAssignment) => w.skills.find((s) => same(s.id, a.skillId));
const assignmentsOf = (w: TcWorld, cid: Id, subjectId: Id) => w.assignments.filter((a) => same(a.cycleId, cid) && same(a.subjectId, subjectId));
export const assessmentOf = (w: TcWorld, cid: Id, subjectId: Id): TcAssessment | null =>
  w.assessments.find((t) => same(t.cycleId, cid) && same(t.subjectId, subjectId)) ?? null;
const scoreOf = (w: TcWorld, assessmentId: Id | null, assignmentId: Id) =>
  assessmentId === null ? undefined : w.scores.find((s) => same(s.assessmentId, assessmentId) && same(s.assignmentId, assignmentId));
const cmp = (a: string | number, b: string | number) => (a < b ? -1 : a > b ? 1 : 0);
const byId = (a: { id: Id }, b: { id: Id }) => Number(a.id) - Number(b.id);

export type TcRowBase = { assignment: TcAssignment; skill: TcSkill };
/** tc_assignments_for (app.py 23305): ordered by category (none last), current before next level, seq, title. */
export function tcAssignmentsFor(w: TcWorld, cid: Id, subjectId: Id): TcRowBase[] {
  const rows = assignmentsOf(w, cid, subjectId).flatMap((a) => { const skill = skillOf(w, a); return skill ? [{ assignment: a, skill }] : []; });
  return rows.sort((x, y) => cmp(x.skill.category || '~', y.skill.category || '~') || cmp(Number(x.assignment.isFuture), Number(y.assignment.isFuture))
    || cmp(x.assignment.seq, y.assignment.seq) || cmp(x.skill.title, y.skill.title));
}

/** tc_get_or_create_assessment (app.py 23322): created on first look. */
export function tcGetOrCreateAssessment(w: TcWorld, cid: Id, subjectId: Id): TcAssessment {
  const got = assessmentOf(w, cid, subjectId);
  if (got) return got;
  const id = w.nextAssessmentId ? w.nextAssessmentId() : w.assessments.reduce((m, t) => Math.max(m, Number(t.id)), 0) + 1;
  const row: TcAssessment = { id, cycleId: cid, subjectId, status: 'pending', onBehalf: false, overallRemark: null, managerOverallRemark: null, reviewedBy: null };
  w.assessments.push(row);
  return row;
}

/** tc_can_self_edit (app.py 23339): answerable while pending (or before the row exists). */
export const tcCanSelfEdit = (a: Pick<TcAssessment, 'status'> | null): boolean => a === null || a.status === 'pending';
/** _tc_self_editable (app.py 73433): a demo account skips set-up gates but a submitted assessment still locks. */
export function tcSelfEditable(u: TcUser, a: Pick<TcAssessment, 'status'> | null): boolean {
  if (u.demo) return a === null || !['submitted', 'reviewed'].includes(a.status);
  return tcCanSelfEdit(a);
}

/** tc_added_open (app.py 23351): the competencies Group People added after the person SUBMITTED, still open to them;
 *  [] while pending (the whole part is open) or reviewed (final). */
export function tcAddedOpen(w: TcWorld, subjectId: Id, cid: Id | null): TcAssignment[] {
  if (!cid) return [];
  const t = assessmentOf(w, cid, subjectId);
  if (!t || t.status !== 'submitted') return [];
  return assignmentsOf(w, cid, subjectId).filter((a) => a.addedOpen).sort(byId);
}
/** tc_row_open (app.py 23362): the only row a submitted person may answer. The null guard mirrors OneHR's `if not aid`;
 *  it is an equivalent mutant (no assignment id matches null), kept for parity. */
export const tcRowOpen = (w: TcWorld, subjectId: Id, cid: Id, assignmentId: Id | null): boolean =>
  assignmentId !== null && tcAddedOpen(w, subjectId, cid).some((a) => same(a.id, assignmentId));

/** _tc_progress (app.py 29973): (answered, assigned); a score whose assignment is gone never counts. */
export function tcProgress(w: TcWorld, cid: Id, subjectId: Id, assessmentId: Id | null): [number, number] {
  const mine = assignmentsOf(w, cid, subjectId);
  const done = mine.filter((a) => { const s = scoreOf(w, assessmentId, a.id); return !!s && s.answer !== null; }).length;
  return [done, mine.length];
}

export type TcRow = TcRowBase & { answer: string | null; managerAnswer: string | null; remark: string; managerRemark: string; effective: string | null; moderated: boolean };
export type TcGroup = { name: string; rows: TcRow[]; remark: string; managerRemark: string };
/** _tc_rows (app.py 29920): what stands is the manager's call where they made one. The person reading their OWN rows
 *  before their potential result is released sees none of the manager's calls (Chris, 23 Nov 2026). */
export function tcRows(w: TcWorld, hooks: Pick<TcHooks, 'ownBeforeRelease'>, cid: Id, subjectId: Id, assessmentId: Id | null, viewer: TcUser | null = null): { rows: TcRow[]; groups: TcGroup[] } {
  const ownOnly = viewer !== null && same(viewer.id, subjectId) && hooks.ownBeforeRelease(viewer.id);
  const rows: TcRow[] = tcAssignmentsFor(w, cid, subjectId).map((b) => {
    const s = scoreOf(w, assessmentId, b.assignment.id);
    let managerAnswer = s ? s.managerAnswer : null, managerRemark = (s ? s.managerRemark : '') || '';
    if (ownOnly) { managerAnswer = null; managerRemark = ''; }
    const answer = s ? s.answer : null;
    return { ...b, answer, managerAnswer, remark: (s ? s.remark : '') || '', managerRemark, effective: managerAnswer || answer || null,
      moderated: !!(managerAnswer && managerAnswer !== answer) };
  });
  const groups: TcGroup[] = [];
  for (const r of rows) {
    const cat = r.skill.category || 'Other';
    if (!groups.length || groups[groups.length - 1].name !== cat) {
      const sr = assessmentId === null ? undefined : w.sectionRemarks.find((x) => same(x.assessmentId, assessmentId) && x.category === cat);
      groups.push({ name: cat, rows: [], remark: (sr ? sr.remark : '') || '', managerRemark: ownOnly ? '' : ((sr ? sr.managerRemark : '') || '') });
    }
    groups[groups.length - 1].rows.push(r);
  }
  return { rows, groups };
}

/** tc_score / _tc_rows_score (app.py 23367 / 23399): [score, max]; max counts EVERY assigned competency; Developing earns
 *  vc / vn; null score when nothing is answered. 'self' of an assessment made on their behalf has no figure. */
export function tcScore(w: TcWorld, points: TcPoints, assessmentId: Id, source: 'self' | 'effective' | 'manager' = 'effective'): [number | null, number] {
  const t = w.assessments.find((x) => same(x.id, assessmentId));
  const src: 'self' | 'effective' | 'manager' | 'none' = source === 'self' && t?.onBehalf ? 'none' : source;
  const rows = t ? assignmentsOf(w, t.cycleId, t.subjectId) : [];
  let score = 0, max = 0, answered = 0;
  for (const a of rows) {
    const weight = a.isFuture ? points.dn : points.dc;
    max += weight;
    const s = scoreOf(w, assessmentId, a.id);
    const answer = s?.answer ?? null, man = s?.managerAnswer ?? null;
    const ans = src === 'none' ? null : src === 'self' ? answer : src === 'manager' ? man : (man || answer);
    if (ans === null || ans === undefined) continue;
    answered += 1;
    if (ans === TC_ANSWER_DEMONSTRATE) score += weight;
    else if (ans === TC_ANSWER_DEVELOPING) score += a.isFuture ? points.vn : points.vc;
  }
  return answered === 0 ? [null, max] : [score, max];
}

// --- the person ---
export type TcContext = { cid: Id; assessment: TcAssessment | null; rows: TcRow[]; groups: TcGroup[]; done: number; total: number; status: TcStatus; editable: boolean; addedOnly: boolean };
/** _tc_context (app.py 73445), the read (create=False): once submitted with a competency added since, ONLY the new
 *  competencies show, open for answers. */
export function tcContext(w: TcWorld, hooks: Pick<TcHooks, 'ownBeforeRelease'>, u: TcUser): TcContext | null {
  const cid = w.cycle;
  if (!tcAssignmentsFor(w, cid, u.id).length) return null;
  const assessment = assessmentOf(w, cid, u.id);
  const aid = assessment ? assessment.id : null;
  let { rows, groups } = tcRows(w, hooks, cid, u.id, aid, u);
  let [done, total] = tcProgress(w, cid, u.id, aid);
  let editable = tcSelfEditable(u, assessment);
  const added = new Set(assessment ? tcAddedOpen(w, u.id, cid).map((a) => String(a.id)) : []);
  const addedOnly = added.size > 0;
  if (addedOnly) {
    rows = rows.filter((r) => added.has(String(r.assignment.id)));
    groups = groups.map((g) => ({ ...g, rows: g.rows.filter((r) => added.has(String(r.assignment.id))) })).filter((g) => g.rows.length);
    total = rows.length;
    done = rows.filter((r) => r.answer === 'yes' || r.answer === 'no').length;
    editable = true;
  }
  return { cid, assessment, rows, groups, done, total, status: assessment ? assessment.status : 'pending', editable, addedOnly };
}

export type TcResult = { ok: true; competency: string; answer: string; answered: number; total: number } | { ok: false; error: string };
/** _tc_tool_set_competency (app.py 73797): THE person's answer writer (the card's Save, the chat's tool, save-all).
 *  Submitted: only a competency added since is open. A tapped chip as a note is dropped; the note is COALESCEd, so
 *  re-answering never wipes an earlier one. Any combination of a competency's two levels is the person's to give. */
export function tcSetCompetency(w: TcWorld, hooks: TcHooks, u: TcUser, cid: Id, args: { assignment_id?: unknown; answer?: unknown; note?: unknown }): TcResult {
  const closed = hooks.windowClosed('tc_self');
  if (closed) return { ok: false, error: closed };
  const assessment = tcGetOrCreateAssessment(w, cid, u.id);
  const aid = pyInt(args.assignment_id);
  if (!tcSelfEditable(u, assessment) && !tcRowOpen(w, u.id, cid, aid)) return { ok: false, error: 'your assessment is already submitted' };
  if (aid === null) return { ok: false, error: 'need an assignment_id' };
  const row = assignmentsOf(w, cid, u.id).find((a) => same(a.id, aid));
  const skill = row && skillOf(w, row);
  if (!row || !skill) return { ok: false, error: 'that competency is not on your list' };
  const ans = TC_ANSWER_MAP[pyStrip(typeof args.answer === 'string' ? args.answer : '').toLowerCase()];
  if (ans !== 'yes' && ans !== 'no') return { ok: false, error: 'answer must be Demonstrate (yes) or Developing (no)' };
  let note: string | null = pyStrip(typeof args.note === 'string' ? args.note : '') || null;
  if (note && replyIsStub(note, COMPETENCY_NOTE_STUBS)) note = null;
  if (hooks.refuses(note ?? '', 'self')) return { ok: false, error: STORE_TEXT_REFUSAL };
  const s = scoreOf(w, assessment.id, row.id);
  if (s) { s.answer = ans; s.remark = note ?? s.remark; } else w.scores.push({ assessmentId: assessment.id, assignmentId: row.id, answer: ans, managerAnswer: null, remark: note, managerRemark: null });
  const [answered, total] = tcProgress(w, cid, u.id, assessment.id);
  return { ok: true, competency: skill.title, answer: TC_ANSWER_LABELS[ans], answered, total };
}

/** _card_remark_text_error (app.py 67346): over 300 words is refused (never trimmed); an instruction to the AI is refused. */
export function cardRemarkTextError(text: string, refuses: TcHooks['refuses']): [string, string] | null {
  const n = wordCount(text);
  if (n > REVIEW_REMARK_MAX_WORDS) return ['too_long', `That's ${n} words -- keep it to about 100 (the limit is ${REVIEW_REMARK_MAX_WORDS}) and it saves.`];
  if (text && refuses(text, 'self')) return ['not_a_remark', "That doesn't read as a remark, so it wasn't saved."];
  return null;
}
/** _tc_write_overall_note (app.py 73924): THE write of the person's overall remark; empty clears it. The 2,000-character
 *  cut is the column's own guard behind the 300-word refusal every caller runs first. */
export function tcWriteOverallNote(a: TcAssessment, text: string | null): void {
  a.overallRemark = cut(pyStrip(text), 2000) || null;
}

export type TcRemarkGate = { required: boolean; written: boolean; all_answered: boolean; all_developing: boolean };
/** _tc_remark_gate (app.py 74059): the one overall remark is REQUIRED from everyone before submit (Chris, 2026-09-24);
 *  not required only when nothing is assigned, or for competencies added after they submitted (asked once). */
export function tcRemarkGate(w: TcWorld, hooks: Pick<TcHooks, 'ownBeforeRelease'>, u: TcUser): TcRemarkGate {
  const ctx = tcContext(w, hooks, u);
  // `!ctx.rows.length` mirrors OneHR; equivalent here since tcContext is already null with nothing assigned.
  if (ctx === null || !ctx.rows.length) return { required: false, written: false, all_answered: false, all_developing: false };
  const answers = ctx.rows.map((r) => r.answer);
  const allAnswered = answers.every((a) => a === 'yes' || a === 'no');
  if (ctx.addedOnly) return { required: false, written: true, all_answered: allAnswered, all_developing: false };
  const own = assessmentOf(w, w.cycle, u.id);
  return { required: true, written: !!pyStrip(own?.overallRemark ?? ''), all_answered: allAnswered, all_developing: answers.every((a) => a === 'no') };
}

type Done = [boolean, string | null];
/** _tc_submit (app.py 30307): every competency answered, then submitted. Submitted already with an added competency
 *  open: only it is submitted now (_tc_submit_added). */
export function tcSubmit(w: TcWorld, hooks: TcHooks, cid: Id, u: TcUser, a: TcAssessment): Done {
  const closed = hooks.windowClosed('tc_self');
  if (closed) return [false, closed];
  if (!tcCanSelfEdit(a)) {
    if (tcAddedOpen(w, u.id, cid).length) return tcSubmitAdded(w, hooks, cid, u, a);
    return [false, 'Your technical competency assessment has already been submitted.'];
  }
  const [done, total] = tcProgress(w, cid, u.id, a.id);
  if (!total || done < total) return [false, `Answer all ${total} competencies before submitting — ${total - done} still blank.`];
  a.status = 'submitted';
  for (const e of ['_reopen_close', '_late_close', '_rating_record_refresh', 'log_activity']) hooks.record?.(e);
  return [true, null];
}
/** _tc_submit_added (app.py 30334): the added competencies answered, then closed; status, remark and every other answer
 *  and the manager's review stay as they were. */
export function tcSubmitAdded(w: TcWorld, hooks: TcHooks, cid: Id, u: TcUser, a: TcAssessment): Done {
  const rows = tcAddedOpen(w, u.id, cid);
  if (!rows.length) return [true, null];
  const blank = rows.filter((r) => { const s = scoreOf(w, a.id, r.id); return !s || s.answer === null; });
  if (blank.length) return [false, `Answer the new competenc${rows.length === 1 ? 'y' : 'ies'} before submitting -- ${blank.length} still blank.`];
  for (const r of assignmentsOf(w, cid, u.id)) if (r.addedOpen) r.addedOpen = false;
  for (const e of ['_late_close', '_rating_record_refresh', 'log_activity']) hooks.record?.(e);
  return [true, null];
}
/** _tc_do_submit (app.py 74607): THE journey submit (the Submit button and the typed confirm, the person's own act). */
export function tcDoSubmit(w: TcWorld, hooks: TcHooks, u: TcUser, cid: Id): Done {
  const off = hooks.moduleOff();
  if (off) return [false, off];
  if (!tcAssignmentsFor(w, cid, u.id).length) return [false, 'You have no competencies to submit this cycle.'];
  const a = tcGetOrCreateAssessment(w, cid, u.id);
  if (!tcCanSelfEdit(a) && tcAddedOpen(w, u.id, cid).length) return tcSubmit(w, hooks, cid, u, a);
  const rg = tcRemarkGate(w, hooks, u);
  if (rg.required && !rg.written) {
    return [false, "Please add your overall remark first -- about 100 words on your strengths and the areas you're still developing. "
      + "Your manager reads it with your ratings, and it's carried into your development plan."];
  }
  return tcSubmit(w, hooks, cid, u, a);
}

// --- the line manager ---
export type TcErr = { reason: string; code: number; msg?: string; blank?: number; from?: string | null; to?: string | null };
type Out<T> = [T | null, TcErr | null];
const isReport = (hooks: TcHooks, u: TcUser, subjectId: Id) => hooks.reportIds(u.id).some((x) => same(x, subjectId));

/** _tc_behalf_state (app.py 30477): null when the line manager may set the levels on their behalf now (their
 *  self-assessment closed with nothing submitted; Chris, 2026-10-26), else why not. */
export function tcBehalfState(w: TcWorld, hooks: TcHooks, u: TcUser, cid: Id, subjectId: Id, status?: TcStatus | null): string | null {
  let st = status ?? null;
  if (status === undefined || status === null) st = assessmentOf(w, cid, subjectId)?.status ?? null;
  if (!hooks.takesPart(subjectId)) return PART_REFUSAL;
  if (st === 'submitted' || st === 'reviewed') return 'They submitted their self-assessment.';
  if (!hooks.selfClosed(subjectId)) return 'Their self-assessment is theirs to submit until it closes.';
  const closed = hooks.windowClosed('tc_approve', subjectId);
  if (closed) return closed;
  if (!isReport(hooks, u, subjectId)) return "They aren't someone whose competency you review.";
  return hooks.abilityOff('lm.behalf');
}

/** The opening gates every manager writer shares (_tc_override_one / _tc_approve_assessment / _tc_manager_remark_write):
 *  window, the seat's ability, out means out, their report. */
function managerGates(w: TcWorld, hooks: TcHooks, u: TcUser, cid: Id, subjectId: Id): { behalf: boolean; err: TcErr | null } {
  const closed = hooks.windowClosed('tc_approve', subjectId);
  if (closed) return { behalf: false, err: { reason: 'closed', code: 409, msg: closed } };
  const behalf = tcBehalfState(w, hooks, u, cid, subjectId) === null;
  const off = hooks.abilityOff(behalf ? 'lm.behalf' : 'lm.competency');
  if (off) return { behalf, err: { reason: 'closed', code: 409, msg: off } };
  if (!hooks.takesPart(subjectId)) return { behalf, err: { reason: 'forbidden', code: 403, msg: PART_REFUSAL } };
  if (!isReport(hooks, u, subjectId)) return { behalf, err: { reason: 'forbidden', code: 403 } };
  return { behalf, err: null };
}

/** _tc_override_one (app.py 30434): the manager's call on ONE competency (page and agent share it). */
export function tcOverrideOne(w: TcWorld, hooks: TcHooks, u: TcUser, cid: Id, subjectId: Id, aid: Id | null, answer: string | null, remark: string | null): Out<{ ok: true; competency: string; answer: string | null }> {
  const g = managerGates(w, hooks, u, cid, subjectId);
  if (g.err) return [null, g.err];
  const a = tcGetOrCreateAssessment(w, cid, subjectId);
  if (a.status !== 'submitted' && !g.behalf) return [null, { reason: 'not_reviewable', code: 409 }];
  const row = aid === null ? undefined : assignmentsOf(w, cid, subjectId).find((x) => same(x.id, aid));
  const skill = row && skillOf(w, row);
  if (!row || !skill) return [null, { reason: 'not_theirs', code: 403 }];
  if (answer !== null && answer !== 'yes' && answer !== 'no') return [null, { reason: 'bad_answer', code: 400 }];
  if (hooks.refuses(remark ?? '', 'manager')) return [null, { reason: 'screened', code: 400, msg: STORE_TEXT_REFUSAL }];
  const s = scoreOf(w, a.id, row.id);
  if (s) { s.managerAnswer = answer ?? s.managerAnswer; s.managerRemark = remark; } else w.scores.push({ assessmentId: a.id, assignmentId: row.id, answer: null, managerAnswer: answer, remark: null, managerRemark: remark });
  return [{ ok: true, competency: skill.title, answer: answer ? TC_ANSWER_LABELS[answer] ?? null : null }, null];
}

/** _tc_behalf_approve (app.py 30499): their manager's answer on EVERY competency (what they saved never stands in) and
 *  the manager's remark, then reviewed and on_behalf (no self figure). */
function tcBehalfApprove(w: TcWorld, hooks: TcHooks, u: TcUser, cid: Id, subjectId: Id, a: TcAssessment): Out<{ ok: true; reviewed: true; on_behalf: true }> {
  const { rows } = tcRows(w, hooks, cid, subjectId, a.id);
  const blank = rows.filter((r) => r.managerAnswer !== 'yes' && r.managerAnswer !== 'no');
  if (!rows.length || blank.length) return [null, { reason: 'incomplete', code: 409, blank: blank.length, msg: `Set every competency first: ${blank.length} still to set.` }];
  if (!pyStrip(a.managerOverallRemark)) {
    return [null, { reason: 'needs_remark', code: 409, msg: "Write your remark first: where they're strong, where they need to grow, and what you based it on." }];
  }
  a.status = 'reviewed'; a.reviewedBy = u.id; a.onBehalf = true;
  for (const e of ['_rating_record_refresh', 'log_activity', '_feedback_lm_touch']) hooks.record?.(e);
  return [{ ok: true, reviewed: true, on_behalf: true }, null];
}

/** _tc_approve_assessment (app.py 30523): the lock. A competency Group People added after they submitted, still open,
 *  blocks it; every competency needs a standing answer; a move of their potential band needs the manager's remark. */
export function tcApproveAssessment(w: TcWorld, hooks: TcHooks, u: TcUser, cid: Id, subjectId: Id): Out<{ ok: true; reviewed: true; on_behalf?: true }> {
  const g = managerGates(w, hooks, u, cid, subjectId);
  if (g.err) return [null, g.err];
  const a = tcGetOrCreateAssessment(w, cid, subjectId);
  if (g.behalf) return tcBehalfApprove(w, hooks, u, cid, subjectId, a);
  if (a.status !== 'submitted') return [null, { reason: 'not_submitted', code: 409 }];
  const open = tcAddedOpen(w, subjectId, cid);
  if (open.length) {
    const names = [...new Set(open.map((r) => skillOf(w, r)?.title).filter((t): t is string => t !== undefined))];
    return [null, { reason: 'added_open', code: 409, msg: `They still have ${open.length === 1 ? 'a competency' : `${open.length} competencies`} to answer that Group People added after they submitted: ${names.map((n) => `“${n}”`).join(', ')}. You can approve once they have answered and submitted it.` }];
  }
  const { rows } = tcRows(w, hooks, cid, subjectId, a.id);
  const blank = rows.filter((r) => !r.effective);
  if (blank.length) return [null, { reason: 'incomplete', code: 409, blank: blank.length }];
  const mv = hooks.bandMove(subjectId);
  const [from, to] = mv ?? [null, null];
  if (from && to && from !== to && !pyStrip(a.managerOverallRemark)) {
    return [null, { reason: 'needs_remark', code: 409, from, to, msg: `Your calls move their potential ${from} → ${to}: add your remark on why before you lock.` }];
  }
  a.status = 'reviewed'; a.reviewedBy = u.id;
  for (const e of ['_reopen_close', '_late_close', '_rating_record_refresh', 'log_activity', '_feedback_lm_touch']) hooks.record?.(e);
  return [{ ok: true, reviewed: true }, null];
}

/** _tc_manager_remark_write (app.py 81167): the manager's own remark; over 300 words refused, never trimmed; screened;
 *  empty clears; nothing once locked. */
export function tcManagerRemarkWrite(w: TcWorld, hooks: TcHooks, u: TcUser, cid: Id, subjectId: Id, text: string | null): Out<{ ok: true; words: number }> {
  const g = managerGates(w, hooks, u, cid, subjectId);
  if (g.err) return [null, g.err];
  const a = g.behalf ? tcGetOrCreateAssessment(w, cid, subjectId) : assessmentOf(w, cid, subjectId);
  if (!a || (a.status !== 'submitted' && !g.behalf)) {
    return [null, { reason: 'not_reviewable', code: 409, msg: a && a.status === 'reviewed' ? "Your review of this person is locked -- it can't be changed." : "This assessment isn't awaiting your review." }];
  }
  const remark = pyStrip(text);
  const n = wordCount(remark);
  if (n > REVIEW_REMARK_MAX_WORDS) return [null, { reason: 'too_long', code: 400, msg: `That's ${n} words: the limit is ${REVIEW_REMARK_MAX_WORDS}. Shorten it: it isn't saved until it fits.` }];
  if (remark && hooks.refuses(remark, 'manager')) return [null, { reason: 'screened', code: 400, msg: 'Reword the remark: part of it reads like an instruction rather than a remark.' }];
  a.managerOverallRemark = remark || null;
  return [{ ok: true, words: n }, null];
}

// --- the two cards (hand-cased in the vitest file) ---
export type PersonCardItem = { assignmentId: Id; title: string; answer: string | null; answerLabel: string | null; note: string };
/** The person's competency card (_competency_overview, app.py 73528): their own items with their own answers. It never
 *  names the level: no level number and no current / next marker reach the card (Chris; OneHR's payload carries both
 *  for its page script, which never shows them; this projection leaves them out so no screen can). */
export function personCardItems(ctx: TcContext): { category: string; items: PersonCardItem[] }[] {
  return ctx.groups.map((g) => ({ category: g.name, items: g.rows.map((r) => ({ assignmentId: r.assignment.id, title: r.skill.title,
    answer: r.answer, answerLabel: r.answer ? TC_ANSWER_LABELS[r.answer] ?? null : null, note: r.remark.trim() })) }));
}

export type ManagerCardItem = { id: Id; title: string; level: 'current' | 'next'; levelN: number | null; levelLabel: 'Current level' | 'Next level';
  reportAnswer: string | null; reportRemark: string; modAnswer: string | null; modRemark: string; actionable: boolean };
/** The manager's card for one report (_journey_team_tm_data, app.py 81204): each item reads Current / Next level (two
 *  cards can share a title); their answers show once SUBMITTED (a draft is private), or as saved-not-submitted when the
 *  manager sets them on their behalf; their remarks only once submitted. Actionable: submitted, or on behalf open. */
export function managerCardItems(w: TcWorld, hooks: TcHooks, u: TcUser, cid: Id, subjectId: Id): { items: ManagerCardItem[]; canApprove: boolean } {
  const a = assessmentOf(w, cid, subjectId);
  const status = a ? a.status : null;
  const ob = !!(a && a.onBehalf);
  const unsub = status !== 'submitted' && status !== 'reviewed';
  const behalfOpen = unsub && tcBehalfState(w, hooks, u, cid, subjectId, status) === null;
  const actionable = status === 'submitted' || behalfOpen;
  const shared = (status === 'submitted' || status === 'reviewed') && !ob;
  const saved = behalfOpen || ob;
  const { rows } = tcRows(w, hooks, cid, subjectId, a ? a.id : null);
  const items = rows.map((r): ManagerCardItem => ({ id: r.assignment.id, title: r.skill.title, level: r.assignment.isFuture ? 'next' : 'current',
    levelN: r.skill.level, levelLabel: r.assignment.isFuture ? 'Next level' : 'Current level', reportAnswer: shared || saved ? r.answer : null,
    reportRemark: shared ? r.remark : '', modAnswer: r.managerAnswer, modRemark: r.managerRemark, actionable }));
  const canApprove = (status === 'submitted' && rows.length > 0 && rows.every((r) => !!r.effective))
    || (behalfOpen && rows.length > 0 && rows.every((r) => r.managerAnswer === 'yes' || r.managerAnswer === 'no'));
  return { items, canApprove };
}

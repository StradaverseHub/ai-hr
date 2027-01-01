// Mid-Year slice 7d: the journey agent's system prompt, ported from OneHR at cc994df2, level with 1be8eeee.
// Line numbers below are cc994df2's; the words file is written from 1be8eeee.
//   `_journey_agent_system`   app.py 78704-79000   (the whole prompt, every branch)
//   `_journey_oneway_prompt`  app.py 78673-78700   (the 2027 one-way paragraph)
//   `_journey_gradeh_prompt`  app.py 78230-78315   (Grade H seats)
//   `_fb_remark_why`          app.py 77333         (why a 360 remark is required)
//   `_journey_idp_locked`     app.py 77702         (the Career Plan order gate)
//   `s27_mail_words`          app.py 72871         (email promises follow the super admin's 2027 switch)
// OneHR's words are NOT typed here: midyear-journey-prompt-source.json is written from app.py by
// scripts/onehr-parity/gen_midyear_journey_prompt.py (`--check` fails if stale).
//
// What is a HOOK, not ported (they read the database or are separate slices): the stage rail (`_journey_live_stages`,
// `_journey_chat_stage_keys`), the current stage's own task text (`_journey_stage_task`), the carry-forward memory
// (`_journey_memory`), the CSF line (`CSFK.agent_line`), the late-pass note (`_late_note_for`), the Grade H audiences
// (`gradeh_audiences`), the leader views (`_journey_leader_views`, `_view_short`), `career27_ye`, `_mfa_security_shown`,
// `history_cycles`, `_review_manages(_team)`, `is_chair`, `_fb_step`, `_feedback_assignments`. Each arrives as a typed fact on
// JourneyPromptInput; the caller reads them in ONE batched read per request, never per person.
//
// Privacy by construction (OneHR: past talent status is never on a page, the page never computes the Total KPI score): the only
// facts about the person are the five in JourneyFacts. The type has no talent-status or KPI-score field and the builder copies
// those five by name, so a stray field on the caller's object cannot reach the prompt.
//
// LIST_REPLY_RULE is NOT in the journey prompt: OneHR adds it only to the leader agents (app.py 86868, 102956, 103112, 196332).
// AGENT_SCOPE_GUARD is appended to EVERY variant (app.py 78946), after the chair brief and before the JUST SAVED / SUBMITTED steers.
import { PyFloat, pyFloatRepr } from './midyear-kpi-import-model';
import { AGENT_SCOPE_GUARD } from './midyear-agent-text';
import source from './midyear-journey-prompt-source.json';

const T = source.text as Record<string, string>;
const REVIEW_OPEN = 'open';
const REVIEW_WAITING = 'waiting';
const REVIEW_DONE = 'done';

/** Python's `"..." % args` for `%s` (and `%%`) only: the one form OneHR's prompt templates use. */
export function pyFmt(template: string, ...args: unknown[]): string {
  let i = 0;
  return template.replace(/%([s%])/g, (_m, c: string) => (c === '%' ? '%' : String(args[i++])));
}

/** A Python float (the one shared class: `json.dumps` prints a whole one with ".0"). */
export { PyFloat };

type Json = null | boolean | number | string | PyFloat | Json[] | { [k: string]: Json };

/** Python's `json.dumps(x, ensure_ascii=False)`: separators ", " and ": ", keys in insertion order. */
export function jsonDumps(v: Json): string {
  if (v === null) return 'null';
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'number') return Number.isInteger(v) ? BigInt(v).toString() : pyFloatRepr(v); // an int, or a float as Python's repr writes it
  if (v instanceof PyFloat) return pyFloatRepr(v.v);
  if (Array.isArray(v)) return '[' + v.map(jsonDumps).join(', ') + ']';
  return '{' + Object.entries(v).map(([k, x]) => JSON.stringify(k) + ': ' + jsonDumps(x)).join(', ') + '}';
}

/** `_S27_MAIL_OFF` (app.py 72856). */
const MAIL_OFF = source.mailOff as unknown as ReadonlyArray<readonly [string, string]>;

/** `s27_mail_words` (app.py 72871): unchanged while the 2027 email switch is on; with it off each email promise reads its no-email words.
 *  OneHR also returns the text as is outside an app context: here the switch is always a fact (`mailOn`). */
export function s27MailWords(text: string, mailOn: boolean): string {
  if (!text || mailOn) return text;
  let out = text;
  for (const [on, off] of MAIL_OFF) out = out.split(on).join(off);
  return out;
}

/** `_fb_remark_why` (app.py 77333). */
export function fbRemarkWhy(reason: string | null | undefined, name: string): string {
  return pyFmt(reason === 'all_developing' ? T.whyAllDeveloping : T.whyHigh, name);
}

export interface JourneyStageRow { group?: string; key: string; state: string }

/** `_journey_idp_locked` (app.py 77702): the Career Plan waits for the KPI check-in and the competency self-assessment. */
export function journeyIdpLocked(st: { participant?: boolean; stages: readonly JourneyStageRow[] }): boolean {
  if (!(st.participant ?? true)) return false;
  return st.stages.some(
    (x) => x.group === 'self' && ['account', 'checkin', 'competency'].includes(x.key)
      && (x.state === REVIEW_OPEN || x.state === REVIEW_WAITING),
  );
}

/** `_journey_gradeh_prompt` (app.py 78230): "" for no seat; `dept` = a HOD who has a Department Review. */
export function journeyGradehPrompt(aud: readonly string[], dept = true): string {
  if (aud.length === 0) return '';
  const seats: string[] = [];
  if (aud.includes('lm')) seats.push(T.ghLm);
  if (aud.includes('hod')) seats.push((dept ? T.ghHodDept : T.ghHodNoDept) + T.ghHodTail);
  if (aud.includes('buceo')) seats.push(T.ghBuceo);
  if (aud.includes('staff')) seats.push(T.ghStaff);
  if (aud.includes('offline')) seats.push(T.ghOffline);
  if (aud.includes('hod') || aud.includes('buceo')) seats.push(T.ghRoom);
  return T.ghHead + seats.join(' ') + T.ghTail;
}

/** `_journey_oneway_prompt` (app.py 78673): the 2027 one-way Early Year paragraph. `flowActive` = a cycle exists AND its 2027 flow is active. */
export function journeyOnewayPrompt(o: { s27CycleExists: boolean; flowActive: boolean; mailOn: boolean; idpMailOn?: boolean }): string {
  if (!o.s27CycleExists) return T.onewayNoCycle + T.onewayTail; // no s27_mail_words here: OneHR never passes this branch through it
  return s27MailWords(pyFmt(T.onewayCycle, o.flowActive ? T.onewayOpen : '') + (o.idpMailOn ? source.idpMailLine : '') + ' ' + T.onewayTail, o.mailOn);
}

/** The five facts about the person the prompt may carry. There is deliberately NO talent-status or KPI-score field. */
export interface JourneyFacts {
  name: string;
  current_role: string | null;
  job_grade: string | null;
  department: string | null;
  business_group: string | null;
}

export interface JourneyUser {
  /** `welcome_identity(u)["first_name"]`. */
  firstName: string | null;
  fullName: string | null;
  jobTitle: string | null;
  jobGrade: number | string | null;
  department: string | null;
  businessGroup: string | null;
}

const orNull = (s: string | null | undefined): string | null => (s ?? '').trim() || null;

/** The `facts` dict of `_journey_agent_system` (app.py 78727-78733). Copies the five fields by name and nothing else. */
export function buildJourneyFacts(u: JourneyUser): JourneyFacts {
  const first = (u.firstName ?? '') || 'there';
  return {
    name: (u.fullName ?? '').trim() || first,
    current_role: orNull(u.jobTitle),
    job_grade: u.jobGrade !== null && u.jobGrade !== undefined ? `JG${u.jobGrade}` : null,
    department: orNull(u.department),
    business_group: orNull(u.businessGroup),
  };
}

export interface JourneyLiveStage { key: string; short: string; state: string }
export interface JourneyFeedbackRow { assignmentId: number | string; name: string; status: string }
export interface JourneyFbStep { step: string; remarkReason?: string | null }

export interface JourneyPromptInput {
  user: JourneyUser;
  liveStages: readonly JourneyLiveStage[]; // `_journey_live_stages(st)`
  chatKeys: readonly string[]; // `_journey_chat_stage_keys(st)`
  idpLocked: boolean; // `journeyIdpLocked(st)`
  activeStage: string | null;
  focusSubject?: number | string | null;
  isOpener?: boolean;
  period: { name: string | null } | null; // `st["period"]`
  yearEnd: boolean; // `_journey_year_end(st)`
  career27Ye: boolean;
  mfaShown: boolean;
  hasHistory: boolean;
  s27CycleExists: boolean;
  flowActive: boolean;
  mailOn: boolean;
  /** `idp27_email_on()`: the 70-20-10 check-in emails are switched on, so the prompt may promise them (off until that switch is). */
  idpMailOn?: boolean;
  stageTask: string; // `_journey_stage_task(...)`
  gradehAud: readonly string[]; // `gradeh_audiences`
  leaderViews: readonly string[]; // `_journey_leader_views`
  viewShort: Readonly<Record<string, string>>; // `_VIEW_SHORT` members, as `_view_short` shows them to THIS login
  manages: boolean; // `_review_manages`
  managesTeam: boolean; // `_review_manages_team`
  lateUntil: string | null; // `_late_note_for(...)["until"]`, null for none
  memory: string | null; // `_journey_memory`
  csfLine: string | null; // `CSFK.agent_line`
  isChair: boolean;
  /** `_journey_acreq_welcome(db, u)` has words: AI+ Learning holds a course required of them (its own slice; false until it is ported). */
  requiredCourse?: boolean;
  /** `_idp_goal_comps(db, u)[0]` is not empty: a goal card has competencies to pick in its "Builds" box. */
  goalComps?: boolean;
  justSaved?: { kind: string; name: string; id: number | string } | null;
  justSubmitted?: { type?: string; label: string } | null;
  fbStep: (assignmentId: number | string) => JourneyFbStep; // `_fb_step`
  feedbackAssignments: readonly JourneyFeedbackRow[]; // `_feedback_assignments`
}

/** `_journey_agent_system` (app.py 78704-79000): ONE stage-aware system prompt, parts joined by a blank line. */
export function journeyAgentSystem(i: JourneyPromptInput): string {
  const first = (i.user.firstName ?? '') || 'there';
  const stageMap: Json = i.liveStages.map((x) => ({
    stage: x.short,
    where: (source.stateWord as Record<string, string>)[x.state] ?? x.state,
    current: x.key === i.activeStage,
  }));
  const activeLabel = i.liveStages.find((x) => x.key === i.activeStage)?.short ?? 'your review';
  const locked = i.idpLocked;
  const movable = i.chatKeys.filter((k) => !(k === 'career_plan' && locked));
  const activeState = i.liveStages.find((x) => x.key === i.activeStage)?.state ?? null;
  const facts = buildJourneyFacts(i.user) as unknown as Json;

  const parts: string[] = [
    pyFmt(T.intro, first),
    T.voice,
    T.about + jsonDumps(facts) + T.aboutAsk,
    T.journey + jsonDumps(stageMap),
    pyFmt(T.current, activeLabel, movable.join(', ') || '(none)', i.career27Ye ? '' : ', or sharing a plan'),
    T.switch,
    T.locked,
    T.notWorking,
    T.whatsNew,
    i.mfaShown ? T.signinMfa : T.signinPlain,
    ...(i.hasHistory ? [T.history] : []),
    T.early,
    journeyOnewayPrompt({ s27CycleExists: i.s27CycleExists, flowActive: i.flowActive, mailOn: i.mailOn, idpMailOn: i.idpMailOn }),
    ...(i.requiredCourse ? [T.requiredCourse] : []),
    T.searchKb,
    pyFmt(T.stageHead, activeLabel) + i.stageTask,
  ];
  const before = (text: string): void => { parts.splice(parts.length - 1, 0, text); };

  const gh = journeyGradehPrompt(i.gradehAud, i.gradehAud.includes('hod') && i.leaderViews.includes('dept'));
  if (gh) before(gh);
  if (activeState === REVIEW_DONE) {
    const remaining = i.liveStages
      .filter((x) => movable.includes(x.key) && x.key !== i.activeStage && (x.state === REVIEW_OPEN || x.state === REVIEW_WAITING))
      .map((x) => x.short);
    if (remaining.length > 0) before(pyFmt(T.doneRemaining, activeLabel, remaining.join(', ')));
    else before(pyFmt(T.doneNone, activeLabel) + (i.manages ? T.doneManager : ''));
  }
  if (i.activeStage && i.lateUntil) before(pyFmt(T.moreTime, i.lateUntil));
  if (locked) before(T.order);
  if (i.isOpener) {
    const pname = i.period ? ((i.period.name ?? '').replace(/\s*\([^)]*\)/g, '').trim() || 'this period') : 'this period';
    const ye = i.yearEnd;
    const mods = ye ? T.modsYe : T.modsMy;
    const order = ye ? T.orderYe : T.orderMy;
    const lv = i.leaderViews.filter((v) => v in i.viewShort).map((v) => i.viewShort[v]);
    const team = i.manages
      ? pyFmt(T.team, i.managesTeam ? 'Mine / Team' : 'Mine', lv.length > 0 ? pyFmt(T.teamCalib, lv.join(' / ')) : '')
      : '';
    before(pyFmt(T.opening, first, ye ? T.openYe : T.openMy, ye ? T.flowYe : T.flowMy, mods, team, order, pname, activeLabel));
  }
  if (i.activeStage === 'career_plan' && i.goalComps) before(T.goalCards);
  if (i.memory) parts.push(i.memory);
  parts.push(T.crossStage);
  parts.push(pyFmt(T.signingOff, i.career27Ye ? T.signCp27 : T.signCpOld, i.career27Ye ? '' : T.signOrCp, i.career27Ye ? T.signCpNever : ''));
  if (i.csfLine) parts.push(i.csfLine);
  parts.push(source.widgetHereLine);
  if (i.isChair) parts.push(source.chairMineBrief);
  parts.push(AGENT_SCOPE_GUARD);

  const js = i.justSaved;
  if (js) {
    if (js.kind === 'reflection') {
      parts.push(pyFmt(T.savedReflection, js.name));
    } else if (js.kind === 'feedback') {
      const jfs = i.fbStep(js.id);
      const next: Record<string, string> = {
        evaluate: T.nextEvaluate,
        remark: pyFmt(T.nextRemark, jfs.remarkReason === 'all_developing' ? T.allDeveloping : T.ratingHigh, js.name,
          fbRemarkWhy(jfs.remarkReason, js.name)),
        submit: pyFmt(T.nextSubmit, js.id),
      };
      parts.push(pyFmt(T.savedFeedback, js.name, Object.hasOwn(next, jfs.step) ? next[jfs.step] : T.ackFallback));
    }
  }
  const jsub = i.justSubmitted;
  if (jsub) {
    let next = T.subDefault;
    if (jsub.type === 'feedback_confirm') {
      const open = i.feedbackAssignments.filter((x) => x.status !== 'submitted');
      const row = open.find((x) => x.assignmentId === i.focusSubject) ?? open[0] ?? null;
      if (!row) next = T.subNone;
      else if (i.fbStep(row.assignmentId).step === 'evaluate') next = pyFmt(T.subEvaluate, row.name, row.name);
      else next = pyFmt(T.subOther, row.name, row.name);
    }
    parts.push(pyFmt(T.submittedHead, jsub.label, next));
  }
  return parts.join('\n\n');
}

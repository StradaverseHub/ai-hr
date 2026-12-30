/**
 * The quarterly check-in on the 70-20-10: its windows, what a quarter asks and what it takes. Pure.
 * OneHR's `onehr_idp27_checkin.py`, in its words and order. Days are Malaysian ISO days (`YYYY-MM-DD`).
 */
import { KIND_LABEL, type Kind, type Part } from './idp27-plan-model';
import { storedTextRefusal } from './source-screen';

export type Quarter = 1 | 2 | 3 | 4;
export const QUARTERS: readonly Quarter[] = [1, 2, 3, 4];

/** One quarter's window as its owner stores it. A missing day keeps the quarter shut. */
export interface QuarterDates {
  q: Quarter;
  opens: string | null;
  due: string | null;
}

export type WindowState = 'open' | 'closed' | 'not_yet' | 'no_date';

export interface QuarterWindow extends QuarterDates {
  state: WindowState;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const day = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
export const dayFull = (iso: string) => `${day(iso)} ${iso.slice(0, 4)}`;

const isDay = (s: string | null | undefined): s is string =>
  !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
  && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/**
 * All four quarters as of `today`. The closing day counts to its end. A quarter without both days, one that opens after
 * it is due, and any two that overlap are all treated as having no date.
 */
export function quarterWindows(dates: readonly QuarterDates[], today: string): QuarterWindow[] {
  const set = QUARTERS.map((q) => {
    const rows = dates.filter((d) => d.q === q);
    const [row] = rows;
    const ok = rows.length === 1 && isDay(row.opens) && isDay(row.due) && row.opens <= row.due;
    return { q, opens: ok ? row.opens : null, due: ok ? row.due : null };
  });
  const clash = new Set<Quarter>();
  for (const a of set) {
    for (const b of set) {
      if (a.q < b.q && a.due && b.opens && b.opens <= a.due) clash.add(a.q).add(b.q);
    }
  }
  return set.map(({ q, opens, due }): QuarterWindow => {
    if (!opens || !due || clash.has(q)) return { q, opens: null, due: null, state: 'no_date' };
    return { q, opens, due, state: today < opens ? 'not_yet' : today <= due ? 'open' : 'closed' };
  });
}

export type CheckinStatus = 'behind' | 'in_progress' | 'done';
export const STATUSES: readonly (readonly [CheckinStatus, string])[] = [
  ['behind', 'Behind'], ['in_progress', 'In progress'], ['done', 'Done'],
];
export const STATUS_LABEL: Readonly<Record<CheckinStatus, string>> = {
  behind: 'Behind', in_progress: 'In progress', done: 'Done',
};
export const REMARK_PROMPTS = [
  'What progress have you made?', 'What have you done so far?', 'How is it going?', 'Your feedback on it',
  'What you plan to do next',
] as const;
export const CHECKIN_CAPS = { words: 300, chars: 3000, measure: 120 } as const;

const QUARTER_SPAN: Readonly<Record<Quarter, readonly [string, string]>> = {
  1: ['01-01', '03-31'], 2: ['04-01', '06-30'], 3: ['07-01', '09-30'], 4: ['10-01', '12-31'],
};

export class CheckinRefused extends Error {}
const refuse = (words: string): never => { throw new CheckinRefused(words); };

export const NO_PLAN = 'You have no development plan to check in on.';
export const NO_CHECKIN = "There's no such check-in.";
export const NOTHING_RUNS = 'Nothing in your plan runs this quarter.';
export const UNREAD = "The check-in didn't come through. Reload and try again.";
export const STALE_CHECKIN = 'Your check-in changed since you opened it. Refresh and try again.';
export const isIn = (q: Quarter) => `Your Q${q} check-in is in. It can't be changed.`;

/** One plan item as a check-in sees it, and as a submitted one keeps it. */
export interface CheckinItem {
  id: string;
  kind: Kind;
  part: Part;
  personName: string | null;
  personRole: string | null;
  title: string | null;
  metric: string | null;
  fromOn: string | null;
  toOn: string | null;
}

export interface Answer {
  status: CheckinStatus | null;
  remark: string;
  measure: string;
}

export function itemLabel(it: CheckinItem): string {
  const [head, tail] = it.kind === 'shadowing' || it.kind === 'mentor' || it.kind === 'coach'
    ? [KIND_LABEL[it.kind], it.personName || it.personRole]
    : [it.kind === 'project' ? 'Special project' : it.kind === 'programme' ? 'Programme' : 'Proposed training', it.title];
  return tail ? `${head} · ${tail}` : head;
}

/** The items a quarter asks about: their dates overlap the quarter and none is Done in an earlier submitted check-in. */
export function askedItems(
  items: readonly CheckinItem[], planYear: number, q: Quarter, doneBefore: ReadonlySet<string>,
): CheckinItem[] {
  const [a, b] = QUARTER_SPAN[q].map((md) => `${planYear}-${md}`);
  return items.filter((it) => !doneBefore.has(it.id) && !(it.fromOn && it.fromOn > b) && !(it.toOn && it.toOn < a));
}

const wordCount = (t: string) => t.split(/\s+/).filter(Boolean).length;
const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The answers the page sent, keyed by item, checked against what this quarter asks; throws `CheckinRefused`.
 * A save keeps what is typed. A submit needs a status and a remark on every asked item.
 */
export function cleanCheckin(payload: unknown, asked: readonly CheckinItem[], submit: boolean): Map<string, Answer> {
  if (!record(payload)) return refuse(UNREAD);
  const by = new Map(asked.map((it) => [it.id, it]));
  const out = new Map<string, Answer>();
  for (const [id, raw] of Object.entries(payload)) {
    const it = by.get(id);
    if (!it) return refuse("That item isn't part of this quarter's check-in.");
    const v = record(raw) ? raw : {};
    const label = itemLabel(it);
    const status = v.status || null;
    if (status !== null && (typeof status !== 'string' || !Object.hasOwn(STATUS_LABEL, status))) {
      refuse('Pick Behind, In progress or Done.');
    }
    let measure = '';
    if (it.kind === 'project') {
      measure = (typeof v.measure === 'string' ? v.measure : '').split(/\s+/).filter(Boolean).join(' ');
      const size = [...measure].length;
      if (size > CHECKIN_CAPS.measure) {
        refuse(`${label}'s KPI now is ${size} characters; it holds ${CHECKIN_CAPS.measure} at most.`);
      }
      if (measure && storedTextRefusal(measure, 'self')) refuse(`${label}'s KPI now has words OneHR can't store. Reword it.`);
    }
    const remark = (typeof v.remark === 'string' ? v.remark : '').trim();
    if ([...remark].length > CHECKIN_CAPS.chars || wordCount(remark) > CHECKIN_CAPS.words) {
      refuse(`${label}'s remark is ${wordCount(remark)} words; it holds ${CHECKIN_CAPS.words} at most.`);
    }
    if (remark && storedTextRefusal(remark, 'self')) refuse(`${label}'s remark has words OneHR can't store. Reword it.`);
    out.set(id, { status: status as CheckinStatus | null, remark, measure });
  }
  if (submit) {
    for (const it of asked) {
      const answer = out.get(it.id);
      if (!answer?.status) refuse(`${itemLabel(it)}: pick Behind, In progress or Done.`);
      if (!answer?.remark) refuse(`${itemLabel(it)}: write a remark.`);
    }
  }
  return out;
}

// ---- the line manager's feedback --------------------------------------------------------------------------------------
export const FEEDBACK_DAYS = 14;
export const LM_ONLY = 'Only their line manager can see this.';
export const NO_THEIR_PLAN = "There's no development plan to check in on.";
export const FEEDBACK_SHUT = "Their check-in can't be taken right now.";
export const FEEDBACK_CLOSED = `Feedback closes ${FEEDBACK_DAYS} days after the check-in.`;
export const FEEDBACK_IN = "Your feedback is in. It can't be changed.";
export const FEEDBACK_HELD = 'Feedback on this check-in is already in.';
export const STALE_FEEDBACK = 'Your feedback changed since you opened it. Refresh and try again.';
export const FEEDBACK_EMPTY = 'Write your feedback before you submit it.';
export const notInYet = (q: number) => `Their Q${q} check-in isn't in yet.`;

/** The last Malaysian day feedback may be written: the day of the submit plus the feedback days. */
export function feedbackUntil(submittedOn: string): string {
  const d = new Date(`${submittedOn}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + FEEDBACK_DAYS);
  return d.toISOString().slice(0, 10);
}

/** The words as they will be stored. Over the limit is refused, never trimmed; only a draft may be blank. */
export function cleanFeedback(text: unknown, submit: boolean): string {
  const t = (typeof text === 'string' ? text : '').trim();
  if ([...t].length > CHECKIN_CAPS.chars || wordCount(t) > CHECKIN_CAPS.words) {
    refuse(`Your feedback is ${wordCount(t)} words; it holds ${CHECKIN_CAPS.words} at most.`);
  }
  if (t && storedTextRefusal(t, 'manager')) refuse('Your feedback has words OneHR can\'t store. Reword it.');
  if (submit && !t) refuse(FEEDBACK_EMPTY);
  return t;
}

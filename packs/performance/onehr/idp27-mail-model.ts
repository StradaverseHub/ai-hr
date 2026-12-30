/**
 * Which quarterly check-in emails fall on a day, and to whom (OneHR `idp27_mail_sweep`). Pure: the facts come from
 * `app.onehr_idp27_mail_facts()`, and nothing here holds a plan's words.
 */
import { automaticUserRole, USER_ROLE_DEFAULTS, userRoleAllows, type UserRoleModule } from './access-user-role';
import { askedItems, day, quarterWindows, type Quarter, type QuarterDates, STATUS_LABEL } from './idp27-checkin-model';

export const IDP27_DAY_KINDS = ['idp27_ck_open', 'idp27_ck_remind7', 'idp27_ck_due', 'idp27_ck_missed'] as const;
export type Idp27DayKind = (typeof IDP27_DAY_KINDS)[number];
const NAMES_MAX = 20;

export type MailPerson = {
  employmentId: string; name: string; userId: string | null; left: boolean; admin: boolean; demo: boolean;
  confirmationDate: string | null; yearsOfService: number | null; givenModules: UserRoleModule[] | null;
};
export type MailPlan = {
  cycleId: string; cycle: string; planYear: number; savedAt: string; person: MailPerson; manager: MailPerson | null;
  ownLater: boolean; idpOn: boolean; items: { id: string; fromOn: string | null; toOn: string | null }[];
  submitted: Quarter[]; done: { q: Quarter; itemId: string }[];
};
export type MailFacts = {
  pageOn: boolean; serviceCounts: boolean; builtinModules: { full?: UserRoleModule[]; basic?: UserRoleModule[] }; plans: MailPlan[];
};
export type MailDraft = {
  kind: Idp27DayKind; cycleId: string; q: Quarter; userId: string | null; vals: Record<string, string>;
  /** E5 only: the people named, cut at twenty. */
  names: string[];
};

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** "Thu 15 Apr" */
export const emailDay = (iso: string) => `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(`${iso}T00:00:00Z`).getUTCDay()]} ${day(iso)}`;
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? '';

export function firesOn(kind: Idp27DayKind, w: { opens: string; due: string }, today: string): boolean {
  if (kind === 'idp27_ck_open') return today === w.opens;
  if (kind === 'idp27_ck_remind7') return today === addDays(w.due, -7) && today > w.opens;
  return today === (kind === 'idp27_ck_due' ? w.due : addDays(w.due, 1));
}

/** A quarter's two days, only when the check-in page would treat it as dated; null otherwise. */
export function datedQuarter(dates: readonly QuarterDates[], q: Quarter, today: string): { opens: string; due: string } | null {
  const w = quarterWindows(dates, today).find((x) => x.q === q);
  return w && w.state !== 'no_date' && w.opens && w.due ? { opens: w.opens, due: w.due } : null;
}

/** Whether a queued email still has its day: the first three only while the window is open, the last once it is shut. */
export const stillInTime = (kind: Idp27DayKind, w: { opens: string; due: string }, today: string) =>
  kind === 'idp27_ck_missed' ? today > w.due : w.opens <= today && today <= w.due;

function opensIdp(facts: MailFacts, p: MailPerson, today: string): boolean {
  const automatic = automaticUserRole(p, today, facts.serviceCounts);
  const modules = p.givenModules ?? facts.builtinModules[automatic];
  return userRoleAllows(modules ? new Set(modules) : USER_ROLE_DEFAULTS[automatic], 'idp');
}

/** Each person's newest saved plan; admins, people without the IDP module and people whose own later plan counts are out. */
export function population(facts: MailFacts, today: string): MailPlan[] {
  const newest = new Map<string, MailPlan>();
  const rank = (p: MailPlan) => `${p.planYear}|${new Date(p.savedAt).toISOString()}|${p.cycleId}`;
  for (const p of facts.plans) {
    if (p.person.admin || !opensIdp(facts, p.person, today)) continue;
    const cur = newest.get(p.person.employmentId);
    if (!cur || rank(p) > rank(cur)) newest.set(p.person.employmentId, p);
  }
  // The module is asked of the newest plan only: an older one is never mailed about in its place.
  return facts.pageOn ? [...newest.values()].filter((p) => p.idpOn && !p.ownLater) : [];
}

/** Something in the plan is asked that quarter and it is not submitted. */
export function stillToDo(p: MailPlan, q: Quarter): boolean {
  if (p.submitted.includes(q)) return false;
  const done = new Set(p.done.filter((d) => d.q < q).map((d) => d.itemId));
  return askedItems(p.items, p.planYear, q, done).length > 0;
}

/** The emails of one kind and quarter for one cycle's people, whatever the day. */
export function drafts(kind: Idp27DayKind, people: readonly MailPlan[], dates: readonly QuarterDates[], q: Quarter,
  today: string): MailDraft[] {
  const windows = quarterWindows(dates, today);
  const w = windows.find((x) => x.q === q);
  if (!w?.opens || !w.due) return [];
  const next = windows.find((x) => x.q === q + 1)?.opens ?? null;
  const waiting = people.filter((p) => !p.person.left && !p.person.demo && stillToDo(p, q));
  const base = (p: MailPlan) => ({ kind, cycleId: p.cycleId, q });
  const shared = (p: MailPlan) => ({ quarter: `Q${q}`, year: String(p.planYear), cycle: p.cycle });

  if (kind !== 'idp27_ck_missed') {
    return waiting.map((p) => ({
      ...base(p), userId: p.person.userId, names: [], vals: {
        ...shared(p), display_name: p.person.name, person_first: firstName(p.person.name), person: p.person.name,
        opens: emailDay(w.opens!), due: emailDay(w.due!),
        after: next ? `After today it closes until Q${q + 1}.` : 'After today it closes.',
      },
    }));
  }

  const teams = new Map<string, MailPlan[]>();
  for (const p of waiting) {
    const m = p.manager;
    if (!m || m.left || m.demo) continue;
    teams.set(m.employmentId, [...(teams.get(m.employmentId) ?? []), p]);
  }
  return [...teams.values()].map((team) => {
    const p = team[0]!;
    const m = p.manager!;
    const all = team.map((x) => x.person.name).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
    const k = all.length;
    return {
      ...base(p), userId: m.userId,
      names: k > NAMES_MAX ? [...all.slice(0, NAMES_MAX), `and ${k - NAMES_MAX} more`] : all,
      vals: {
        ...shared(p), display_name: m.name, manager_first: firstName(m.name), count: String(k),
        check_ins: k === 1 ? 'check-in' : 'check-ins', closed: emailDay(w.due!),
        who_line: k === 1 ? 'This person in your team did not submit theirs:' : 'These people in your team did not submit theirs:',
        next_line: next ? `Q${q + 1} opens on ${emailDay(next)}.` : '',
      },
    };
  });
}

export type CardFacts = {
  employmentId: string; words: Record<string, string> | null; cycle: string; year: number;
  counts: Partial<Record<'behind' | 'in_progress' | 'done', number>>;
  people: { userId: string | null; name: string; mailable: boolean;
    manager: { userId: string | null; name: string; mailable: boolean } | null } | null;
};

/** The words filled into the submitted email: counts only, never a remark. */
export function cardVals(facts: CardFacts, q: number, today: string): Record<string, string> {
  const { name, manager } = facts.people!;
  const counts = (['done', 'in_progress', 'behind'] as const).map((s) => [STATUS_LABEL[s], facts.counts[s] ?? 0] as const);
  const total = counts.reduce((sum, [, n]) => sum + n, 0);
  const copied = manager?.mailable === true;
  return {
    person_first: firstName(name), person: name, display_name: name, quarter: `Q${q}`, year: String(facts.year),
    submitted: emailDay(today), count: String(total), cycle: facts.cycle,
    summary: [`${total} item${total === 1 ? '' : 's'}`, ...counts.filter(([, n]) => n).map(([l, n]) => `${n} ${l}`)].join(', '),
    manager: manager?.name ?? '', manager_first: firstName(manager?.name ?? ''),
    manager_line: copied ? `${manager!.name}, your line manager, has a copy and can add feedback.`
      : 'Your line manager can add feedback.',
    copy_to: copied ? `Copy to ${manager!.name}. ` : '',
  };
}

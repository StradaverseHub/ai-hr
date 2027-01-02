/**
 * The leader progress emails: how far each leader's people are with what they submit, counts only (OneHR
 * `lp_sections`, `lp_mail`, `lp_note`). No person's name is on a row except a line manager's team, and no rating or
 * result. The figures are those of the time of queueing, as live OneHR has them: before sending only the switch and the
 * opt-out are looked at again. Opted-out people (email-optout.ts)
 * are left out in `queueLeaderProgress`.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import messages from '../../../messages/en.json';
import { hodHasRole } from './core-seats';
import { optedOutUsers } from './email-optout';
import { leaderRoles, loadAudienceWorld, roleHolders, type AudienceFacts, type AudienceWorld, type Leader, type LeaderRole } from './email-audience';
import type { EmailPick, LeftOut, LeftOutReason } from './email-pick';
import { counted, emailsOn, stillToGo } from './email-days';
import { datedSchedule } from './email-timing';
import { LEADER_ROLES, queueLeaderProgress } from './email-events';
import { emEsc, para, renderTemplate } from './email-layout';
import type { progressSchedule } from './email-schedule';
import { skipReason } from './email-skip';
import { catalogueEntry, emailSettings } from './email-service';
import { LP_PARTS, loadLpCounts, type LpCounts, type LpPart, type LpPerson, type Tally } from './leader-progress-counts';
import { policySchema, type Policy, type WindowCell } from './model';
import { groupPeople, type UnitEnv } from './yearend-calibration-unit-model';
import { requireYearendSuper } from './yearend-super-gate';

const LEADER_PARTS: readonly LpPart[] = ['pm_results', 'tc_self', 'idp_self'];
export const HOD_ROWS = 10;
export const L = messages.workflowEmail.leaderProgress;
const PLURAL_HEADING: Partial<Record<LeaderRole, string>> = {
  buceo: "Your units' progress", cg: "Your Calibration Groups' progress", hod: "Your departments' progress",
};

export const fill = (s: string, vals: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k) => String(vals[k] ?? m));
const lower = (s: string) => s.toLowerCase();
export const byName = (a: string, b: string) => (lower(a) < lower(b) ? -1 : lower(a) > lower(b) ? 1 : 0);
export const joinNames = (names: readonly string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${L.and} ${names[names.length - 1]}`;
const klDay = (iso: string | null | undefined) => (iso ? todayInKualaLumpur(new Date(iso)) : null);
const emDay = (day: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  .format(new Date(`${day}T00:00:00Z`));
export const asAt = (now: Date) => new Intl.DateTimeFormat('en-GB', {
  weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kuala_Lumpur',
}).format(now).replace(/^(\w+),/, '$1');

export type Cycle = { id: string; name: string; policy: Policy };
export async function lpCycles(tx: Tx): Promise<Cycle[]> {
  const rows = [...await tx.execute<{ id: string; name: string; policy: unknown }>(sql`SELECT c.id, c.name, o.policy
    FROM public.review_cycle c JOIN public.performance_onehr_cycle o ON o.cycle_id = c.id
    WHERE c.status IN ('open', 'calibration') ORDER BY c.id`)];
  return rows.map((r) => ({ id: r.id, name: r.name, policy: policySchema.parse(r.policy) }));
}

/** A part gets a column from the day after it opens, while it is open. */
export const liveParts = (policy: Policy, parts: readonly LpPart[], today: string) => parts.filter((p) => counted(policy, [p], today));
export const openNow = (policy: Policy, cell: WindowCell, today: string) => {
  const o = klDay(policy.windows[cell]?.opensAt), x = klDay(policy.windows[cell]?.closesAt);
  return (o !== null || !policy.opensByDate) && (o === null || o <= today) && (x === null || x >= today);
};

export type Row = { name: string; people: number; cells: Partial<Record<LpPart, Tally>> };
export type Section = { name: string; rows: Row[]; total: Row; finished: string[] };
export type Department = Section & { teams: Row[]; done: boolean };

const add = (row: Row, person: LpPerson, parts: readonly LpPart[]) => {
  if (person.taking) row.people++;
  for (const part of parts) {
    const t = person.parts[part];
    if (!t || !t[0]) continue;
    const had = row.cells[part] ?? [0, 0];
    row.cells[part] = [had[0] + t[0], had[1] + t[1]];
  }
};
const complete = (row: Row) => Object.values(row.cells).every(([n, done]) => done >= n);
const counts = (row: Row) => Object.keys(row.cells).length > 0;
const sum = (name: string, rows: readonly Row[], parts: readonly LpPart[]): Row => {
  const total: Row = { name, people: 0, cells: {} };
  for (const r of rows) {
    total.people += r.people;
    for (const part of parts) {
      const t = r.cells[part];
      if (!t) continue;
      const had = total.cells[part] ?? [0, 0];
      total.cells[part] = [had[0] + t[0], had[1] + t[1]];
    }
  }
  return total;
};
/** Furthest behind first, by the first part and then the next; a row with nothing in a part goes last for it. */
const behind = (parts: readonly LpPart[]) => (a: Row, b: Row) => {
  for (const part of parts) {
    const share = (r: Row) => { const t = r.cells[part]; return t && t[0] ? Math.floor((t[1] * 100) / t[0]) : 1000; };
    if (share(a) !== share(b)) return share(a) - share(b);
  }
  return byName(a.name, b.name);
};

function rowsBy(people: readonly LpPerson[], key: (p: LpPerson) => string, parts: readonly LpPart[]): Row[] {
  const rows = new Map<string, Row>();
  for (const p of people) {
    const name = key(p);
    const row = rows.get(name) ?? { name, people: 0, cells: {} };
    rows.set(name, row);
    add(row, p, parts);
  }
  return [...rows.values()].filter(counts);
}

/** One table of places (departments or units); null when there is nothing to count or every part is complete. */
export function placeSection(name: string, people: readonly LpPerson[], key: (p: LpPerson) => string, totalName: string,
  parts: readonly LpPart[]): Section | null {
  const rows = rowsBy(people, key, parts).sort(behind(parts));
  const total = sum(totalName, rows, parts);
  return rows.length && !complete(total) ? { name, rows, total, finished: [] } : null;
}

/** One department an HOD heads, a row for each line manager's team; finished teams are named under the table. */
function teamSection(name: string, people: readonly LpPerson[], all: ReadonlyMap<number, LpPerson>, parts: readonly LpPart[]): Department | null {
  const manager = (p: LpPerson) => (p.managerId === null ? '' : all.get(p.managerId)?.name ?? '');
  const teams = rowsBy(people, manager, parts).map((r) => ({ ...r, name: r.name ? fill(L.managerTeam, { name: r.name }) : '' }));
  const total = sum(L.wholeDepartment, teams, parts);
  if (!teams.length) return null;
  const finished = teams.filter(complete).map((r) => r.name || L.noManagerTeam).sort(byName);
  const open = teams.filter((r) => !complete(r)).map((r) => ({ ...r, name: r.name || L.noManager })).sort(behind(parts));
  const rest = open.slice(HOD_ROWS);
  const rows = rest.length
    ? [...open.slice(0, HOD_ROWS), sum(rest.length === 1 ? L.oneMore : fill(L.more, { n: rest.length }), rest, parts)]
    : open;
  return { name, rows, total, finished, teams, done: complete(total) };
}

export type LpWorld = {
  counts: LpCounts; audience: AudienceWorld; env: UnitEnv;
  seats: { user_id: number | null; business_group: string; company: string }[];
  groups: { id: number; business_group: string; company: string; name: string; calibrator_id: number | null; active: number }[];
};

export async function loadLpWorld(tx: Tx, tenantId: string, cycleId: string, today: string): Promise<LpWorld> {
  const t = async (table: string) => [...await tx.execute<Record<string, unknown>>(sql`SELECT * FROM public.${sql.identifier(table)} WHERE tenant_id = ${tenantId}`)];
  const counts = await loadLpCounts(tx, tenantId, cycleId, today);
  // Someone with no Year-End record sits in their unit's calibration group like anyone else there.
  const added = [...counts.people.values()].filter((p) => p.id < 0)
    .map((p) => ({ id: p.id, role: 'user', full_name: p.name, business_group: p.bg, company: p.company, department: p.department, is_demo: 0, left_at: null }));
  const users = [...await t('onehr_ye_person'), ...added];
  const groups = await t('onehr_ye_calib_bu_group') as unknown as LpWorld['groups'];
  const seats = await t('onehr_ye_buceo_seat') as unknown as LpWorld['seats'];
  const sessions = await t('onehr_ye_calib_session');
  const env = {
    w: {
      users, cycles: await t('onehr_ye_cycle'), buceo_seats: seats, calib_unit_joins: await t('onehr_ye_calib_unit_join'),
      calib_bu_groups: groups, calib_bu_group_units: await t('onehr_ye_calib_bu_group_unit'),
      calib_bu_group_people: await t('onehr_ye_calib_bu_group_person'), calib_bu_group_left: await t('onehr_ye_calib_bu_group_left'),
      calib_bu_group_out: await t('onehr_ye_calib_bu_group_out'), calib_bu_panels: await t('onehr_ye_calib_bu_panel'),
      pm_calibration_sessions: sessions.filter((s) => s.axis === 'pm'), calibration_sessions: sessions.filter((s) => s.axis === 'pot'),
    },
    calibu: process.env.ONEHR_CALIBU === '1', cache: new Map(),
  } as unknown as UnitEnv;
  return { counts, audience: await loadAudienceWorld(tx, tenantId), env, seats, groups };
}

/** Someone the counts may be about: admins, demo accounts and leavers are out. */
export const inCounts = (p: LpPerson) => !p.admin && !p.demo && !p.left;

/** The departments an HOD heads, finished ones included: each with a row per line manager's team. */
export function departmentsOf(all: ReadonlyMap<number, LpPerson>, hodId: number, parts: readonly LpPart[]): Department[] {
  const headed = new Map<string, LpPerson[]>();
  for (const p of all.values()) {
    if (!inCounts(p) || p.hodId !== hodId || p.id === hodId || !p.taking) continue;
    const key = `${p.bg}\u0000${p.company}\u0000${p.department}`;
    headed.set(key, [...headed.get(key) ?? [], p]);
  }
  const found = [...headed.values()].flatMap((people) => {
    const section = teamSection(people[0]!.department || L.noDepartment, people, all, parts);
    return section ? [{ first: people[0]!, section }] : [];
  }).sort((a, b) => byName(a.section.name, b.section.name) || byName(a.first.company, b.first.company) || byName(a.first.bg, b.first.bg));
  const names = found.map((x) => x.section.name);
  return found.map((x) => (names.filter((n) => n === x.section.name).length > 1 && x.first.company
    ? { ...x.section, name: `${x.section.name} (${x.first.company})` } : x.section));
}

function sectionsFor(w: LpWorld, leader: Leader, parts: readonly LpPart[]): Section[] {
  const all = w.counts.people;
  const everyone = [...all.values()].filter(inCounts);
  const id = leader.person.id;
  const out: (Section | null)[] = [];
  if (leader.role === 'bgceo') {
    const bg = leader.person.bgCeoOf!.trim();
    out.push(placeSection(bg, everyone.filter((p) => p.bg === bg), (p) => p.company || L.noUnit, L.allUnits, parts));
  } else if (leader.role === 'buceo') {
    for (const seat of w.seats.filter((s) => s.user_id === id)) {
      out.push(placeSection(seat.company, everyone.filter((p) => p.bg === seat.business_group && p.company === seat.company),
        (p) => p.department || L.noDepartment, L.allDepartments, parts));
    }
  } else if (leader.role === 'cg') {
    const mine = w.groups.filter((g) => g.active === 1 && g.calibrator_id === id);
    for (const g of mine) {
      const members = groupPeople(w.env, g.business_group, g.id).flatMap((u) => { const p = all.get(u.id as number); return p && inCounts(p) ? [p] : []; });
      const name = g.name || L.group;
      const twice = mine.filter((x) => (x.name || L.group) === name).length > 1;
      out.push(placeSection(twice ? `${name} (${g.company})` : name, members, (p) => p.department || L.noDepartment, L.allDepartments, parts));
    }
  } else {
    out.push(...departmentsOf(all, id, parts).filter((d) => !d.done));
  }
  return out.filter((s): s is Section => s !== null);
}

const cellStyle = 'padding:8px 14px 8px 0;border-bottom:1px solid #e6e8f0;vertical-align:top;text-align:left;font-size:13px';
export type TableRow = { name: string; under: string; cells: readonly (Tally | undefined)[] };
/** The progress emails' one table: a row a place, a share for each count, the total and, under it, the finished teams. */
export function progressTable(heads: readonly string[], rows: readonly TableRow[], total: TableRow, finished: readonly string[] = []): string {
  const line = (r: TableRow, strong: boolean) => `<tr><td style="${cellStyle}">${strong ? `<b>${emEsc(r.name)}</b>` : emEsc(r.name)}<br>`
    + `${r.under}</td>${r.cells.map((t) =>
      `<td style="${cellStyle}">${t ? `<b>${Math.floor((t[1] * 100) / t[0])}%</b><br>${fill(L.done, { n: t[1] })} · ${fill(L.notYet, { n: t[0] - t[1] })}` : '-'}</td>`).join('')}</tr>`;
  const done = !finished.length ? '' : para(emEsc(finished.length === 1
    ? fill(L.oneFinished, { names: joinNames(finished) })
    : fill(L.finished, { n: finished.length, names: joinNames(finished) })));
  return `<table role="presentation" width="100%" style="border-collapse:collapse;margin:0 0 14px">`
    + `<tr>${heads.map((h) => `<th style="${cellStyle}">${h}</th>`).join('')}</tr>`
    + `${rows.map((r) => line(r, false)).join('')}${line(total, true)}</table>${done}`;
}
/** A place's name over its table, when the email has more than one. */
export const placeTitle = (name: string) => para(`<b>${emEsc(name)}</b>`, undefined, 4);

export function tables(sections: readonly Section[], first: string, parts: readonly LpPart[], policy: Policy): string {
  const heads = [first, ...parts.map((p) => {
    const day = klDay(policy.windows[p]?.closesAt);
    return `${L[p]}<br><span style="font-weight:400">${day ? fill(L.closes, { day: emDay(day) }) : L.open}</span>`;
  })];
  const row = (r: Row): TableRow => ({ name: r.name, under: fill(L.takingPart, { n: r.people }), cells: parts.map((p) => r.cells[p]) });
  return sections.map((s) => (sections.length > 1 ? placeTitle(s.name) : '') + progressTable(heads, s.rows.map(row), row(s.total), s.finished)).join('');
}

/** A part dated to open later is named under the table. */
export const aheadLines = (policy: Policy, parts: readonly LpPart[], today: string) => parts.map((p) => {
  const day = klDay(policy.windows[p]?.opensAt);
  return day && day > today ? para(`<b>${L[p]}</b> ${fill(L.ahead, { day: emDay(day) })}`) : '';
}).join('');

/** OneHR `lp_note`: what closing the next step depends on, for HODs, BU CEOs and calibrators. */
function noteVals(w: LpWorld, leader: Leader, sections: readonly Section[], parts: readonly LpPart[], policy: Policy, today: string):
Record<string, string> | null {
  const open = (cells: readonly WindowCell[]) => cells.filter((c) => openNow(policy, c, today));
  const close = (cells: readonly WindowCell[]) => {
    const days = cells.map((c) => klDay(policy.windows[c]?.closesAt)).filter((d): d is string => d !== null).sort();
    return days.length ? emDay(days[days.length - 1]!) : 'further notice';
  };
  const hodStep = open(['pm_hod', 'pot_hod']);
  if (!hodStep.length) return null;
  if (leader.role === 'hod') {
    const lm = open(['pm_approve', 'tc_approve']);
    const shown = parts.filter((p) => p === 'pm_approve' || p === 'tc_approve');
    const finished = shown.length > 0 && sections.every((s) => shown.every((p) => { const t = s.total.cells[p]; return !t || t[1] >= t[0]; }));
    return lm.length && !finished ? { lm_closes: close(lm) } : null;
  }
  if (leader.role === 'bgceo' || !open(['pm_buceo', 'pot_buceo']).length) return null;
  const id = leader.person.id;
  const inScope = leader.role === 'cg'
    ? w.groups.filter((g) => g.active === 1 && g.calibrator_id === id).flatMap((g) => groupPeople(w.env, g.business_group, g.id).map((u) => w.counts.people.get(u.id as number)))
    : [...w.counts.people.values()].filter((p) => w.seats.some((s) => s.user_id === id && s.business_group === p.bg && s.company === p.company));
  const waits = inScope.some((p) => p && p.taking && p.hodId !== null && p.hodId !== id && p.hodId !== p.id
    && w.counts.people.get(p.hodId)?.left === false && hodHasRole(w.audience.seats, String(p.hodId)));
  const noun = leader.role === 'cg' ? 'Calibration Group' : 'unit';
  return waits ? { hod_closes: close(hodStep), scope_noun: sections.length > 1 ? `${noun}s` : noun } : null;
}

export type ScheduleWords = Awaited<ReturnType<typeof progressSchedule>>;
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const scheduleWords = (s: ScheduleWords) =>
  `${s.freq === 'weekly' ? `every week on ${WEEKDAYS[s.weekday]}` : s.everyDays === 1 ? 'every day' : `every ${s.everyDays} days`} at ${s.sendTime}`;

export function percentOf(sections: readonly Section[], parts: readonly LpPart[]): string {
  for (const p of parts) {
    let n = 0, done = 0;
    for (const s of sections) { const t = s.total.cells[p]; if (t) { n += t[0]; done += t[1]; } }
    return n ? `${Math.floor((done * 100) / n)}%` : '';
  }
  return '';
}

function render(w: LpWorld, leader: Leader, words: Readonly<Record<string, string>>, cycle: Cycle, parts: readonly LpPart[],
  schedule: ScheduleWords, now: Date): { subject: string; bodyHtml: string } | null {
  if (!parts.length) return null;
  const sections = sectionsFor(w, leader, parts);
  if (!sections.length) return null;
  const today = todayInKualaLumpur(now);
  const kind = `lp_${leader.role}`;
  const entry = catalogueEntry(kind);
  const me = w.counts.people.get(leader.person.id);
  const full = me?.name || leader.person.name;
  const scope = joinNames(sections.map((s) => s.name));
  const vals = {
    display_name: full, first_name: full, full_name: full, scope, cycle: cycle.name, as_at: asAt(now), percent: percentOf(sections, parts),
    ...noteVals(w, leader, sections, parts, cycle.policy, today),
  } as Record<string, string>;
  const noted = 'lm_closes' in vals || 'hod_closes' in vals;
  const say = (key: string) => fill(words[key] ?? '', vals);
  const note = noted && (words.note || words.note_head)
    ? `<div style="background:#f3f4f8;border-radius:8px;padding:12px 14px;margin:0 0 14px">${words.note_head ? para(`<b>${emEsc(say('note_head'))}</b>`, undefined, 2) : ''}${para(emEsc(say('note')), undefined, 0)}</div>`
    : '';
  const because = { bgceo: `you are the BG CEO of ${scope}`, buceo: `you are the BU CEO of ${scope}`, cg: `you calibrate ${scope}`, hod: `you head ${scope}` }[leader.role];
  const plural = sections.length > 1 && words.heading === (entry.defaults as Record<string, string>).heading ? PLURAL_HEADING[leader.role] : undefined;
  const url = `${process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, '') ?? ''}/performance`;
  const mail = renderTemplate(entry, {
    ...words, note_head: '', note: '', heading: plural ?? words.heading ?? '', sub: `${scope} · as at ${vals.as_at}`,
    footer: `You get this because ${because}. It goes out ${scheduleWords(schedule)}, while a part is open.`,
  }, vals, url, note + tables(sections, leader.role === 'hod' ? L.team : leader.role === 'bgceo' ? L.unit : L.department, parts, cycle.policy)
    + aheadLines(cycle.policy, LEADER_PARTS, today));
  return { subject: mail.subject, bodyHtml: mail.html };
}

const wordsOf = async (tx: Tx, tenantId: string) => new Map((await emailSettings(tx, tenantId)).map((s) => [s.kind, s]));

async function lpFacts(tx: Tx, tenantId: string, world: LpWorld, now: Date) {
  const people = [...world.counts.people.values()];
  const stopped = await optedOutUsers(tx, tenantId, ['leader_progress'], now);
  return {
    adminIds: new Set(people.filter((p) => p.admin).map((p) => p.id)),
    demoIds: new Set(people.filter((p) => p.demo).map((p) => p.id)),
    chairId: people.find((p) => p.employmentId !== null && p.employmentId === world.counts.chairEmploymentId)?.id ?? null,
    optedOutIds: new Set(people.filter((p) => p.appUserId && stopped.has(p.appUserId)).map((p) => p.id)),
  };
}

export type LeaderRecipient = { userId: string; leader: Leader };
export type LeaderChoice = { recipients: LeaderRecipient[]; leftOut: LeftOut[]; optedOut: number; noAddress: number };

/**
 * One cycle's leaders sorted into who is sent the email and who is not, one reason each: a person counts once, under the
 * highest ticked role they hold. Someone who never had a sign-in account has no id to list, and only counts in `noAddress`.
 */
export function chooseLeaders(world: AudienceWorld, ticked: readonly LeaderRole[], f: AudienceFacts & { optedOutIds: ReadonlySet<number> },
  state: { had: ReadonlySet<string>; open: boolean; reports(l: Leader): boolean; closed: ReadonlyMap<number, string> }): LeaderChoice {
  const out: LeaderChoice = { recipients: [], leftOut: [], optedOut: 0, noAddress: 0 };
  const idOf = (id: number) => world.people.get(id)?.appUserId ?? state.closed.get(id);
  const leave = (id: number, reason: LeftOutReason) => {
    const userId = idOf(id);
    if (userId) out.leftOut.push({ userId, reason });
  };
  const seen = new Set<number>();
  for (const leader of leaderRoles(world, ticked, f)) {
    const { id, appUserId, email } = leader.person;
    seen.add(id);
    if (state.had.has(idOf(id) ?? '')) leave(id, 'already_sent');
    else if (!state.open) leave(id, 'part_closed');
    else if (!state.reports(leader)) leave(id, 'nothing_to_do');
    else if (f.optedOutIds.has(id)) { out.optedOut++; leave(id, 'opted_out'); }
    else if (appUserId && email) out.recipients.push({ userId: appUserId, leader });
    else { out.noAddress++; leave(id, !appUserId && state.closed.has(id) ? 'sign_in_blocked' : 'no_email'); }
  }
  for (const id of Object.values(roleHolders(world, f)).flatMap((held) => [...held])) {
    const p = world.people.get(id);
    if (!p || seen.has(id)) continue;
    seen.add(id);
    leave(id, p.left ? 'left' : f.adminIds.has(id) ? 'admin_account' : id === f.chairId ? 'executive_chairman' : 'role_off');
  }
  return out;
}

export type LeaderProgressPick = EmailPick<LeaderRecipient> & {
  optedOut: number; noAddress: number; world: LpWorld; parts: LpPart[]; facts: Awaited<ReturnType<typeof lpFacts>>;
};

/**
 * Who gets one cycle's leader progress email at `now` and who is left out: the sender and the day's count both read this.
 * `day` marks the people already sent it that day. With every role off, all four show who it would be.
 */
export async function leaderProgressPick(tx: Tx, tenantId: string, cycle: Cycle, day: string | null, now: Date): Promise<LeaderProgressPick> {
  await requireYearendSuper(tx, tenantId, 'who gets the leader progress email');
  const settings = await wordsOf(tx, tenantId);
  const on = LEADER_ROLES.filter((r) => settings.get(`lp_${r}`)?.on);
  const date = todayInKualaLumpur(now);
  const parts = liveParts(cycle.policy, LEADER_PARTS, date);
  const world = await loadLpWorld(tx, tenantId, cycle.id, date);
  const facts = await lpFacts(tx, tenantId, world, now);
  const had = new Set(!day ? [] : [...await tx.execute<{ id: string }>(sql`SELECT recipient_user_id AS id FROM public.onehr_email_queue
    WHERE tenant_id = ${tenantId} AND kind IN ('lp_bgceo', 'lp_buceo', 'lp_cg', 'lp_hod') AND detail->>'day' = ${day}
      AND detail->>'cycleId' = ${cycle.id}`)].map((r) => r.id));
  const accounts = new Map([...await tx.execute<{ employment_id: string; id: string }>(sql`
    SELECT DISTINCT ON (e.id) e.id AS employment_id, a.id FROM public.employment e
    JOIN public.app_user a ON a.tenant_id = e.tenant_id AND a.person_id = e.person_id
    WHERE e.tenant_id = ${tenantId} AND a.archived_at IS NOT NULL ORDER BY e.id, a.id`)].map((r) => [r.employment_id, r.id]));
  const closed = new Map<number, string>();
  for (const p of world.counts.people.values()) {
    const account = !p.appUserId && p.employmentId ? accounts.get(p.employmentId) : undefined;
    if (account) closed.set(p.id, account);
  }
  const choice = chooseLeaders(await loadAudienceWorld(tx, tenantId), on.length ? on : LEADER_ROLES, facts,
    { had, open: parts.length > 0, reports: (l) => sectionsFor(world, l, parts).length > 0, closed });
  const held = !on.length ? 'email_off' : (await skipReason(tx, tenantId, 'lp', date)) ? 'day_skipped' : null;
  return { ...choice, held, world, parts, facts };
}

/** The run's own choice of leaders, counted. */
/** Leaders with no account to list by name: counted with no email address, but in no left-out row. */
export const unnamedLeaders = (pick: Pick<LeaderProgressPick, 'noAddress' | 'leftOut'>) =>
  pick.noAddress - pick.leftOut.filter((p) => p.reason === 'no_email' || p.reason === 'sign_in_blocked').length;

export async function leaderCounts(tx: Tx, tenantId: string, cycle: Cycle, at: Date, day: string | null) {
  const pick = await leaderProgressPick(tx, tenantId, cycle, day, at);
  return {
    people: pick.recipients.length, optedOut: pick.optedOut, noEmail: pick.noAddress,
    left: pick.leftOut.length + unnamedLeaders(pick),
  };
}

export async function leaderProgressMailSweep(tx: Tx, tenantId: string, actorId: string, now: Date): Promise<{ queued: number }> {
  let queued = 0;
  const settings = await wordsOf(tx, tenantId);
  if (!(['lp_bgceo', 'lp_buceo', 'lp_cg', 'lp_hod'] as const).some((k) => settings.get(k)?.on)) return { queued };
  const today = todayInKualaLumpur(now);
  const schedule = await datedSchedule(tx, tenantId);
  for (const cycle of await lpCycles(tx)) {
    const goes = emailsOn(cycle.policy, schedule, today, null).find((e) => e.email === 'lp');
    if (!goes || now.getTime() < Date.parse(`${today}T${goes.time}:00+08:00`) || !stillToGo(today, goes.time, now)) continue;
    if (await skipReason(tx, tenantId, 'lp', today)) continue;
    const { world, parts, facts, recipients } = await leaderProgressPick(tx, tenantId, cycle, today, now);
    const picked = new Set(recipients.map((r) => r.userId));
    const run = await queueLeaderProgress({ tx, tenantId, actorId, now }, facts, async (leader) => {
      if (!picked.has(leader.person.appUserId ?? '')) return null;
      const mail = render(world, leader, settings.get(`lp_${leader.role}`)!.words, cycle, parts, schedule.lp, now);
      return mail && { ...mail, detail: { cycleId: cycle.id, day: today, personId: leader.person.id } };
    });
    queued += run.queued;
  }
  return { queued };
}

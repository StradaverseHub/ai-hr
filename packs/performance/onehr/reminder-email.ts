/**
 * The 'reminder' email: the day's sweep and the re-check before sending. Who has what waiting is the reminder
 * reader's answer at the time, so the words and counts are current and someone with nothing left gets nothing.
 * Opt-outs are applied by the queue; a manager who opted out is not copied.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import messages from '../../../messages/en.json';
import { hodHasRole } from './core-seats';
import { gradehLeadLines } from './gradeh-lead-lines';
import type { GradehLeadLine } from './gradeh-progress-people';
import { gradehWaiting, type GradehMine } from './gradeh-reminder-people';
import { emailsOn, stillToGo } from './email-days';
import { emEsc, para, renderTemplate, whiteBox } from './email-layout';
import { optedOutUsers, stoppedBy } from './email-optout';
import { reminderCopiesManager } from './email-schedule';
import { datedSchedule } from './email-timing';
import { skipReason } from './email-skip';
import { departmentsOf, loadLpWorld, openNow, tables, type Cycle, type LpWorld } from './leader-progress-email';
import { catalogueEntry, emailKindOn, emailSettings, queueEmails, recheckQueued, type EmailToQueue } from './email-service';
import { assessmentReminderWaitingTx } from './reminder-service';

const KIND = 'reminder';
const COOLDOWN_MS = 20 * 3_600_000;
const LABELS = messages.workflowEmail.assessmentReminder.tasks;
const W = messages.workflowEmail.assessmentReminder.mail;
const L = messages.workflowEmail.leaderProgress;
const HOD_PARTS = ['pm_approve', 'tc_approve'] as const;
const fill = (s: string, vals: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k) => String(vals[k] ?? m));
const SECTIONS = ['sec_f360', 'sec_team', 'sec_own', 'sec_lead'] as const;
const sectionOf = (key: string): (typeof SECTIONS)[number] =>
  key === 'feedback' ? 'sec_f360' : key.startsWith('team_') ? 'sec_team' : key.startsWith('own_') ? 'sec_own' : 'sec_lead';

type Waiting = NonNullable<Awaited<ReturnType<typeof assessmentReminderWaitingTx>>>;
type Task = Waiting['recipients'][number]['tasks'][number];
type Name = { full_name: string; first_name: string | null; preferred_name: string | null };

const emDay = (day: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  .format(new Date(`${day}T00:00:00Z`)).replace(',', '');
/** Days left counting today: 0 on the closing day or past it. */
function daysLeft(day: string, today: string): number {
  const n = Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000);
  return n > 0 ? n + 1 : 0;
}
const closingDay = (t: Task) => (t.closesAt ? todayInKualaLumpur(new Date(t.closesAt)) : null);

/** A part of a run in its own savepoint, so its failure leaves the rest of the run usable. Everything inside must query
 * through the handle it is given. Null when it failed. */
async function guarded<T>(tx: Tx, part: (inner: Tx) => Promise<T>): Promise<{ value: T } | null> {
  try {
    return { value: await tx.transaction((inner) => part(inner as Tx)) };
  } catch {
    return null;
  }
}

/** What one run reads once for a cycle, and only when an email needs it. */
function cycleReads(tenantId: string, cycleId: string, now: Date) {
  let world: Promise<LpWorld> | undefined, cc: Promise<boolean> | undefined, stopped: Promise<Set<string>> | undefined;
  let quiet: Promise<Set<string>> | undefined, gradeh: Promise<Map<string, GradehMine>> | undefined;
  let lead: Promise<Map<string, GradehLeadLine[]>> | undefined;
  return {
    noProgress: (tx: Tx) => (quiet ??= optedOutUsers(tx, tenantId, ['leader_progress'], now)),
    world: (tx: Tx) => (world ??= loadLpWorld(tx, tenantId, cycleId, todayInKualaLumpur(now))),
    /** People with a Grade H item of their own in this cycle, while the Grade H email is on and not skipped today. */
    gradeh: (tx: Tx) => (gradeh ??= (async () => {
      const on = (await emailKindOn(tx, tenantId, 'gradeh_reminder')) && !(await skipReason(tx, tenantId, 'gradeh', todayInKualaLumpur(now)));
      const waiting = on ? await gradehWaiting(tx, tenantId, now) : null;
      return new Map((waiting?.cycle.id === cycleId ? waiting.people : []).map((p) => [p.userId, p]));
    })()),
    /** Grade H work waiting on a leader, by account. */
    lead: (tx: Tx) => (lead ??= gradehLeadLines(tx, tenantId, cycleId, now)),
    ccOn: (tx: Tx) => (cc ??= reminderCopiesManager(tx, tenantId)),
    optedOut: (tx: Tx) => (stopped ??= optedOutUsers(tx, tenantId, ['reminder'], now)),
  };
}
type Reads = ReturnType<typeof cycleReads>;

/** The line manager's account when they are copied: the setting is on, something of the person's own or their 360 is
 * waiting, and the manager is still here, holds neither a BG CEO seat nor the chair, and has another address. */
async function managerCopy(tx: Tx, tenantId: string, userId: string, tasks: readonly Task[], reads: Reads): Promise<string | null> {
  if (!tasks.some((t) => ['sec_own', 'sec_f360'].includes(sectionOf(t.key))) || !(await reads.ccOn(tx))) return null;
  const w = await reads.world(tx);
  const me = [...w.counts.people.values()].find((p) => p.id > 0 && p.appUserId === userId);
  const boss = me?.managerId == null ? undefined : w.counts.people.get(me.managerId);
  if (!boss?.appUserId || boss.left || boss.employmentId === w.counts.chairEmploymentId
    || (w.audience.people.get(boss.id)?.bgCeoOf ?? '').trim() || (await reads.optedOut(tx)).has(boss.appUserId)) return null;
  const mail = new Map([...await tx.execute<{ id: string; email: string | null }>(sql`SELECT u.id, lower(p.primary_email) AS email
    FROM public.app_user u JOIN public.person p ON p.id = u.person_id
    WHERE u.tenant_id = ${tenantId} AND u.id IN (${userId}, ${boss.appUserId})`)].map((r) => [r.id, r.email]));
  const to = mail.get(boss.appUserId);
  return to?.includes('@') && to !== mail.get(userId) ? boss.appUserId : null;
}

/** Where an HOD's line managers stand, under the Department review line: a box per department while their parts are open,
 * afterwards only for the departments they have all finished. Counts by line manager, never an employee's name. */
async function hodBlock(tx: Tx, userId: string, policy: Cycle['policy'], now: Date, reads: Reads) {
  const w = await reads.world(tx);
  const me = [...w.counts.people.values()].find((p) => p.id > 0 && p.appUserId === userId);
  if (!me || me.left || me.employmentId === w.counts.chairEmploymentId || !hodHasRole(w.audience.seats, String(me.id))
    || (await reads.noProgress(tx)).has(userId)) return null;
  const today = todayInKualaLumpur(now);
  const open = HOD_PARTS.filter((part) => openNow(policy, part, today));
  const parts = open.length ? open : HOD_PARTS;
  const all = departmentsOf(w.counts.people, me.id, parts);
  const shown = open.length ? all : all.filter((d) => d.done);
  if (!shown.length) return null;
  const teams = shown.reduce((n, d) => n + d.teams.length, 0);
  const done = shown.reduce((n, d) => n + d.finished.length, 0);
  const suffix = !open.length && shown.length < all.length ? '' : shown.every((d) => d.done) ? W.allDoneSuffix
    : fill(W.teamsDoneSuffix, { done, teams });
  const closes = open.map((part) => policy.windows[part]?.closesAt).filter((c): c is string => !!c).sort().at(-1);
  const until = closes ? fill(W.until, { day: emDay(todayInKualaLumpur(new Date(closes))) }) : '';
  const html = shown.map((d) => {
    const edge = d.done ? '#1f7a4d' : '#252A59';
    const kicker = `<div style="font-size:12px;font-weight:700;color:${d.done ? '#1f7a4d' : '#5f6678'}">`
      + `${emEsc(d.done ? W.readyForYou : W.beforeYouStart)} · ${emEsc(d.name)}</div>`;
    const title = d.done ? W.allDoneTitle : fill(W.teamsDoneTitle, { done: d.finished.length, teams: d.teams.length });
    const line = d.done ? fill(W.allDoneLine, { n: d.teams.length }) : fill(W.teamsDoneLine, { until });
    const body = d.done
      ? '<table role="presentation" width="100%" style="border-collapse:collapse">' + d.teams.map((t) =>
        `<tr><td style="${small};padding:4px 14px 4px 0">${emEsc(t.name || L.noManagerTeam)}</td>`
        + `<td style="${small};padding:4px 0">${emEsc(fill(L.takingPart, { n: t.people }))}</td></tr>`).join('') + '</table>'
      : tables([d], L.team, open, policy);
    return whiteBox(`${kicker}<div style="font-weight:700">${emEsc(title)}</div>${para(emEsc(line))}${body}`, edge);
  }).join('');
  return { suffix, html };
}

/** Where each item is done. */
function pathOf(key: string, cycleId: string): string {
  // Ratings to give are listed on the person's own performance page; a leader's items are calibration sessions.
  if (key === 'feedback') return '/me/performance';
  if (key === 'bg_talent') return '/performance/calibration/talent-box';
  if (sectionOf(key) === 'sec_lead') return `/performance/calibration?axis=${key.endsWith('potential') ? 'potential' : 'performance'}`;
  const view = key.startsWith('own_') ? 'mine' : 'team';
  const module = key.endsWith('competency') ? 'tm' : key.endsWith('plan') || key.endsWith('career') ? 'idp' : 'pm';
  return `/performance/workspace?${new URLSearchParams({ cycle: cycleId, view, module })}`;
}

const small = 'font-size:12px;color:#5f6678';
const toneOf = (left: number) => (left <= 0 ? '#D61923' : left <= 3 ? '#b45309' : '#252A59');

async function render(tx: Tx, tenantId: string, userId: string, cycle: { id: string; name: string; policy: unknown }, tasks: readonly Task[],
  now: Date, reads: Reads) {
  const [person] = await tx.execute<Name>(sql`SELECT p.full_name, p.first_name, p.preferred_name
    FROM public.app_user u JOIN public.person p ON p.id = u.person_id WHERE u.tenant_id = ${tenantId} AND u.id = ${userId}`);
  if (!person) return null;
  const words = (await emailSettings(tx, tenantId)).find((s) => s.kind === KIND)?.words ?? {};
  const entry = catalogueEntry(KIND);
  const today = todayInKualaLumpur(now);
  const mineGh = (await reads.gradeh(tx)).get(userId);
  const own = mineGh && { text: mineGh.step === 'ack' ? W.gradehAck : W.gradehKpi, day: todayInKualaLumpur(mineGh.closesAt) };
  const led = ((await reads.lead(tx)).get(userId) ?? []).map((l) => ({
    text: l.kind === 'hod' ? W.gradehHod : fill(W.gradehBu, { unit: l.unit }),
    path: l.kind === 'hod' ? '/performance/department/gradeh' : `/performance/unit/gradeh?unit=${l.companyId}`,
    people: l.people === 1 ? W.gradehPerson : fill(W.gradehPeople, { n: l.people }),
    day: l.closesAt ? todayInKualaLumpur(l.closesAt) : null,
  }));
  const label = (t: Task) => `${LABELS[t.key]}${t.count > 1 ? ` (${t.count})` : ''}`;
  const dated = [...tasks.flatMap((t) => { const day = closingDay(t); return day ? [{ text: label(t), day }] : []; }), ...(own ? [own] : []),
    ...led.flatMap((l) => (l.day ? [{ text: l.text, day: l.day }] : []))]
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const first = dated[0];
  const left = first ? daysLeft(first.day, today) : null;
  const n = tasks.length + (own ? 1 : 0) + led.length;
  const name = person.first_name ?? person.full_name;
  const vals = {
    display_name: person.preferred_name ?? name, first_name: name, full_name: person.full_name, count: String(n),
    things: n === 1 ? 'thing is' : 'things are', cycle: cycle.name, closes: first ? emDay(first.day) : '',
    days_left: left === null ? 'Reminder' : left > 0 ? `${left} days left` : 'Last day', tasks: n === 1 ? '1 thing' : `${n} things`,
  };
  const base = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, '') ?? '';
  const callout = first && left !== null && n > 1 ? whiteBox(
    `<div style="${small}">${emEsc(W.closesFirst)}</div><div style="font-weight:700">${emEsc(first.text)}</div>`
    + `<div style="${small}">${emEsc(emDay(first.day))}</div><div style="font-size:22px;font-weight:700;color:${toneOf(left)}">`
    + `${left > 0 ? left : emEsc(W.today)}</div><div style="${small}">${emEsc(left > 0 ? W.daysLeft : W.lastDay)}</div>`,
    toneOf(left)) : '';
  const items: string[] = [];
  const review = tasks.find((t) => t.key === 'hod_performance' || t.key === 'hod_potential');
  // The department figures are extra: when they cannot be worked out the reminder still goes, without that box.
  const figures = review ? await guarded(tx, (inner) => hodBlock(inner, userId, cycle.policy as Cycle['policy'], now, reads)) : null;
  const hod = figures?.value ?? null;
  const linkBox = (path: string, text: string, when: string) => whiteBox(
    `<a href="${emEsc(base + path)}" style="font-weight:700;color:#252A59;text-decoration:none">${emEsc(text)}</a>`
    + (when ? `<div style="${small}">${emEsc(when)}</div>` : ''));
  const leftOn = (day: string) => {
    const k = daysLeft(day, today);
    return `${k > 0 ? `${k} ${W.daysLeft}` : W.lastDay} · ${emDay(day)}`;
  };
  for (const section of SECTIONS) {
    const mine = tasks.filter((t) => sectionOf(t.key) === section);
    const gradeh = section === 'sec_own' ? own : undefined;
    const theirs = section === 'sec_lead' ? led : [];
    if (!mine.length && !gradeh && !theirs.length) continue;
    items.push(para(`<b>${emEsc(words[section] ?? '')}</b>`, undefined, 4));
    for (const t of mine) {
      const day = closingDay(t);
      const block = t === review ? hod : null;
      const when = [day ? leftOn(day) : '', block?.suffix ?? ''].filter(Boolean).join(' · ');
      items.push(linkBox(pathOf(t.key, cycle.id), label(t), when) + (block?.html ?? ''));
    }
    if (gradeh) items.push(linkBox('/me/performance', gradeh.text, leftOn(gradeh.day)));
    for (const l of theirs) items.push(linkBox(l.path, l.text, [l.people, l.day ? leftOn(l.day) : ''].filter(Boolean).join(' · ')));
  }
  const mail = renderTemplate(entry, words, vals, `${base}/performance`, callout + items.join(''));
  const copy = await guarded(tx, (inner) => managerCopy(inner, tenantId, userId, tasks, reads));
  return { subject: mail.subject, bodyHtml: mail.html, ccUserId: copy?.value ?? null,
    noHeadFigures: !!review && !figures, noCopy: !copy };
}

/** `userId:cycleId` of everyone the run passes over: once a day, whatever became of the day's row; and never on top of one
 * waiting or sent within the cooldown. This email and the Grade H one count as one. */
export async function remindedAlready(tx: Tx, tenantId: string, today: string, now: Date): Promise<Map<string, string>> {
  return new Map([...await tx.execute<{ key: string; kind: string }>(sql`SELECT recipient_user_id || ':' || coalesce(detail->>'cycleId', '') AS key, kind
    FROM public.onehr_email_queue WHERE tenant_id = ${tenantId} AND kind IN (${KIND}, 'gradeh_reminder') AND (detail->>'day' = ${today}
      OR status IN ('queued', 'sending') OR (status = 'sent' AND created_at > ${new Date(now.getTime() - COOLDOWN_MS).toISOString()}::timestamptz))
    ORDER BY kind = 'gradeh_reminder'`)]
    .map((r) => [r.key, r.kind]));
}

/** Everyone with something waiting, a Grade H leader with nothing else included. */
function dueTasks(waiting: Waiting, lead: ReadonlyMap<string, unknown>): Map<string, readonly Task[]> {
  const due = new Map<string, readonly Task[]>(waiting.recipients.filter((r) => r.tasks.length).map((r) => [r.userId, r.tasks]));
  for (const userId of lead.keys()) if (!due.has(userId)) due.set(userId, []);
  return due;
}

/** The run's own reader, counted. `day` is null for a day still to come: nothing has gone for it yet. */
export async function reminderCounts(tx: Tx, tenantId: string, cycleId: string, at: Date, day: string | null) {
  const waiting = await assessmentReminderWaitingTx(tx, tenantId, cycleId, at);
  const had = day ? await remindedAlready(tx, tenantId, day, at) : new Set<string>();
  const all = waiting ? [...dueTasks(waiting, await gradehLeadLines(tx, tenantId, cycleId, at)).keys()] : [];
  const due = all.filter((id) => !had.has(`${id}:${cycleId}`));
  const stopped = new Set<string>();
  for (const kind of stoppedBy(KIND, 'atQueue')) for (const id of await optedOutUsers(tx, tenantId, [kind], at)) stopped.add(id);
  const live = due.filter((id) => !stopped.has(id));
  return { people: live, optedOut: due.length - live.length };
}

export async function reminderMailSweep(tx: Tx, tenantId: string, actorId: string, now: Date) {
  const none = { queued: 0, noHeadFigures: 0, noCopy: 0, notWritten: 0 };
  let noHeadFigures = 0, noCopy = 0, notWritten = 0;
  if (!(await emailKindOn(tx, tenantId, KIND))) return none;
  const today = todayInKualaLumpur(now);
  const schedule = await datedSchedule(tx, tenantId);
  const cycles = await tx.execute<{ id: string }>(sql`SELECT c.id FROM public.review_cycle c
    JOIN public.performance_onehr_cycle o ON o.cycle_id = c.id WHERE c.status IN ('open', 'calibration') ORDER BY c.id`);
  const had = await remindedAlready(tx, tenantId, today, now);
  const out: EmailToQueue[] = [];
  for (const cycle of cycles) {
    const waiting = await assessmentReminderWaitingTx(tx, tenantId, cycle.id, now);
    if (!waiting) continue;
    const goes = emailsOn(waiting.graph.cycle.policy as Parameters<typeof emailsOn>[0], schedule, today).find((e) => e.email === 'reminder');
    if (!goes || now.getTime() < Date.parse(`${today}T${goes.time}:00+08:00`) || !stillToGo(today, goes.time, now)) continue;
    if (await skipReason(tx, tenantId, 'reminder', today)) continue;
    const reads = cycleReads(tenantId, cycle.id, now);
    for (const [userId, tasks] of dueTasks(waiting, await reads.lead(tx))) {
      if (had.has(`${userId}:${cycle.id}`)) continue;
      const made = await guarded(tx, (inner) => render(inner, tenantId, userId, waiting.graph.cycle, tasks, now, reads));
      if (!made) { notWritten += 1; continue; }
      const mail = made.value;
      if (!mail) continue;
      if (mail.noHeadFigures) noHeadFigures += 1;
      if (mail.noCopy) noCopy += 1;
      out.push({ userId, kind: KIND, subject: mail.subject, bodyHtml: mail.bodyHtml, ccUserId: mail.ccUserId ?? undefined,
        detail: { cycleId: cycle.id, day: today, ...(mail.noHeadFigures ? { noHeadFigures: true } : {}) } });
    }
  }
  if (out.length) await queueEmails(tx, tenantId, actorId, out, now);
  return { queued: out.length, noHeadFigures, noCopy, notWritten };
}

export async function recheckReminderMail(tx: Tx, tenantId: string, id: string, now: Date): Promise<boolean> {
  return recheckQueued(tx, tenantId, id, async (_kind, userId, detail) => {
    const { cycleId } = detail as { cycleId: string };
    const waiting = await assessmentReminderWaitingTx(tx, tenantId, cycleId, now);
    if (!waiting) return null;
    const reads = cycleReads(tenantId, cycleId, now);
    const tasks = dueTasks(waiting, await reads.lead(tx)).get(userId);
    if (!tasks) return null;
    const mail = await render(tx, tenantId, userId, waiting.graph.cycle, tasks, now, reads);
    return mail && { subject: mail.subject, bodyHtml: mail.bodyHtml, ccUserId: mail.ccUserId };
  });
}

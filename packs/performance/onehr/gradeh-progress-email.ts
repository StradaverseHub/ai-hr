/**
 * The two Grade H progress emails: how far a head of department's or a BU CEO's people are, in counts, with the table of the
 * leader progress email (live OneHR's `gradeh_prog_view`, `gradeh_prog_mail`, `gradeh_prog_auto`). Queued once a day at
 * Everyone's reminder's time, and worked out again just before each goes. No name but the leader's own and the line managers'.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import messages from '../../../messages/en.json';
import { addDays, stillToGo } from './email-days';
import { emEsc, renderTemplate, whiteBox } from './email-layout';
import { skipReason } from './email-skip';
import { reminderTiming } from './email-timing';
import { catalogueEntry, emailKindOn, emailSettings, queueEmails, recheckQueued, type EmailToQueue } from './email-service';
import { LEAD_DAYS_BEFORE } from './gradeh-progress-days';
import { gradehProgressPlan, progressKind, type BuCeoProgress, type GradehProgress, type HodProgress, type TeamCount } from './gradeh-progress-people';
import { asAt, byName, fill, HOD_ROWS, joinNames, L, placeTitle, progressTable, type TableRow } from './leader-progress-email';
import { GH_PROG_KIND } from './midyear-outbox-model';

const G = messages.workflowEmail.gradehProgress;
const KINDS = [GH_PROG_KIND.hod, GH_PROG_KIND.buceo] as const;

const parts = (at: Date, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'Asia/Kuala_Lumpur' }).format(at).replace(/^(\w+),/, '$1');
/** "Sat 21 Nov" and "Sat 21 Nov, 23:59". */
const dayOf = (at: Date) => parts(at, { weekday: 'short', day: 'numeric', month: 'short' });
const whenOf = (at: Date) => `${dayOf(at)}, ${parts(at, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`;
const daysLeft = (closes: Date | null, day: string) => {
  const close = closes && todayInKualaLumpur(closes);
  return !close ? G.nowOpen : close <= day ? G.lastDay : close === addDays(day, LEAD_DAYS_BEFORE[0]) ? G.daysLeft : G.nowOpen;
};

const share = (done: number, of: number) => Math.floor((done * 100) / of);
const add = (rows: readonly TeamCount[]) => rows.reduce((t, r) =>
  ({ people: t.people + r.people, submitted: t.submitted + r.submitted, acknowledged: t.acknowledged + r.acknowledged }), { people: 0, submitted: 0, acknowledged: 0 });
const people = (n: number) => fill(G.people, { n });
const box = (lines: readonly (readonly [string, string])[]) => whiteBox(lines.map(([k, v]) => `<b>${emEsc(k)}</b>: ${emEsc(v)}`).join('<br>'));

function hodBody(p: HodProgress) {
  const row = (name: string, t: Omit<TeamCount, 'manager'>): TableRow =>
    ({ name, under: people(t.people), cells: [[t.people, t.submitted], [t.people, t.acknowledged]] });
  const done = (t: TeamCount) => t.submitted === t.people && t.acknowledged === t.people;
  const named = p.teams.map((t) => ({ ...t, name: t.manager ? fill(L.managerTeam, { name: t.manager }) : null }));
  // Furthest behind first.
  const left = named.filter((t) => !done(t)).map((t) => ({ ...t, name: t.name ?? L.noManager })).sort((a, b) =>
    share(a.acknowledged, a.people) - share(b.acknowledged, b.people) || share(a.submitted, a.people) - share(b.submitted, b.people) || byName(a.name, b.name));
  const rest = left.slice(HOD_ROWS);
  const rows = left.slice(0, HOD_ROWS).map((t) => row(t.name, t));
  if (rest.length) rows.push(row(rest.length === 1 ? L.oneMore : fill(L.more, { n: rest.length }), add(rest)));
  const all = add(p.teams);
  const stages = p.stages.map((s) => [G[s.stage], s.signed ? G.stageDone : [G.stageOpen,
    ` ${fill(G.reviewed, { n: s.reviewed, people: all.people })}`,
    s.closesAt ? ` · ${fill(G.closes, { when: whenOf(s.closesAt) })}` : ''].join('')] as const);
  const closes = p.stages.flatMap((s) => (s.signed || !s.closesAt ? [] : [s.closesAt])).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
  return {
    scope: joinNames([...p.units].sort()) || G.yourDepartment, closes, counts: { people: String(all.people), acknowledged: String(all.acknowledged) },
    html: progressTable([L.team, G.submitted, G.acknowledged], rows, row(L.wholeDepartment, all),
      named.filter(done).map((t) => t.name ?? L.noManagerTeam).sort(byName)) + box(stages),
    path: '/performance/department/gradeh', because: 'you are the HOD of Grade H people in',
  };
}

function buCeoBody(p: BuCeoProgress) {
  const sum = (rows: readonly { people: number; finished: number }[]) =>
    rows.reduce((t, r) => ({ people: t.people + r.people, finished: t.finished + r.finished }), { people: 0, finished: 0 });
  const row = (name: string, t: { people: number; finished: number }): TableRow => ({ name, under: people(t.people), cells: [[t.people, t.finished]] });
  const all = sum(p.units.flatMap((u) => u.departments));
  return {
    scope: joinNames(p.units.map((u) => u.name)), closes: p.closesAt, counts: { people: String(all.people), finished: String(all.finished) },
    html: p.units.map((u) => {
      const rows = u.departments.map((d) => ({ ...d, name: d.department ?? L.noDepartment }))
        .sort((a, b) => share(a.finished, a.people) - share(b.finished, b.people) || byName(a.name, b.name));
      return (p.units.length > 1 ? placeTitle(u.name) : '')
        + progressTable([L.department, G.hodFinished], rows.map((d) => row(d.name, d)), row(L.allDepartments, sum(u.departments)))
        + (p.closesAt ? box([[G.signOffCloses, whenOf(p.closesAt)]]) : '');
    }).join(''),
    path: p.units.length === 1 ? `/performance/unit/gradeh?unit=${p.units[0]!.companyId}` : '/performance', because: 'you are the BU CEO of',
  };
}

/** One leader's email as it reads at `now`, for its send day. `saved` is the wording of its kind. */
export function gradehProgressMail(p: GradehProgress, saved: Readonly<Record<string, string>>, cycle: string, day: string, now: Date) {
  const body = p.kind === 'hod' ? hodBody(p) : buCeoBody(p);
  const name = p.leader.firstName ?? p.leader.fullName;
  const mail = renderTemplate(catalogueEntry(progressKind(p)), {
    ...saved, sub: `${body.scope} · as at ${asAt(now)}`,
    footer: `You get this because ${body.because} ${body.scope}. It goes the day your part opens for you, 3 days before it closes and on its last day.`,
  }, {
    display_name: p.leader.preferredName ?? name, first_name: name, full_name: p.leader.fullName, cycle, scope: body.scope, ...body.counts,
    closes: body.closes ? dayOf(body.closes) : '', days_left: daysLeft(body.closes, day),
  }, `${process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, '') ?? ''}${body.path}`, body.html);
  return { subject: mail.subject, bodyHtml: mail.html };
}

const wordsOf = async (tx: Tx, tenantId: string, kind: string) => (await emailSettings(tx, tenantId)).find((s) => s.kind === kind)?.words ?? {};

export async function gradehProgressSweep(tx: Tx, tenantId: string, actorId: string, now: Date): Promise<{ queued: number }> {
  const on = new Set<string>();
  for (const kind of KINDS) if (await emailKindOn(tx, tenantId, kind)) on.add(kind);
  if (!on.size) return { queued: 0 };
  const today = todayInKualaLumpur(now);
  const { sendTime } = await reminderTiming(tx, tenantId);
  if (now.getTime() < Date.parse(`${today}T${sendTime}:00+08:00`) || !stillToGo(today, sendTime, now)) return { queued: 0 };
  for (const [key, kind] of [['gh_lp_hod', GH_PROG_KIND.hod], ['gh_lp_buceo', GH_PROG_KIND.buceo]] as const) {
    if (await skipReason(tx, tenantId, key, today)) on.delete(kind);
  }
  if (!on.size) return { queued: 0 };
  const plan = await gradehProgressPlan(tx, tenantId, today, now);
  if (!plan) return { queued: 0 };
  // Once a day for each role, whatever became of the day's row; the queue's own index holds two runs at once to it.
  const had = new Set([...await tx.execute<{ key: string }>(sql`SELECT kind || ':' || recipient_user_id AS key FROM public.onehr_email_queue
    WHERE tenant_id = ${tenantId} AND kind IN (${KINDS[0]}, ${KINDS[1]}) AND detail->>'day' = ${today}`)].map((r) => r.key));
  const words = new Map<string, Readonly<Record<string, string>>>();
  for (const kind of on) words.set(kind, await wordsOf(tx, tenantId, kind));
  const out: EmailToQueue[] = plan.leaders.flatMap((p) => {
    const kind = progressKind(p), userId = p.leader.userId;
    return !on.has(kind) || had.has(`${kind}:${userId}`) ? []
      : [{ userId, kind, ...gradehProgressMail(p, words.get(kind)!, plan.cycle.name, today, now), detail: { cycleId: plan.cycle.id, day: today } }];
  });
  return { queued: out.length ? (await queueEmails(tx, tenantId, actorId, out, now)).queued : 0 };
}

export async function recheckGradehProgress(tx: Tx, tenantId: string, id: string, now: Date): Promise<boolean> {
  return recheckQueued(tx, tenantId, id, async (kind, userId, detail) => {
    const { cycleId, day } = detail as { cycleId: string; day: string };
    // "Last day" and "3 days left" are true on their own day only.
    if (todayInKualaLumpur(now) !== day) return 'its day had passed';
    const plan = await gradehProgressPlan(tx, tenantId, day, now, userId);
    const mine = plan?.leaders.find((p) => progressKind(p) === kind);
    return plan && mine && plan.cycle.id === cycleId ? gradehProgressMail(mine, await wordsOf(tx, tenantId, kind), plan.cycle.name, day, now) : null;
  });
}

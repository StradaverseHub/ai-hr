/**
 * The 'late_pass_reminder' email: what each holder of an open late pass still has to send in. The day's sweep and the
 * re-check before sending. A part whose submission cannot be told yet (leader and Grade H parts) is never queued.
 * Opt-outs: no store exists yet, so none is applied.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { stillToGo } from './email-days';
import { emEsc, para, renderTemplate } from './email-layout';
import { catalogueEntry, emailKindOn, emailSettings, queueEmails, recheckQueued, type EmailToQueue } from './email-service';

const KIND = 'late_pass_reminder';
const SEND_TIME = '08:30';
const OWN: Record<string, string> = {
  pm_results: 'KPI check-in', tc_self: 'competency self-assessment', idp_self: 'Career Plan', f360: '360 feedback',
};
const REVIEW: Record<string, string> = { pm_approve: 'KPI moderation', tc_approve: 'Competency review', idp_review: 'Career Plan review' };

type Pass = {
  user_id: string; cycle_id: string; cycle: string; part: string; until: string; full_name: string; first_name: string | null;
  preferred_name: string | null; other: string | null;
};

/** Open passes with something not yet sent in, given before \`day\` (nothing goes the day a pass is given). */
async function waiting(tx: Tx, tenantId: string, day: string, now: Date, userId?: string): Promise<Pass[]> {
  const today = todayInKualaLumpur(now);
  const at = now.toISOString();
  return [...await tx.execute<Pass>(sql`
    SELECT u.id AS user_id, o.cycle_id, c.name AS cycle, o.part, o.until_at::text AS until, p.full_name, p.first_name, p.preferred_name,
      CASE WHEN o.subject_employment_id <> o.holder_employment_id THEN sp.full_name END AS other
    FROM public.performance_onehr_late_pass o
    JOIN public.review_cycle c ON c.id = o.cycle_id AND c.status IN ('open', 'calibration')
    JOIN public.employment e ON e.id = o.holder_employment_id AND (e.terminated_on IS NULL OR e.terminated_on > ${today}::date)
    JOIN public.person p ON p.id = e.person_id
    JOIN public.app_user u ON u.person_id = p.id AND u.tenant_id = o.tenant_id
    LEFT JOIN public.employment se ON se.id = o.subject_employment_id
    LEFT JOIN public.person sp ON sp.id = se.person_id
    WHERE o.tenant_id = ${tenantId} AND o.closed_at IS NULL AND o.until_at > ${at}::timestamptz
      AND (o.given_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date < ${day}::date
      ${userId ? sql`AND u.id = ${userId}::uuid` : sql``}
      AND (o.parent_id IS NULL OR EXISTS (SELECT 1 FROM public.performance_onehr_late_pass up
        WHERE up.tenant_id = o.tenant_id AND up.id = o.parent_id AND up.close_kind = 'used'))
      AND NOT (o.part <> 'f360' AND coalesce(app.onehr_subject_released(o.cycle_id, o.subject_employment_id), false))
      AND app.onehr_step_submitted(o.cycle_id, o.part, coalesce(o.subject_employment_id, o.holder_employment_id),
        o.holder_employment_id, NULL::uuid) IS FALSE
    ORDER BY u.id, o.until_at`)];
}

const when = (iso: string) => new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kuala_Lumpur',
}).format(new Date(iso));

/** One cycle's passes of one person, earliest first. */
async function render(tx: Tx, tenantId: string, passes: readonly Pass[]) {
  const one = passes[0]!;
  const words = (await emailSettings(tx, tenantId)).find((s) => s.kind === KIND)?.words ?? {};
  const name = one.first_name ?? one.full_name;
  const vals = { display_name: one.preferred_name ?? name, first_name: name, full_name: one.full_name, cycle: one.cycle, until: when(one.until) };
  const boxes = passes.map((pass) => {
    const label = OWN[pass.part] ?? REVIEW[pass.part] ?? pass.part;
    const what = pass.other ? `${label} of ${pass.other}` : label;
    return para(`<b>${emEsc(what)}</b><br>Open for you until ${emEsc(when(pass.until))}`,
      'padding:10px 14px;border:1px solid #e3e5ee;border-radius:8px;font:14px/1.5 Arial,sans-serif;color:#3a4060', 10);
  }).join('');
  const url = `${process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, '') ?? ''}/performance`;
  const mail = renderTemplate(catalogueEntry(KIND), words, vals, url, boxes, 'opening', true);
  return { subject: mail.subject, bodyHtml: mail.html };
}

export async function latePassMailSweep(tx: Tx, tenantId: string, actorId: string, now: Date): Promise<{ queued: number }> {
  const today = todayInKualaLumpur(now);
  if (now.getTime() < Date.parse(`${today}T${SEND_TIME}:00+08:00`) || !stillToGo(today, SEND_TIME, now)) return { queued: 0 };
  if (!(await emailKindOn(tx, tenantId, KIND))) return { queued: 0 };
  // Once a day, whatever became of the day's row.
  const had = new Set([...await tx.execute<{ id: string }>(sql`SELECT recipient_user_id AS id FROM public.onehr_email_queue
    WHERE tenant_id = ${tenantId} AND kind = ${KIND} AND detail->>'day' = ${today}`)].map((r) => r.id));
  const byPerson = new Map<string, Pass[]>();
  for (const pass of await waiting(tx, tenantId, today, now)) {
    if (had.has(pass.user_id)) continue;
    const list = byPerson.get(pass.user_id) ?? [];
    // One email a person a day: the cycle of their earliest pass.
    if (!list.length || list[0]!.cycle_id === pass.cycle_id) byPerson.set(pass.user_id, [...list, pass]);
  }
  const out: EmailToQueue[] = [];
  for (const [userId, passes] of byPerson) {
    out.push({ userId, kind: KIND, ...await render(tx, tenantId, passes), detail: { cycleId: passes[0]!.cycle_id, day: today } });
  }
  if (out.length) await queueEmails(tx, tenantId, actorId, out, now);
  return { queued: out.length };
}

export async function recheckLatePassMail(tx: Tx, tenantId: string, id: string, now: Date): Promise<boolean> {
  return recheckQueued(tx, tenantId, id, async (_kind, userId, detail) => {
    const { cycleId, day } = detail as { cycleId: string; day: string };
    const passes = (await waiting(tx, tenantId, day, now, userId)).filter((p) => p.cycle_id === cycleId);
    return passes.length ? render(tx, tenantId, passes) : null;
  });
}

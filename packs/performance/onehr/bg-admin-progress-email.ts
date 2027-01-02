/**
 * The BG admin status email (`lp_bgadmin`, OneHR `bga_admins`): each business unit of their own group, counts only,
 * sent to the notification addresses saved on the admin's account. An account with no address gets none.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { company } from '../../../db/schema';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import messages from '../../../messages/en.json';
import { businessGroupOf } from './business-group';
import { emailsOn, stillToGo } from './email-days';
import { datedSchedule } from './email-timing';
import { renderTemplate } from './email-layout';
import { skipReason } from './email-skip';
import { catalogueEntry, emailSettings, queueEmails, type EmailToQueue } from './email-service';
import {
  aheadLines, inCounts, liveParts, loadLpWorld, lpCycles, percentOf, placeSection, tables, type Cycle, type LpWorld,
} from './leader-progress-email';
import { LP_PARTS } from './leader-progress-counts';

export const BG_ADMIN_KIND = 'lp_bgadmin';
const L = messages.workflowEmail.leaderProgress;

type Admin = { userId: string; address: string; groupId: string; name: string };
type Companies = ReadonlyMap<string, { parentId: string | null; name: string }>;

/** Admins of a whole group only: a unit, learning or company role gets none, nor does a demo account. */
async function groupAdmins(tx: Tx, tenantId: string, companies: Companies): Promise<Admin[]> {
  // A group-wide admin role, or a `bg_admin` grant with no OneHR role over it.
  const rows = [...await tx.execute<{ user_id: string; address: string; company_id: string; name: string | null }>(sql`
    WITH grants AS (
      SELECT h.app_user_id, s.company_id FROM public.onehr_admin_role_holder h
        JOIN public.onehr_admin_role r ON r.tenant_id = h.tenant_id AND r.id = h.role_id AND r.scope_kind = 'group' AND r.retired_at IS NULL
        JOIN public.onehr_admin_role_scope s ON s.tenant_id = h.tenant_id AND s.app_user_id = h.app_user_id
        WHERE h.tenant_id = ${tenantId}
      UNION
      SELECT a.app_user_id, a.company_id FROM public.role_assignment a
        WHERE a.tenant_id = ${tenantId} AND a.role::text = 'bg_admin' AND a.company_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public.onehr_admin_role_holder h WHERE h.tenant_id = a.tenant_id AND h.app_user_id = a.app_user_id)
    )
    SELECT u.id AS user_id, n.email AS address, g.company_id, p.full_name AS name
    FROM grants g
    JOIN public.app_user u ON u.tenant_id = ${tenantId} AND u.id = g.app_user_id AND u.archived_at IS NULL
    JOIN public.onehr_admin_notify_email n ON n.tenant_id = u.tenant_id AND n.app_user_id = u.id
    LEFT JOIN public.person p ON p.id = u.person_id
    WHERE app.onehr_admin_mailable(u.id)
      AND NOT EXISTS (SELECT 1 FROM public.role_assignment a
        WHERE a.tenant_id = u.tenant_id AND a.app_user_id = u.id AND a.role::text = 'super_admin')
      AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_person y
        JOIN public.employment e ON e.tenant_id = y.tenant_id AND e.id = y.employment_id
        WHERE y.tenant_id = u.tenant_id AND e.person_id = u.person_id AND y.is_demo = 1)
    ORDER BY 1, 3, 2`)];
  // A grant on a unit under a group is not a grant of the group.
  return rows.filter((r) => companies.get(r.company_id) && !companies.get(r.company_id)!.parentId)
    .map((r) => ({ userId: r.user_id, address: r.address, groupId: r.company_id, name: r.name ?? '' }));
}

const companiesOf = async (tx: Tx): Promise<Companies> => new Map((await tx
  .select({ id: company.id, parentId: company.parentCompanyId, name: company.legalName }).from(company)).map((c) => [c.id, c]));

function adminSection(w: LpWorld, admin: Admin, companies: Companies, parts: ReturnType<typeof liveParts>) {
  const scope = companies.get(admin.groupId)?.name ?? '';
  const people = [...w.counts.people.values()]
    .filter((p) => inCounts(p) && p.companyId !== null && businessGroupOf(companies, p.companyId) === admin.groupId);
  const section = placeSection(scope, people, (p) => p.company || L.noUnit, L.allUnits, parts);
  return { scope, section };
}

function render(w: LpWorld, admin: Admin, companies: Companies, words: Readonly<Record<string, string>>, cycle: Cycle, now: Date, sendTime: string) {
  const today = todayInKualaLumpur(now);
  const parts = liveParts(cycle.policy, LP_PARTS, today);
  if (!parts.length) return null;
  const { scope, section } = adminSection(w, admin, companies, parts);
  if (!section) return null;
  const asAt = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kuala_Lumpur',
  }).format(now).replace(/^(\w+),/, '$1');
  const full = admin.name;
  const vals = {
    display_name: full, first_name: full, full_name: full, scope, cycle: cycle.name, as_at: asAt, percent: percentOf([section], parts),
  };
  const url = `${process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, '') ?? ''}/performance?view=groups`;
  const mail = renderTemplate(catalogueEntry(BG_ADMIN_KIND), {
    ...words, sub: `${scope} · as at ${asAt}`,
    footer: `You get this because this address is on the notification emails of an AI+ OneHR admin account for ${scope}. `
      + `It goes out every day at ${sendTime} from the day after a part opens, while it is open.`,
  }, vals, url, tables([section], L.unit, parts, cycle.policy) + aheadLines(cycle.policy, LP_PARTS, today));
  return { subject: mail.subject, bodyHtml: mail.html };
}

/** The run's own list of admin addresses, counted. */
export async function bgAdminCounts(tx: Tx, tenantId: string, cycle: Cycle, at: Date, day: string | null) {
  const date = todayInKualaLumpur(at);
  const parts = liveParts(cycle.policy, LP_PARTS, date);
  const companies = await companiesOf(tx);
  const admins = await groupAdmins(tx, tenantId, companies);
  if (!admins.length || !parts.length) return { people: 0 };
  const had = new Set(!day ? [] : [...await tx.execute<{ key: string }>(sql`SELECT recipient_user_id || ':' || coalesce(to_address, '') || ':'
      || coalesce(detail->>'groupId', '') AS key FROM public.onehr_email_queue WHERE tenant_id = ${tenantId} AND kind = ${BG_ADMIN_KIND}
      AND detail->>'day' = ${day} AND detail->>'cycleId' = ${cycle.id}`)].map((r) => r.key));
  const world = await loadLpWorld(tx, tenantId, cycle.id, date);
  return { people: admins.filter((a) => !had.has(`${a.userId}:${a.address}:${a.groupId}`)
    && adminSection(world, a, companies, parts).section).length };
}

export async function bgAdminMailSweep(tx: Tx, tenantId: string, actorId: string, now: Date): Promise<{ queued: number }> {
  const setting = (await emailSettings(tx, tenantId)).find((s) => s.kind === BG_ADMIN_KIND);
  if (!setting?.on) return { queued: 0 };
  const today = todayInKualaLumpur(now);
  const schedule = await datedSchedule(tx, tenantId);
  const had = new Set([...await tx.execute<{ key: string }>(sql`SELECT recipient_user_id || ':' || coalesce(to_address, '') || ':'
      || coalesce(detail->>'cycleId', '') || ':' || coalesce(detail->>'groupId', '') AS key
    FROM public.onehr_email_queue WHERE tenant_id = ${tenantId} AND kind = ${BG_ADMIN_KIND} AND detail->>'day' = ${today}`)].map((r) => r.key));
  const companies = await companiesOf(tx);
  const admins = await groupAdmins(tx, tenantId, companies);
  const out: EmailToQueue[] = [];
  for (const cycle of admins.length ? await lpCycles(tx) : []) {
    const goes = emailsOn(cycle.policy, schedule, today, null).find((e) => e.email === 'bga');
    if (!goes || now.getTime() < Date.parse(`${today}T${goes.time}:00+08:00`) || !stillToGo(today, goes.time, now)) continue;
    if (await skipReason(tx, tenantId, 'bga', today)) continue;
    const world = await loadLpWorld(tx, tenantId, cycle.id, today);
    for (const a of admins) {
      if (had.has(`${a.userId}:${a.address}:${cycle.id}:${a.groupId}`)) continue;
      const mail = render(world, a, companies, setting.words, cycle, now, goes.time);
      if (mail) out.push({ userId: a.userId, toAddress: a.address, kind: BG_ADMIN_KIND, ...mail, detail: { cycleId: cycle.id, day: today, groupId: a.groupId, address: a.address } });
    }
  }
  return { queued: out.length ? (await queueEmails(tx, tenantId, actorId, out, now)).queued : 0 };
}

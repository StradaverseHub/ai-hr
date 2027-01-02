/**
 * The BG admin status email (`lp_bgadmin`, OneHR `bga_admins`): each business unit of their own group, counts only,
 * sent to the notification addresses saved on the admin's account. An account with no address gets none.
 * `bgAdminPick` says who gets it and why the others do not: the sender and the day's count both read it.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { company } from '../../../db/schema';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import messages from '../../../messages/en.json';
import { businessGroupOf } from './business-group';
import { emailsOn, stillToGo } from './email-days';
import type { EmailPick, LeftOut, LeftOutReason } from './email-pick';
import { datedSchedule } from './email-timing';
import { renderTemplate } from './email-layout';
import { skipReason } from './email-skip';
import { catalogueEntry, emailSettings, queueEmails, type EmailToQueue } from './email-service';
import {
  aheadLines, inCounts, liveParts, loadLpWorld, lpCycles, percentOf, placeSection, tables, type Cycle, type LpWorld,
} from './leader-progress-email';
import { requireYearendSuper } from './yearend-super-gate';
import { LP_PARTS } from './leader-progress-counts';

export const BG_ADMIN_KIND = 'lp_bgadmin';
const L = messages.workflowEmail.leaderProgress;

type Admin = { userId: string; address: string; groupId: string; name: string };
/** One address of one admin of one group; `address` is null when the account has none saved. */
export type BgAdminCandidate = Omit<Admin, 'address'> & { address: string | null; shut: 'left' | 'sign_in_blocked' | null };
type Companies = ReadonlyMap<string, { parentId: string | null; name: string }>;

/**
 * Admins of a whole group, those who can no longer be mailed included: a unit, learning or company role is not one, nor
 * is a demo account. Rows for the tenant-wide super admin only.
 */
export async function bgAdminCandidates(tx: Tx, tenantId: string, companies: Companies, today: string): Promise<BgAdminCandidate[]> {
  // A group-wide admin role, or a `bg_admin` grant with no OneHR role over it.
  const rows = [...await tx.execute<{
    user_id: string; address: string | null; company_id: string; name: string | null; shut: BgAdminCandidate['shut'];
  }>(sql`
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
    SELECT u.id AS user_id, n.email AS address, g.company_id, p.full_name AS name,
      CASE WHEN app.onehr_admin_mailable(u.id) THEN NULL
        WHEN EXISTS (SELECT 1 FROM public.employment e WHERE e.tenant_id = u.tenant_id AND e.person_id = u.person_id AND e.voided_at IS NULL)
          AND NOT EXISTS (SELECT 1 FROM public.employment e WHERE e.tenant_id = u.tenant_id AND e.person_id = u.person_id
            AND e.voided_at IS NULL
            AND coalesce(LEAST(e.resignation_date, e.last_working_date, e.terminated_on) >= ${today}::date, true)) THEN 'left'
        ELSE 'sign_in_blocked' END AS shut
    FROM grants g
    JOIN public.app_user u ON u.tenant_id = ${tenantId} AND u.id = g.app_user_id
    LEFT JOIN public.onehr_admin_notify_email n ON n.tenant_id = u.tenant_id AND n.app_user_id = u.id
    LEFT JOIN public.person p ON p.id = u.person_id
    WHERE app.onehr_ye_super()
      AND NOT EXISTS (SELECT 1 FROM public.role_assignment a
        WHERE a.tenant_id = u.tenant_id AND a.app_user_id = u.id AND a.role::text = 'super_admin')
      AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_person y
        JOIN public.employment e ON e.tenant_id = y.tenant_id AND e.id = y.employment_id
        WHERE y.tenant_id = u.tenant_id AND e.person_id = u.person_id AND y.is_demo = 1)
    ORDER BY 1, 3, 2`)];
  // A grant on a unit under a group is not a grant of the group.
  return rows.filter((r) => companies.get(r.company_id) && !companies.get(r.company_id)!.parentId)
    .map((r) => ({ userId: r.user_id, address: r.address, groupId: r.company_id, name: r.name ?? '', shut: r.shut }));
}

/** One entry: a person, a business group and an address, the address in lower case, as the queue's once-a-day key has it. */
const entry = (userId: string, groupId: string, address: string | null) => `${userId} ${groupId} ${address?.toLowerCase()}`;

/** The one reason kept for someone left out of more than one of their groups: the first of these. */
const BG_ADMIN_REASONS: readonly LeftOutReason[] = ['left', 'sign_in_blocked', 'already_sent', 'part_closed', 'no_email', 'nothing_to_do'];

/**
 * The choosing, with no database. A recipient is one address of one admin of one group; someone sent none of theirs is
 * left out once, with one reason.
 */
export function chooseBgAdmins(candidates: readonly BgAdminCandidate[], state: {
  open: boolean; had(c: BgAdminCandidate): boolean; reports(groupId: string): boolean;
}): { recipients: Admin[]; leftOut: LeftOut[] } {
  const recipients: Admin[] = [];
  const passed = new Map<string, LeftOutReason[]>();
  const taken = new Set<string>();
  for (const c of candidates) {
    const reason: LeftOutReason | null = c.shut ?? (state.had(c) ? 'already_sent' : !state.open ? 'part_closed'
      : !state.reports(c.groupId) ? 'nothing_to_do' : c.address === null ? 'no_email' : null);
    if (reason) passed.set(c.userId, [...passed.get(c.userId) ?? [], reason]);
    else if (!taken.has(entry(c.userId, c.groupId, c.address))) {
      taken.add(entry(c.userId, c.groupId, c.address));
      recipients.push({ userId: c.userId, address: c.address!, groupId: c.groupId, name: c.name });
    }
  }
  const sent = new Set(recipients.map((r) => r.userId));
  const leftOut = [...passed].filter(([userId]) => !sent.has(userId))
    .map(([userId, reasons]): LeftOut => ({ userId, reason: BG_ADMIN_REASONS.find((r) => reasons.includes(r))! }));
  return { recipients, leftOut };
}

const companiesOf = async (tx: Tx): Promise<Companies> => new Map((await tx
  .select({ id: company.id, parentId: company.parentCompanyId, name: company.legalName }).from(company)).map((c) => [c.id, c]));

function adminSection(w: LpWorld, groupId: string, companies: Companies, parts: ReturnType<typeof liveParts>) {
  const scope = companies.get(groupId)?.name ?? '';
  const people = [...w.counts.people.values()]
    .filter((p) => inCounts(p) && p.companyId !== null && businessGroupOf(companies, p.companyId) === groupId);
  const section = placeSection(scope, people, (p) => p.company || L.noUnit, L.allUnits, parts);
  return { scope, section };
}

function render(w: LpWorld, admin: Admin, companies: Companies, words: Readonly<Record<string, string>>, cycle: Cycle, now: Date, sendTime: string) {
  const today = todayInKualaLumpur(now);
  const parts = liveParts(cycle.policy, LP_PARTS, today);
  if (!parts.length) return null;
  const { scope, section } = adminSection(w, admin.groupId, companies, parts);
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

export type BgAdminPick = EmailPick<Admin> & { world: LpWorld | null; companies: Companies };

/**
 * Who gets one cycle's BG admin email at `now` and who is left out: the sender and the day's count both read this.
 * `day` marks the entries already sent it that day.
 */
export async function bgAdminPick(tx: Tx, tenantId: string, cycle: Cycle, day: string | null, now: Date): Promise<BgAdminPick> {
  await requireYearendSuper(tx, tenantId, 'who gets the BG admin progress email');
  const date = todayInKualaLumpur(now);
  const parts = liveParts(cycle.policy, LP_PARTS, date);
  const companies = await companiesOf(tx);
  const candidates = await bgAdminCandidates(tx, tenantId, companies, date);
  const had = new Set(!day ? [] : [...await tx.execute<{ id: string; group_id: string; address: string }>(sql`
    SELECT recipient_user_id AS id, detail->>'groupId' AS group_id, to_address AS address FROM public.onehr_email_queue
    WHERE tenant_id = ${tenantId} AND kind = ${BG_ADMIN_KIND} AND detail->>'day' = ${day}`)]
    .map((r) => entry(r.id, r.group_id, r.address)));
  const world = candidates.length && parts.length ? await loadLpWorld(tx, tenantId, cycle.id, date) : null;
  const choice = chooseBgAdmins(candidates, {
    open: parts.length > 0,
    had: (c) => had.has(entry(c.userId, c.groupId, c.address)),
    reports: (groupId) => !!world && !!adminSection(world, groupId, companies, parts).section,
  });
  const on = (await emailSettings(tx, tenantId)).some((s) => s.kind === BG_ADMIN_KIND && s.on);
  const held = !on ? 'email_off' : (await skipReason(tx, tenantId, 'bga', date)) ? 'day_skipped' : null;
  return { ...choice, held, world, companies };
}

/** The run's own list of admin addresses, counted, and the admins with none saved. */
export async function bgAdminCounts(tx: Tx, tenantId: string, cycle: Cycle, at: Date, day: string | null) {
  const pick = await bgAdminPick(tx, tenantId, cycle, day, at);
  const noEmail = pick.leftOut.filter((l) => l.reason === 'no_email').length;
  return { people: pick.recipients.length, noEmail, left: pick.leftOut.length };
}

export async function bgAdminMailSweep(tx: Tx, tenantId: string, actorId: string, now: Date): Promise<{ queued: number }> {
  const setting = (await emailSettings(tx, tenantId)).find((s) => s.kind === BG_ADMIN_KIND);
  if (!setting?.on) return { queued: 0 };
  const today = todayInKualaLumpur(now);
  const schedule = await datedSchedule(tx, tenantId);
  const out: EmailToQueue[] = [];
  for (const cycle of await lpCycles(tx)) {
    const goes = emailsOn(cycle.policy, schedule, today, null).find((e) => e.email === 'bga');
    if (!goes || now.getTime() < Date.parse(`${today}T${goes.time}:00+08:00`) || !stillToGo(today, goes.time, now)) continue;
    if (await skipReason(tx, tenantId, 'bga', today)) continue;
    const { world, companies, recipients } = await bgAdminPick(tx, tenantId, cycle, today, now);
    for (const a of recipients) {
      const mail = render(world!, a, companies, setting.words, cycle, now, goes.time);
      if (mail) out.push({ userId: a.userId, toAddress: a.address, kind: BG_ADMIN_KIND, ...mail, detail: { cycleId: cycle.id, day: today, groupId: a.groupId, address: a.address } });
    }
  }
  return { queued: out.length ? (await queueEmails(tx, tenantId, actorId, out, now)).queued : 0 };
}

import * as emailSvc from '../../packs/performance/onehr/yearend-release-email-service';
import type { EmailStore, EmailPorts, EmailUser, SeatHolder } from '../../packs/performance/onehr/yearend-release-email-service';
import { fmtSec as _fmtSec } from './yearend-4a-world';
import { run as run5a, loadCases as lc, loadFixture as lf, norm, type Case, type Row, type WorldExt, type WorldEnv } from './yearend-5a-world';

// Year-End slice 5c: the release e-mail queue over the 5a / 5b world. The oracle is scripts/onehr-parity/yearend_5c.py (its shims are the EmailPorts below, hook for hook).
// Shared by the replay (test/onehr-yearend-5c.test.ts) and the TS mutant sweep. No vitest import.
export { norm };
export type { Case, Row };
void _fmtSec;
export const loadCases = (): Case[] => lc('5c');
export const loadFixture = () => lf('5c');
const asc = (a: number, b: number): number => a - b;
const obj = (m: Map<number, unknown>): Row => Object.fromEntries([...m].sort((a, b) => a[0] - b[0]).map(([k, v]) => [String(k), v]));

export const EXT: WorldExt = {
  suite: '5c',
  tables: ['release_emails', 'buceo_seats', 'pm_calibration_sessions', 'calibration_sessions', 'pm_calibration_adjustments', 'calibration_adjustments', 'users'],
  shown: [['release_emails', ['cycle_id', 'step', 'recipient_id', 'subject_id', 'kind']]],
  install(env: WorldEnv) {
    const { t, st, nowUtc } = env;
    const norm1 = (u: Row): EmailUser => ({ ...u, left_at: (u.left_at as string) ?? null, manager_id: (u.manager_id as number) ?? null, hod_id: (u.hod_id as number) ?? null, email: (u.email as string) ?? null,
      business_group: (u.business_group as string) ?? null, company: (u.company as string) ?? null, full_name: (u.full_name as string) ?? null }) as EmailUser;
    const idStore: EmailStore = {
      async buceoSeatHolders(): Promise<SeatHolder[]> {
        const out: SeatHolder[] = [];
        for (const s of t.buceo_seats) { const u = t.users.find((x) => x.id === s.user_id); if (u) out.push({ business_group: s.business_group as string, company: s.company as string, id: u.id as number, left_at: (u.left_at as string) ?? null }); }
        return out;
      },
      async activeNonAdminIds(ids) { const set = new Set(ids); return new Set(t.users.filter((u) => set.has(u.id as number) && (u.left_at ?? null) === null && u.role !== 'admin').map((u) => u.id as number)); },
      async bgMoved(axis, key, ids) {
        const adj = axis === 'pm' ? t.pm_calibration_adjustments : t.calibration_adjustments; const ses = axis === 'pm' ? t.pm_calibration_sessions : t.calibration_sessions;
        const set = new Set(ids);
        return adj.filter((a) => (a.pinned ?? null) === null && (a.adjusted_band ?? '') !== '' && a.adjusted_band !== (a.original_band ?? '') && set.has(a.subject_id as number)
          && ses.some((s) => s.id === a.session_id && s.cycle_id === key && s.tier === 'bgceo')).map((a) => a.subject_id as number);
      },
      async usersByIds(ids) { const set = new Set(ids); return t.users.filter((u) => set.has(u.id as number)).map(norm1); },
      async releaseEmailed(pid, step) { return t.release_emails.filter((r) => r.cycle_id === pid && r.step === step).map((r) => ({ recipient_id: r.recipient_id as number, subject_id: r.subject_id as number, kind: r.kind as string })); },
      async insertReleaseEmail(pid, step, rec, sub, kind, oid) {
        if (t.release_emails.some((r) => r.cycle_id === pid && r.step === step && r.recipient_id === rec && r.subject_id === sub && r.kind === kind)) return;
        t.release_emails.push({ cycle_id: pid, step, recipient_id: rec, subject_id: sub, kind, outbox_id: oid, queued_at: nowUtc });
      },
      async commit() { await env.store.commit(); },
    };
    let nextId = 900;
    const ports: EmailPorts = {
      mailerConfigured: () => (st.mailer as boolean | undefined) ?? true,
      now: () => new Date(`${nowUtc.replace(' ', 'T')}Z`),
      newBatchToken: () => 'abababababab',
      waveRules: () => ({ on: (st.waves_on as boolean | undefined) ?? true, size: (st.wave_size as number | undefined) ?? 200, gap: 30 }),
      tplWords(kind) { env.push('tplWords', kind); return { kind }; },
      async midYear(pid) { if (!pid) return false; const r = t.cycles.find((x) => x.id === pid); return !!r && r.half !== null && r.half !== undefined && Number(r.half) === 1; },
      async uroleAllowsResults(p) { return !((st.no_results as number[] | undefined) ?? []).includes(p.id); },
      displayCompany: (bg, co) => (co ? ((st.co_names as Record<string, string> | undefined)?.[`${bg}|${co}`] ?? co) : (co as string)),
      leadMail(lead, n, mv, units, period, mid, both, tpl) { env.push('leadMail', lead.id, n, mv, units, period.id, mid, both, tpl); return { subject: `S-lead-${lead.id}`, body: 'B' }; },
      personMail(p, kinds, period, tpl) { env.push('personMail', p.id, [...kinds].sort(), period.id, tpl); return { subject: `S-person-${p.id}`, body: 'B' }; },
      async outboxAdd(kind, to, subject, _body, userId, cycleId, detail, actorId, sendAfter, batch) { nextId += 1; env.push('outboxAdd', kind, to, subject, userId, cycleId, detail, actorId, sendAfter, batch); return nextId; },
      outboxKick() { env.push('outboxKick'); },
    };
    const orig = env.rp.emailQueue;
    env.rp.emailQueue = (period, cyc, done, to) => (st.real_email ? emailSvc.releaseEmailQueue(idStore, ports, env.call().me as number, period, cyc, done, to) : orig(period, cyc, done, to));
    const plain = (m: Map<number, Map<number, string[]>>): Row => obj(new Map([...m].map(([k, v]) => [k, obj(v)])));
    return {
      async release_email_queue(a, cl) {
        void cl; return emailSvc.releaseEmailQueue(idStore, ports, env.call().me as number, a[1] as never, a[2] as never, new Map(Object.entries(a[3] as Record<string, number[]>)), a[4] as never);
      },
      async _bg_moved_ids(a) { const r = await emailSvc.bgMovedIds(idStore, a[0] as number, a[1] as number, a[2] as number[]); return obj(r); },
      async release_email_who(a) { const r = await emailSvc.releaseEmailWho(idStore, (a[0] as { u: Row }[]).map((x) => ({ u: norm1(x.u) }))); return [plain(r.reach), obj(r.who)]; },
    };
  },
};
export const run = (c: Case): Promise<unknown> => run5a(c, EXT);
void asc;

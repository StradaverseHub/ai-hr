import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import { DATED_EMAILS, sendTimeOf } from '../packs/performance/onehr/email-days';
import { datedEmailOf, emailSkips, restoreEmail, skipEmail, skipReason } from '../packs/performance/onehr/email-skip';
import { gradehReminderDays } from '../packs/performance/onehr/gradeh-reminder-email';
import { GH_PROG_KIND } from '../packs/performance/onehr/midyear-outbox-model';
import { adminCtx, closeAll, createAppUser, owner, seedBase, type Base } from './harness';

// The dated emails' calendar skip: who may skip, what a skip holds back, and that no send time is gone past.
const BEFORE = new Date('2027-03-10T06:00:00+08:00');
const AFTER = new Date('2027-03-10T23:59:00+08:00');
const DAY = '2027-03-10';
const SUPER_ONLY = 'yearend: the email skips can be read by the tenant-wide super admin only';
let base: Base; let superAdmin: SessionContext; let otherSuper: SessionContext; let hrAdmin: SessionContext; let employee: SessionContext;

const superOf = async (b: Base): Promise<SessionContext> =>
  ({ ...adminCtx(b), userId: await createAppUser(b.tenantId, null, 'super_admin'), roles: ['super_admin'] });

beforeAll(async () => {
  base = await seedBase();
  superAdmin = await superOf(base);
  otherSuper = await superOf(await seedBase());
  hrAdmin = adminCtx(base);
  employee = { ...hrAdmin, userId: await createAppUser(base.tenantId, null, 'employee'), roles: ['employee'] };
});
beforeEach(async () => { await owner.db.execute(sql`DELETE FROM public.onehr_email_skip`); });
afterAll(closeAll);

const read = (email: (typeof DATED_EMAILS)[number], day = DAY, as = superAdmin) =>
  withTenant(as, (tx) => skipReason(tx, as.tenantId, email, day));
const rows = (as = superAdmin) => withTenant(as, (tx) => emailSkips(tx, as.tenantId, DAY, DAY));
const events = async (type: string): Promise<number> => Number([...await owner.db.execute<{ n: string }>(
  sql`SELECT count(*) AS n FROM public.domain_event WHERE tenant_id = ${base.tenantId} AND event_type = ${type}`)][0].n);

describe('a skipped dated email', () => {
  it('holds both Grade H progress emails with the staff reminder, on that day only', async () => {
    await skipEmail(superAdmin, { email: 'gradeh', day: DAY, reason: 'Town hall' }, BEFORE);
    for (const email of ['gradeh', 'gh_lp_hod', 'gh_lp_buceo'] as const) expect(await read(email)).toBe('Town hall');
    for (const email of ['reminder', 'lp', 'bga'] as const) expect(await read(email)).toBeNull();
    expect(await read('gh_lp_hod', '2027-03-09')).toBeNull();
    expect(await read('gh_lp_hod', '2027-03-11')).toBeNull();
  });

  it('holds only itself for a progress email', async () => {
    await skipEmail(superAdmin, { email: 'gh_lp_hod', day: DAY, reason: 'Own' }, BEFORE);
    expect(await read('gh_lp_hod')).toBe('Own');
    expect(await read('gh_lp_buceo')).toBeNull();
    expect(await read('gradeh')).toBeNull();
  });

  it('is audited, and can be put back until the send time', async () => {
    const skipped = await events('onehr.email-skipped');
    const restored = await events('onehr.email-restored');
    await skipEmail(superAdmin, { email: 'gradeh', day: DAY, reason: 'Town hall' }, BEFORE);
    const [{ id }] = await rows();
    await expect(restoreEmail(superAdmin, id, AFTER)).rejects.toThrow('gone past its send time');
    await restoreEmail(superAdmin, id, BEFORE);
    expect(await read('gh_lp_buceo')).toBeNull();
    await expect(restoreEmail(superAdmin, id, BEFORE)).rejects.toThrow('already put back');
    expect(await events('onehr.email-skipped')).toBe(skipped + 1);
    expect(await events('onehr.email-restored')).toBe(restored + 1);
  });

  it('refuses a day that has gone and today after the send time', async () => {
    await expect(skipEmail(superAdmin, { email: 'gradeh', day: '2027-03-09', reason: 'x' }, BEFORE)).rejects.toThrow('That day has gone');
    await expect(skipEmail(superAdmin, { email: 'gradeh', day: DAY, reason: 'x' }, AFTER)).rejects.toThrow('gone past its send time');
    await skipEmail(superAdmin, { email: 'gradeh', day: '2027-03-11', reason: 'x' }, AFTER);
  });

  it('takes one of two skips made at once', async () => {
    const both = await Promise.allSettled([1, 2].map(() => skipEmail(superAdmin, { email: 'gradeh', day: DAY, reason: 'Twice' }, BEFORE)));
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await rows()).toHaveLength(1);
  });

  it('is refused to an admin below super admin, to staff and to another tenant', async () => {
    await skipEmail(superAdmin, { email: 'gradeh', day: DAY, reason: 'Town hall' }, BEFORE);
    const [{ id }] = await rows();
    for (const who of [hrAdmin, employee]) {
      await expect(skipEmail(who, { email: 'reminder', day: DAY, reason: 'x' }, BEFORE)).rejects.toThrow(SUPER_ONLY);
      await expect(restoreEmail(who, id, BEFORE)).rejects.toThrow(SUPER_ONLY);
    }
    await expect(restoreEmail(otherSuper, id, BEFORE)).rejects.toThrow("isn't there any more");
    expect(await rows(otherSuper)).toHaveLength(0);
    expect(await read('gradeh')).toBe('Town hall');
  });
});

describe('the Grade H emails as dated emails', () => {
  it('knows which queued kind each one is, so a skip is checked again before sending', () => {
    expect(datedEmailOf('gradeh_reminder')).toBe('gradeh');
    expect(datedEmailOf(GH_PROG_KIND.hod)).toBe('gh_lp_hod');
    expect(datedEmailOf(GH_PROG_KIND.buceo)).toBe('gh_lp_buceo');
    const schedule = { reminder: { time: '08:00' }, lp: { time: '09:00' }, bga: { time: '10:00' } } as unknown as Parameters<typeof sendTimeOf>[0];
    for (const email of ['gradeh', 'gh_lp_hod', 'gh_lp_buceo', 'reminder'] as const) expect(sendTimeOf(schedule, email)).toBe(sendTimeOf(schedule, 'reminder'));
  });

  it("puts the staff reminder on each part's opening day and the days before each close, a waiting person's too", () => {
    const policy = { windows: { gradeh_kpi: { opensAt: '2027-03-01T00:00:00+08:00', closesAt: '2027-03-20T23:59:00+08:00' } } };
    const people = [{ closesAt: new Date('2027-04-10T23:59:00+08:00') }];
    const days = gradehReminderDays(policy as never, people as never, [3, 0]);
    expect([...days].sort()).toEqual(['2027-03-01', '2027-03-17', '2027-03-20', '2027-04-07', '2027-04-10']);
  });
});

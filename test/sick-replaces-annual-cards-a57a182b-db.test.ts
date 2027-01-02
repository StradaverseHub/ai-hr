/** Board a57a182b — Sick Leave that also replaces approved Annual Leave, decided on a card of the AI Centre. A card names one leave,
 * so it does not take this approval: the person reads "open Approvals, because it also replaces approved Annual Leave", nothing is
 * saved, and they can still reject the same application where they are. Both cards, each through its real entry point and the real
 * owners: the decision card in the chat (confirmChangeCardAction, packs/leave/changes.ts) and the review on the page Approvals of
 * the Assistant (the module-actions route, core/assistant-actions/reviewed-leave-decision-source.ts).
 * Only the request's cookies, locale and cache are replaced. Real database and row security, fictional people. */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
const browser = vi.hoisted(() => ({ selected: undefined as string | undefined }));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: (key: string) => (key === 'dev_user' && browser.selected ? { value: browser.selected } : undefined) }), headers: async () => new Headers() }));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'en' }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('../lib/workos', () => ({ currentWorkosSession: async () => null }));
vi.mock('../lib/real-auth', () => ({ appOrigin: () => 'https://fixture.test' }));
import { confirmChangeCardAction } from '../app/assistant/change-card-actions';
import { handleConfiguredModuleActionBrowserCommand } from '../core/assistant-actions/module-action-server';
import { grantAssistant } from '../core/assistant-grant';
import { prepareChatChange } from '../core/change-cards/prepare';
import { sealChangeCard } from '../core/change-cards/token';
import * as schema from '../db/schema';
import { REVIEWED_LEAVE_DECISION_ACTION as action } from '../lib/assistant-actions/reviewed-leave-decision-contract';
import { getBrowserCommandSession } from '../lib/session';
import { D, sickReplacesAnnualFixture, type Person, type SickReplacesAnnualFixture } from './helpers/sick-replaces-annual-fixture';
import { closeAll, migrateTestDb, owner, resetDb, setModule } from './harness';

let f: SickReplacesAnnualFixture;
beforeAll(migrateTestDb);
beforeEach(async () => {
  vi.stubEnv('NODE_ENV', 'development'); vi.stubEnv('REAL_AUTH', 'false');
  vi.stubEnv('AI_CONFIG_SECRET', 'fictional-decision-card-storage-key-123456789'); vi.stubEnv('TERAS_PROPOSAL_SECRET', 'fictional-decision-card-signing-secret-0123456789abcdef');
  await resetDb(); f = await sickReplacesAnnualFixture();
  await setModule(f.b.tenantId, 'assistant', 'active');
  for (const who of [f.manager, f.colleague]) await grantAssistant({ ...f.hr, grants: [{ role: 'hr_admin', companyId: null }] }, { appUserId: who.userId });
  signedIn(f.manager);
});
afterEach(() => { vi.unstubAllEnvs(); });
afterAll(closeAll);

const signedIn = (who: Person) => { browser.selected = who.userId; vi.stubEnv('DEV_USER_ID', who.userId); };
const REASON = 'Fictional reason of the approver';
/** Everything a decision could have written for the employee. */
const written = async () => ({
  ...await f.rowsOf(),
  steps: await owner.db.select().from(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.tenantId, f.b.tenantId)).orderBy(schema.leaveApprovalStep.id),
  events: (await owner.db.select({ id: schema.domainEvent.id }).from(schema.domainEvent).where(eq(schema.domainEvent.subjectEmploymentId, f.employee.employmentId))).length,
});

describe('the decision card in the chat', () => {
  const prepare = async (leaveRequestId: string) => prepareChatChange(await getBrowserCommandSession(),
    { action: 'approvals.leave.decide', contract: 'leave.decide_request', input: { leaveRequestId }, pageHref: '/approvals' }, { runId: randomUUID(), step: 0, outsideText: false });
  const drawn = async (leaveRequestId: string) => {
    const prepared = await prepare(leaveRequestId);
    if (prepared.kind !== 'card') throw new Error(`Expected a card: ${JSON.stringify(prepared)}`);
    return { token: sealChangeCard(prepared.card), id: prepared.card.reviewId };
  };
  const recorded = async (id: string) => (await owner.client<{ state: string; reason: string | null }[]>`select state::text,closed_reason::text as reason from app.ai_change_review where id=${id}::uuid`)[0];

  it('sends the approval to Approvals, saves nothing, and rejects the same application from the same card', async () => {
    const annual = await f.annual(0, 3), illness = await f.apply(1, 2), card = await drawn(illness), before = await written();
    expect(await confirmChangeCardAction({ token: card.token, human: { decision: 'approved' } })).toEqual({ kind: 'refused', reason: 'openApprovals', href: '/approvals' });
    expect(await written()).toEqual(before);
    expect(await recorded(card.id)).toEqual({ state: 'prepared', reason: null });
    // Asked again, it says the same again.
    expect(await confirmChangeCardAction({ token: card.token, human: { decision: 'approved' } })).toMatchObject({ kind: 'refused', reason: 'openApprovals' });
    expect(await confirmChangeCardAction({ token: card.token, human: { decision: 'rejected', rejectReason: REASON } })).toEqual({ kind: 'done', done: 'decisionRejected' });
    expect((await f.request(illness)).status).toBe('rejected');
    expect((await f.events(illness)).find((event) => event.type === 'leave-request.rejected')!.payload).toMatchObject({ rejectReason: REASON });
    expect(await f.parts(annual)).toEqual([[D(0), D(3), 4, 'approved']]);
    expect(await f.balance()).toEqual({ annual: 6, medical: 14 });
    expect((await recorded(card.id)).state).toBe('committed');
  });
  it('says so as well when the Annual Leave was approved after the card was drawn, and Approvals then takes the approval', async () => {
    const annual = await f.apply(0, 3, { type: f.b.annualLeaveTypeId }), illness = await f.apply(1, 2), card = await drawn(illness);
    await f.approve(annual);
    const before = await written();
    expect(await confirmChangeCardAction({ token: card.token, human: { decision: 'approved' } })).toMatchObject({ kind: 'refused', reason: 'openApprovals', href: '/approvals' });
    expect(await written()).toEqual(before);
    expect(await f.approve(illness)).toMatchObject({ status: 'approved' });
    expect(await f.balance()).toEqual({ annual: 8, medical: 12 });
  });
  it('takes the approval of Sick Leave that meets no Annual Leave, as before', async () => {
    await f.annual(0, 0);
    const illness = await f.apply(1, 2), card = await drawn(illness);
    expect(await confirmChangeCardAction({ token: card.token, human: { decision: 'approved' } })).toEqual({ kind: 'done', done: 'decisionRecorded' });
    expect((await f.request(illness)).status).toBe('approved');
    expect(await f.balance()).toEqual({ annual: 9, medical: 12 });
  });
  it('draws no card for somebody who does not decide the application, and tells them nothing about the Annual Leave', async () => {
    await f.annual(0, 3);
    const illness = await f.apply(1, 2);
    signedIn(f.colleague);
    const answer = await prepare(illness);
    expect(answer).toMatchObject({ kind: 'refused', card: null });
    expect(JSON.stringify(answer)).not.toMatch(/annual/i);
  });
});

describe('the review on the page of the Assistant', () => {
  const post = async (packet: unknown) => {
    const answer = await handleConfiguredModuleActionBrowserCommand(new Request('https://fixture.test/api/assistant/module-actions', {
      method: 'POST', headers: { origin: 'https://fixture.test', 'content-type': 'application/json' }, body: JSON.stringify(packet) }));
    return { status: answer.status, body: await answer.json() as Record<string, any> };
  };
  const prepare = async (leaveRequestId: string, decision: 'approved' | 'rejected') => {
    const [step] = await owner.db.select({ id: schema.leaveApprovalStep.id }).from(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId, leaveRequestId));
    return post({ action, operation: 'prepare', input: { action, contractVersion: 1, leaveRequestId, currentStepId: step?.id ?? null, decision, rejectReason: decision === 'rejected' ? REASON : null, confirmAssignedDecision: true } });
  };
  const confirmation = (review: { actionId: string; reviewedDigest: string }) => ({ action, contractVersion: 1, actionId: review.actionId, reviewedDigest: review.reviewedDigest });
  const OPEN_APPROVALS = { status: 409, body: { error: 'open_approvals' } };

  it('sends the approval to Approvals, saves nothing, and rejects the same application there', async () => {
    const annual = await f.annual(0, 3), illness = await f.apply(1, 2), before = await written();
    expect(await prepare(illness, 'approved')).toEqual(OPEN_APPROVALS);
    expect(await written()).toEqual(before);
    expect(await post({ action, operation: 'list' })).toEqual({ status: 200, body: { kind: 'leave_decision_review_index', reviews: [] } });
    const prepared = await prepare(illness, 'rejected');
    expect(prepared.status).toBe(200);
    const done = await post({ action, operation: 'confirm', confirmation: confirmation(prepared.body.review) });
    expect(done).toMatchObject({ status: 200, body: { kind: 'completed', receipt: { receipt: { leaveRequestId: illness, decision: 'rejected', currentStatus: 'rejected' } } } });
    expect((await f.request(illness)).status).toBe('rejected');
    expect(await f.parts(annual)).toEqual([[D(0), D(3), 4, 'approved']]);
    expect(await f.balance()).toEqual({ annual: 6, medical: 14 });
  });
  it('says so as well for an approval that was prepared before the Annual Leave was approved; that review can be put away', async () => {
    const annual = await f.apply(0, 3, { type: f.b.annualLeaveTypeId }), illness = await f.apply(1, 2);
    const prepared = await prepare(illness, 'approved');
    expect(prepared.status).toBe(200);
    const { actionId } = prepared.body.review;
    await f.approve(annual);
    const before = await written();
    expect(await post({ action, operation: 'confirm', confirmation: confirmation(prepared.body.review) })).toEqual(OPEN_APPROVALS);
    expect(await post({ action, operation: 'reopen', actionId })).toEqual(OPEN_APPROVALS);
    expect(await written()).toEqual(before);
    expect(await post({ action, operation: 'discard', confirmation: { action, contractVersion: 1, actionId } })).toMatchObject({ status: 200, body: { kind: 'retired' } });
    expect(await f.approve(illness)).toMatchObject({ status: 'approved' });
    expect(await f.balance()).toEqual({ annual: 8, medical: 12 });
  });
  it('takes the approval of Sick Leave that meets no Annual Leave, as before', async () => {
    await f.annual(0, 0);
    const illness = await f.apply(1, 2), prepared = await prepare(illness, 'approved');
    expect(prepared.status).toBe(200);
    expect(await post({ action, operation: 'confirm', confirmation: confirmation(prepared.body.review) })).toMatchObject({ status: 200, body: { kind: 'completed' } });
    expect(await f.balance()).toEqual({ annual: 9, medical: 12 });
  });
  it('tells somebody who does not decide the application nothing about the Annual Leave', async () => {
    await f.annual(0, 3);
    const illness = await f.apply(1, 2);
    signedIn(f.colleague);
    expect(await prepare(illness, 'approved')).toEqual({ status: 503, body: { error: 'unavailable' } });
  });
});

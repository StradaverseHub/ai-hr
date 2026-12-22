/** The web Approvals page and Approval History for a leave approver, rendered for real on the database (named leave
 * approvers, 22 December 2026; docs/adr/2026-12-22-leave-approver-turn-access.md).
 *  - the decide controls follow whose turn it is, for every kind of step, and nobody else gets them;
 *  - an approver outside the reporting line gets one row with the approved fields, no profile or document link and no
 *    unpaid split, whole or date by date, for a request and for a cancellation;
 *  - a stand-in gets what waits for the person they stand in for in the same row (migration 10430): a cancellation, and a
 *    request at a head's level;
 *  - afterwards they land on Approval History, which shows their own decision with the leave dates and nothing more;
 *  - what the page costs an approver with one assigned request (budget). */
import { createElement } from 'react';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown, pathname: '/approvals' }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': state.pathname }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return {
    getLocale: async () => 'en', getTimeZone: async () => 'Asia/Kuala_Lumpur', getNow: async () => new Date(), getMessages: async () => ({}),
    getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace),
    getFormatter: async () => ({ dateTime: (value: unknown) => String(value), number: (value: unknown) => String(value), relativeTime: (value: unknown) => String(value),
      list: (value: unknown[]) => value.join(', '), dateTimeRange: (a: unknown, b: unknown) => `${String(a)}–${String(b)}` }),
  };
});
vi.mock('../lib/session', async (original) => ({ ...(await original<typeof import('../lib/session')>()),
  getSession: async () => state.session, getBrowserCommandSession: async () => state.session }));

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import ApprovalsPage from '../app/approvals/page';
import ApprovalHistoryPage from '../app/approvals/history/page';
import { decideLeave } from '../core/leave';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { addDays, MON, outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';
import { observeStatements } from './helpers/statement-observer';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';

let f: OutsideApproverFixture;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => { await resetDb(); f = await outsideApproverFixture(); });

type Node = { type?: string; props?: Record<string, unknown>; rendered?: unknown };
type Params = Record<string, string>;
const page = async (ctx: SessionContext, params: Params = {}, component: unknown = ApprovalsPage) => {
  state.session = ctx;
  return serverTreeSnapshot(createElement(component as never, { searchParams: Promise.resolve(params) }))
    .then((tree) => ({ tree, redirect: null as string | null }), (error: { digest?: string }) => {
      if (typeof error.digest === 'string' && error.digest.startsWith('NEXT_')) return { tree: null, redirect: error.digest };
      throw error;
    });
};
const history = (ctx: SessionContext, params: Params = {}) => page(ctx, params, ApprovalHistoryPage);
/** Every element of this type in the tree. */
const all = (node: unknown, type: string, out: Node[] = []): Node[] => {
  if (Array.isArray(node)) for (const child of node) all(child, type, out);
  else if (node && typeof node === 'object') {
    if ((node as Node).type === type) out.push(node as Node);
    for (const value of Object.values(node)) all(value, type, out);
  }
  return out;
};
const text = (node: unknown): string => typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join(' ')
  : node && typeof node === 'object' ? ('rendered' in node ? text((node as Node).rendered) : text((node as Node).props?.children)) : '';
/** The table row of one request (its DOM id carries the request id). */
const rowOf = (tree: unknown, id: string) => all(tree, 'tr').find((row) => String(row.props?.id ?? '').includes(id));
const idsWithControls = (tree: unknown) => all(tree, 'LeaveDecideControls').map((control) => control.props!.id);
const links = (node: unknown) => [...all(node, 'a'), ...all(node, 'Link'), ...all(node, 'LinkComponent')].map((link) => String(link.props?.href)).filter((href) => href !== 'undefined');

describe('the decide controls', () => {
  it('a manager gets them on the level that is theirs, and reads the level\'s name on the others', async () => {
    const siti = await f.hire('Siti Senior');
    await f.levels([f.named(f.manager), 'hr_admin']);
    const mine = await f.apply(f.nurul, 0);
    await f.levels([f.named(siti), 'hr_admin']);
    const siti1 = await f.apply(f.nurul, 1);
    await f.levels(['hr_admin', 'direct_manager']);
    const hrFirst = await f.apply(f.nurul, 2);
    const { tree } = await page(f.manager.ctx);
    expect(idsWithControls(tree)).toEqual([mine]);
    expect(text(rowOf(tree, siti1))).toContain('approvals.stageSelectedEmployee');
    expect(text(rowOf(tree, hrFirst))).toContain('approvals.stageHr');
    // Nothing on the page is a promise the service breaks.
    await expect(decideLeave(f.manager.ctx, { leaveRequestId: siti1, decision: 'approved' })).rejects.toThrow(/named approver/i);
    expect(await decideLeave(f.manager.ctx, { leaveRequestId: mine, decision: 'approved' })).toMatchObject({ advancedTo: 'hr_admin' });
    // An administrator may clear any level.
    expect(idsWithControls((await page(f.hr)).tree).sort()).toEqual([mine, siti1, hrFirst].sort());
  });
});

describe('an approver outside the reporting line', () => {
  it('gets one row with the approved fields, and the buttons', async () => {
    await f.levels(['hr_admin', f.named(f.daniel)]);
    const id = await f.apply(f.nurul);
    await owner.db.insert(schema.leaveRequestAttachment).values({ tenantId: f.b.tenantId, leaveRequestId: id, employmentId: f.nurul.employmentId,
      content: Buffer.from('fictional'), fileName: 'invitation.pdf', mimeType: 'application/pdf', sizeBytes: 9 });
    // Not their turn: the inbox does not open, and history, with nothing in it, sends them Home.
    expect((await page(f.daniel.ctx)).redirect).toContain('/approvals/history');
    expect((await history(f.daniel.ctx)).redirect).toMatch(/;\/;/);
    expect((await page(f.daniel.ctx, { task: 'leave', requestId: id })).redirect, 'a link to it does not exist').toContain('404');
    await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' });

    const visits: Params[] = [{}, { task: 'leave', requestId: id }];
    for (const params of visits) {
      const { tree } = await page(f.daniel.ctx, params), row = rowOf(tree, id);
      expect(row, 'the request is listed').toBeDefined();
      const shown = text(row);
      for (const fact of ['Nurul Aina', 'Contoh Retail Sdn Bhd', 'Annual', 'My cousin\'s wedding', 'approvals.documentAttached', 'approvals.documentAskHr', 'approvals.stageSelectedEmployee']) expect(shown).toContain(fact);
      expect(links(row).filter((href) => /personnel|attachment/.test(href))).toEqual([]);
      expect(JSON.stringify(row)).not.toMatch(/invitation\.pdf|\/me\/leave\/attachment/);
      expect(idsWithControls(tree)).toEqual([id]);
      expect(all(tree, 'tr').filter((r) => String(r.props?.id ?? '').length > 0)).toHaveLength(1);
    }
    // The same request for HR keeps its profile and document links.
    const hrRow = rowOf((await page(f.hr)).tree, id);
    expect(JSON.stringify(hrRow)).toContain(`/personnel/${f.nurul.employmentId}`);
    expect(JSON.stringify(hrRow)).toContain(`/me/leave/attachment/${id}`);
    expect(text(hrRow)).not.toContain('approvals.documentAskHr');
  });

  it('one who also stands in for the manager gets one row, with the approved fields', async () => {
    const sara = await f.hire('Sara Standin');
    await f.coverFor(f.manager, sara);
    await f.levels([f.named(sara), 'hr_admin']);
    const id = await f.apply(f.nurul), { tree } = await page(sara.ctx);
    expect(all(tree, 'tr').filter((row) => String(row.props?.id ?? '').includes(id))).toHaveLength(1);
    expect(text(rowOf(tree, id))).toContain('Contoh Retail Sdn Bhd');
    expect(links(rowOf(tree, id)).filter((href) => /personnel|attachment/.test(href))).toEqual([]);
    expect(idsWithControls(tree)).toEqual([id]);
  });

  it('a stand-in for the manager gets the cancellation that waits for them, on the page and from its notice', async () => {
    const sara = await f.hire('Sara Standin'), other = await f.hire('Other Employee');
    await f.coverFor(f.manager, sara);
    await f.levels(['direct_manager']);
    const id = await f.apply(f.nurul);
    await decideLeave(f.manager.ctx, { leaveRequestId: id, decision: 'approved' });
    const cancellation = await f.cancel(f.nurul, id, [addDays(MON, 2)]);
    const visits: Params[] = [{}, { task: 'leaveCancellation', requestId: cancellation }];
    for (const params of visits) {
      const { tree } = await page(sara.ctx, params), row = rowOf(tree, cancellation);
      expect(row, 'the cancellation is listed').toBeDefined();
      for (const fact of ['Nurul Aina', 'Annual', 'The wedding moved']) expect(text(row)).toContain(fact);
      expect(JSON.stringify(row)).toContain('approvals.approve');
      expect(links(row).filter((href) => /personnel/.test(href))).toEqual([]);
      expect(all(tree, 'tr').filter((r) => String(r.props?.id ?? '').length > 0)).toHaveLength(1);
    }
    expect((await page(other.ctx, visits[1])).redirect, 'the same link for a colleague').toContain('404');
  });

  it('the stand-in of a department head gets the request that waits for the head, and the buttons', async () => {
    const hana = await f.hire('Hana Head', 'manager'), sara = await f.hire('Sara Standin');
    await owner.db.update(schema.department).set({ headEmploymentId: hana.employmentId }).where(eq(schema.department.id, f.b.deptA));
    await f.coverFor(hana, sara);
    await f.levels(['direct_manager', 'department_head']);
    const id = await f.apply(f.nurul), visits: Params[] = [{}, { task: 'leave', requestId: id }];
    expect((await page(sara.ctx, visits[1])).redirect, 'not before the head\'s level').toContain('404');
    await decideLeave(f.manager.ctx, { leaveRequestId: id, decision: 'approved' });
    for (const params of visits) {
      const { tree } = await page(sara.ctx, params), row = rowOf(tree, id);
      expect(row, 'the request is listed').toBeDefined();
      for (const fact of ['Nurul Aina', 'Annual', 'My cousin\'s wedding']) expect(text(row)).toContain(fact);
      expect(links(row).filter((href) => /personnel|attachment/.test(href))).toEqual([]);
      expect(idsWithControls(tree)).toEqual([id]);
      expect(all(tree, 'tr').filter((r) => String(r.props?.id ?? '').length > 0)).toHaveLength(1);
    }
  });

  it('a manager of another team gets it beside their own team\'s requests', async () => {
    const lead = await f.hire('Lina Lead', 'manager', 'second'), report = await f.hire('Omar Report', 'employee', 'second');
    await f.line(report, lead);
    await f.levels([f.named(lead), 'hr_admin']);
    const outside = await f.apply(f.nurul, 0), own = await f.apply(report, 1);
    const { tree } = await page(lead.ctx);
    expect(idsWithControls(tree).sort()).toEqual([outside, own].sort());
    expect(text(rowOf(tree, outside))).toContain('Contoh Retail Sdn Bhd');
    expect(text(rowOf(tree, own))).not.toContain('Contoh Logistics Sdn Bhd');
    expect(JSON.stringify(rowOf(tree, own))).toContain(`/personnel/${report.employmentId}`);
  });

  it('a request decided date by date opens with its dates, and a cancellation with the dates given back', async () => {
    await f.dateByDate(true);
    const aina = await f.hire('Aina Without Manager');
    await f.line(aina, f.daniel);
    await f.levels(['direct_manager']);
    const id = await f.apply(aina);
    const { tree } = await page(f.daniel.ctx);
    const [breakdown] = all(rowOf(tree, id), 'LeaveDateBreakdown');
    expect((breakdown!.props!.dates as { leaveDate: string }[]).map((d) => d.leaveDate)).toEqual([MON, addDays(MON, 1), addDays(MON, 2)]);

    await f.dateByDate(false);
    await f.levels([f.named(f.daniel)]);
    const approved = await f.apply(f.nurul, 1);
    await decideLeave(f.daniel.ctx, { leaveRequestId: approved, decision: 'approved' });
    const cancellation = await f.cancel(f.nurul, approved, [addDays(MON, 9)]);
    const row = rowOf((await page(f.daniel.ctx)).tree, cancellation);
    for (const fact of ['Nurul Aina', 'Contoh Retail Sdn Bhd', 'The wedding moved']) expect(text(row)).toContain(fact);
    expect(JSON.stringify(row)).toContain('approvals.approve');
    expect(links(row).filter((href) => /personnel/.test(href))).toEqual([]);
  });

  it('keeps their own decision in Approval History, and only that', async () => {
    await f.levels([f.named(f.daniel)]);
    const id = await f.apply(f.nurul);
    await decideLeave(f.manager.ctx, { leaveRequestId: await f.apply(await localReport(), 1), decision: 'approved' });
    await decideLeave(f.daniel.ctx, { leaveRequestId: id, decision: 'approved' });
    expect((await page(f.daniel.ctx)).redirect).toContain('/approvals/history');
    const { tree } = await history(f.daniel.ctx), shown = text(tree);
    const range = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).formatRange(new Date(`${MON}T00:00:00Z`), new Date(`${addDays(MON, 2)}T00:00:00Z`));
    expect(shown).toContain('Nurul Aina');
    expect(shown.replace(/\s+/g, ' ')).toContain(range.replace(/\s+/g, ' '));
    expect(shown).toContain('approvalHistory.actionLabel.approved');
    expect(shown).toContain('approvalHistory.ownDescription');
    expect(shown).not.toMatch(/Annual|wedding|Ruby Report/);
    expect(all(tree, 'select').map((select) => select.props!.name).sort(), 'no other people and no other areas to choose from').toEqual(['action']);
    // Asking for somebody else's decisions still returns their own.
    expect(text((await history(f.daniel.ctx, { decider: f.manager.employmentId })).tree)).toContain('Nurul Aina');
    expect(text((await history(f.daniel.ctx, { action: 'rejected' })).tree)).toContain('approvalHistory.empty');
    // A manager keeps the whole screen.
    expect(all((await history(f.manager.ctx)).tree, 'select').map((select) => select.props!.name).sort()).toEqual(['action', 'decider', 'module', 'period']);
  });
  /** Somebody in the manager's own line, whose request the manager decides without any template. */
  async function localReport(): Promise<Person> {
    const ruby = await f.hire('Ruby Report');
    await f.line(ruby, f.manager);
    await f.levels(['direct_manager']);
    return ruby;
  }

  it('costs a bounded page: one assigned request, or twenty', async () => {
    await f.levels([f.named(f.daniel), 'hr_admin']);
    await f.apply(f.nurul, 0);
    const cost = async () => {
      const seen = await observeStatements(() => page(f.daniel.ctx));
      return { transactions: seen.transactions, statements: seen.statements.length };
    };
    await cost();
    const one = await cost();
    for (let n = 0; n < 6; n += 1) { const who = await f.hire(`Applicant ${n}`); for (const week of [0, 1, 2]) await f.apply(who, week); }
    const many = await cost();
    console.log('OUTSIDE_APPROVER_PAGE ' + JSON.stringify({ one, many }));
    expect(many, 'the same reads whatever the number of requests').toEqual(one);
  }, 60_000);
});

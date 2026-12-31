/**
 * Board bf9cab9e, revision 3 — THE TWO APPROVER SOURCES, against a real database.
 *
 *  1. EVERY STORED SHAPE is opened by the form's own working copy and saved by the service: the row holds the same bytes.
 *  2. AN OLDER SOURCE may be kept, moved, replaced and removed in the workflow that holds it. Added again, put beside the stored one, on a
 *     new workflow or on a copy it is refused, by each service and by both actions, in the reader's language, and nothing is stored.
 *  3. WHO: an employee and a superior change nothing with a forged post (the action of before: test/r304-approval-template-save-action), an
 *     administrator of some companies only their own workflows.
 *  4. "HR CAN APPROVE INSTEAD OF THIS SUPERIOR": either of them decides, first to fifth level, in another company and date by date;
 *     without a superior the request goes to HR.
 *  5. WITHOUT THE TICK a level without a superior is skipped. A request without any level left waits; it is never approved by itself.
 *
 * All names are invented.
 */
import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown, locale: 'en' }));
vi.mock('../lib/session', async (importOriginal) => ({ ...await importOriginal<typeof import('../lib/session')>(), getSession: async () => state.session }));
vi.mock('next/navigation', async (importOriginal) => ({ ...await importOriginal<typeof import('next/navigation')>(), redirect: (url: string) => { throw new Error(`NEXT_REDIRECT ${url}`); } }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const { messagesForLocale } = await import('../i18n/catalogs');
  return { getLocale: async () => state.locale,
    getTranslations: async (namespace: string) => createTranslator({ locale: state.locale, messages: await messagesForLocale(state.locale as never), namespace: namespace as never, onError: (error) => { throw error; } }) };
});

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { saveApprovalTemplateAction } from '../app/admin/leave-approval/actions';
import { saveLeaveWorkflowAction } from '../app/admin/leave-config/approval-chains/actions';
import { draftsFromLevels, levelsFromDrafts } from '../app/admin/leave-config/approval-chains/level-draft';
import { listPendingTasks } from '../core/approvals-inbox';
import { decideLeave, decideLeaveDates, previewApprovalTemplate } from '../core/leave';
import { createApprovalTemplate, duplicateApprovalTemplate, OlderApprovalSourceError, updateApprovalTemplate } from '../core/leave-approval-template';
import { archiveLeaveWorkflow, readLeaveWorkflowDetail, restoreLeaveWorkflow, saveLeaveWorkflow } from '../core/leave-workflow-list';
import { messagesForLocale } from '../i18n/catalogs';
import { locales } from '../i18n/config';
import { OLDER_SOURCE_KINDS, SUPERIOR_LEVEL_KINDS, sanitizeApprovalLevels } from '../lib/leave-approval-kinds';
import { listOutsideLeaveWaiting } from '../packs/leave/service';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { storedLevelShapes } from './helpers/leave-approval-levels-reference';
import { leaveWorkflowListFixture, refusalOf, type LeaveWorkflowListFixture } from './helpers/leave-workflow-list-fixture';
import { createStoredTemplate, storeLevels } from './helpers/older-approval-sources';
import { addDays, MON, type Person } from './helpers/outside-approver-fixture';

const NO_MODULES = { attendance: false, claims: false, performance: false, rewards: false, probation: false } as const;
/** A colleague who can see the employee is told who decides; anybody else is told there is no such request. */
const REFUSED = /can decide this leave request|not found/;
/** What "HR can approve instead of this superior" stores. */
const orHr = (kind: string) => ({ kind, employmentId: null, alternates: ['hr_admin'] });

let f: LeaveWorkflowListFixture;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => { state.locale = 'en'; await resetDb(); f = await leaveWorkflowListFixture(); state.session = f.hr; }, 60_000);

/** Every workflow and every event, for "nothing was stored". */
const everything = async () => (await owner.db.execute<{ value: unknown }>(sql`select jsonb_build_object(
  'workflows',(select jsonb_agg(to_jsonb(t) order by t.id) from leave_approval_template t),
  'companies',(select jsonb_agg(to_jsonb(c) order by c.template_id, c.company_id) from leave_approval_template_company c),
  'events',(select count(*) from domain_event)) as value`))[0]!.value;
const bytesOf = async (id: string) => (await owner.db.execute<{ levels: string }>(sql`select levels::text as levels from leave_approval_template where id=${id}::uuid`))[0]!.levels;
const levelsOf = async (id: string) => (await f.row(id))!.levels;
/** The older sources a save was refused for, or 'accepted'. */
const olderRefused = (act: () => Promise<unknown>) => act().then(() => 'accepted' as const, (e: unknown) => { if (e instanceof OlderApprovalSourceError) return e.sources; throw e; });
const approve = (who: Person | SessionContext, leaveRequestId: string) => decideLeave('ctx' in who ? who.ctx : who, { leaveRequestId, decision: 'approved' });
const inbox = async (who: Person) => (await listPendingTasks(who.ctx, undefined, NO_MODULES)).filter((task) => task.kind === 'leave').map((task) => task.id);

describe('what is stored stays as it is', () => {
  it('every stored shape, opened by the form and saved, leaves the same bytes in the row', async () => {
    const id = await f.add('Stored workflow');
    const shapes = [...storedLevelShapes(f.manager.employmentId, f.daniel.employmentId).filter((one) => one.canonical && (one.stored as unknown[]).length > 0),
      ...SUPERIOR_LEVEL_KINDS.map((kind) => ({ name: `${kind} or HR`, stored: [orHr(kind)] })),
      { name: 'superior, then HR, then payroll, everyone at once', stored: [{ kind: 'direct_manager', employmentId: null, source: 1, mode: 'all_required', askTogether: true, sequentialSources: true,
        alternates: [{ kind: 'hr_admin', source: 2 }, { kind: 'payroll', source: 3 }] }] }];
    expect(shapes.length).toBeGreaterThan(20);
    for (const { name, stored } of shapes) {
      await storeLevels(id, stored as unknown[]);
      const before = await bytesOf(id);
      expect(JSON.parse(before), name).toEqual(stored);
      const detail = await readLeaveWorkflowDetail(f.hr, id);
      if (!detail.inUse || !detail.workflow) throw new Error('the workflow was not read');
      await saveLeaveWorkflow(f.hr, id, f.input('Stored workflow', { levels: levelsFromDrafts(draftsFromLevels(detail.workflow.levels)) }));
      expect(await bytesOf(id), name).toBe(before);
    }
  });

  it('a waiting request keeps its approvers when the older source of its workflow is replaced', async () => {
    const id = await f.add('Standard Leave Approval');
    const waiting = await f.apply(f.nurul), before = await f.stored(waiting);
    expect(await f.stepsOf(waiting)).toEqual(['direct_manager', 'hr_admin']);
    await saveLeaveWorkflow(f.hr, id, f.input('Standard Leave Approval', { levels: [orHr('direct_manager')] }));
    expect(await f.stored(waiting)).toEqual(before);
    expect(await f.stepsOf(await f.apply(f.nurul, 1)), 'the next request follows the new levels').toEqual(['direct_manager']);
  });
});

describe('an older source', () => {
  it.each(OLDER_SOURCE_KINDS)('%s in the ordered list: kept, moved, replaced and removed; refused when it is added', async (kind) => {
    const other = kind === 'payroll' ? 'hr_manager' : 'payroll', daniel = f.named(f.daniel);
    const id = await f.add('Stored workflow', { levels: ['direct_manager', kind] });
    const save = (levels: unknown[], at: string | null = id) => saveLeaveWorkflow(f.hr, at, f.input(at ? 'Stored workflow' : 'New workflow', { levels }));

    await save([kind, 'direct_manager']);
    await save([{ kind: 'direct_manager', employmentId: null, alternates: [daniel, kind] }]);
    expect(await levelsOf(id), 'moved into the other level').toEqual([{ kind: 'direct_manager', employmentId: null, alternates: [daniel, kind] }]);
    await save(['direct_manager', kind]);
    await archiveLeaveWorkflow(f.hr, id);
    await restoreLeaveWorkflow(f.hr, id);

    const before = await everything();
    expect(await olderRefused(() => save(['direct_manager', kind, kind])), 'a second one').toEqual([{ level: 3, kind }]);
    expect(await olderRefused(() => save(['direct_manager', other])), 'another kind in its place').toEqual([{ level: 2, kind: other }]);
    expect(await olderRefused(() => save(['direct_manager', kind], null)), 'a new workflow, and Copy, which opens as one').toEqual([{ level: 2, kind }]);
    expect(await olderRefused(() => save([{ kind, employmentId: null, alternates: ['direct_manager'] }], null))).toEqual([{ level: 1, kind }]);
    expect(await everything()).toEqual(before);

    await save(['direct_manager', daniel]);
    expect(await olderRefused(() => save(['direct_manager', kind])), 'once replaced it is gone').toEqual([{ level: 2, kind }]);
    await storeLevels(id, ['direct_manager', kind]);
    await save(['direct_manager']);
    expect(await olderRefused(() => save(['direct_manager', kind])), 'once removed it is gone').toEqual([{ level: 2, kind }]);
    expect(await levelsOf(id)).toEqual(['direct_manager']);
  });

  it('the writers of an account without the ordered list hold to the same, and a duplicate is a new workflow', async () => {
    const input = (levels: unknown[], name = 'Stored template') => ({ name, description: null, levels });
    const { id } = await createStoredTemplate(f.hr, input(['direct_manager', 'hr_admin']));
    await updateApprovalTemplate(f.hr, id, input(['hr_admin', 'direct_manager']));
    expect(await levelsOf(id)).toEqual(['hr_admin', 'direct_manager']);

    const before = await everything();
    for (const kind of OLDER_SOURCE_KINDS) expect(await olderRefused(() => createApprovalTemplate(f.hr, input(['direct_manager', kind], 'New template'))), kind).toEqual([{ level: 2, kind }]);
    expect(await olderRefused(() => updateApprovalTemplate(f.hr, id, input(['hr_admin', 'hr_admin'])))).toEqual([{ level: 2, kind: 'hr_admin' }]);
    expect(await olderRefused(() => updateApprovalTemplate(f.hr, id, input(['payroll'])))).toEqual([{ level: 1, kind: 'payroll' }]);
    expect(await olderRefused(() => duplicateApprovalTemplate(f.hr, id))).toEqual([{ level: 1, kind: 'hr_admin' }]);
    expect(await everything()).toEqual(before);

    // The tick is no older source: created, saved and duplicated in the bytes it always had.
    const ticked = await createApprovalTemplate(f.hr, input([orHr('manager_manager')], 'Ticked'));
    await updateApprovalTemplate(f.hr, ticked.id, input([orHr('direct_manager'), f.named(f.daniel)], 'Ticked'));
    const copy = await duplicateApprovalTemplate(f.hr, ticked.id);
    expect(await levelsOf(copy.id)).toEqual([orHr('direct_manager'), f.named(f.daniel)]);
  });

  it('both actions answer in the reader’s language, with the source and its level, and store nothing', async () => {
    await f.add('Standard Leave Approval');
    // The second account has no ordered list, so its workflows are saved by the action of before.
    const unconverted = await leaveWorkflowListFixture(), form = new FormData();
    await createApprovalTemplate(unconverted.hr, { name: 'Unconverted', description: null, levels: ['direct_manager'] });
    form.set('name', 'New template');
    form.set('levels', JSON.stringify(['direct_manager', 'payroll']));
    const before = await everything(), said = new Set<string>();
    for (const locale of locales) {
      state.locale = locale;
      const words = await messagesForLocale(locale);
      state.session = f.hr;
      const answer = await saveLeaveWorkflowAction(null, f.input('New workflow', { levels: ['direct_manager', 'payroll'] }));
      state.session = unconverted.hr;
      expect(await saveApprovalTemplateAction(form), `${locale}: the two forms say the same`).toEqual(answer);
      if (answer.ok) throw new Error('an older source was accepted');
      for (const part of [words.leaveApproval.payroll, '2', words.leaveApproval.directSuperior]) expect(answer.error, `${locale}: ${part}`).toContain(part);
      expect(answer).toEqual({ ok: false, error: expect.not.stringMatching(/[{}]|\[\[|payroll \(level/) });
      said.add(answer.error);
    }
    expect(said.size, 'six languages, six sentences').toBe(6);
    expect([...said]).toContain('No longer offered as an approver source: Payroll (level 2). Choose Direct Superior or Selected Employees instead.');
    expect(await everything()).toEqual(before);
  });
});

describe('who may save', () => {
  it('an employee and a superior cannot, with a forged post or a direct call', async () => {
    const id = await f.add('Standard Leave Approval', { companyIds: [f.b.companyId] });
    const before = await everything();
    for (const who of [f.nurul, f.manager]) {
      state.session = who.ctx;
      for (const at of [id, null]) {
        const input = f.input(at ? 'Standard Leave Approval' : 'Forged', { companyIds: [f.b.companyId], levels: [orHr('direct_manager')] });
        await expect(saveLeaveWorkflowAction(at, input), `${who.name}: the action`).rejects.toThrow('NEXT_REDIRECT /');
        await expect(saveLeaveWorkflow(who.ctx, at, input), `${who.name}: the service`).rejects.toThrow();
      }
    }
    expect(await everything()).toEqual(before);
  });

  it('an administrator of some companies: their own workflows, also with an older source; never one of another company or of all', async () => {
    const own = [f.b.companyId], foreign = [f.secondCompanyId], admin = f.administratorOf(f.b.companyId), R = (await messagesForLocale('en')).leaveApprovalTemplates.workflows.refused;
    const ids = { own: await f.add('Own', { companyIds: own }), foreign: await f.add('Foreign', { companyIds: foreign }), shared: await f.add('Shared', { companyIds: [...own, ...foreign] }), all: await f.add('All') };
    state.session = admin;
    // Their own: the older source stays, HR can stand beside the superior, and a new one is refused as for everybody.
    expect(await saveLeaveWorkflowAction(ids.own, f.input('Own, renamed', { code: 'Own', companyIds: own, levels: ['direct_manager', 'hr_admin'] }))).toEqual({ ok: true, id: ids.own, name: 'Own, renamed', created: false });
    const added = await saveLeaveWorkflowAction(null, f.input('Ticked', { companyIds: own, levels: [orHr('direct_manager')] }));
    if (!added.ok) throw new Error(added.error);
    expect(await levelsOf(added.id)).toEqual([orHr('direct_manager')]);

    const before = await everything();
    expect(await olderRefused(() => saveLeaveWorkflow(admin, null, f.input('New', { companyIds: own, levels: ['hr_admin'] })))).toEqual([{ level: 1, kind: 'hr_admin' }]);
    // Another company's workflow is refused for that reason alone, whatever the sources.
    for (const levels of [['direct_manager'], ['direct_manager', 'hr_admin'], ['payroll']]) {
      const attempts: [string | null, Parameters<typeof f.input>[1], 'scope' | 'everyCompanyOnly'][] = [
        [ids.foreign, { companyIds: foreign }, 'scope'], [ids.foreign, { companyIds: own }, 'scope'], [ids.shared, { companyIds: own }, 'scope'], [ids.all, {}, 'scope'],
        [ids.own, { companyIds: [...own, ...foreign] }, 'scope'], [null, { companyIds: foreign }, 'scope'], [ids.own, {}, 'everyCompanyOnly'], [null, {}, 'everyCompanyOnly']];
      for (const [id, over, reason] of attempts) {
        const input = f.input('Attempt', { ...over, levels });
        expect(await refusalOf(() => saveLeaveWorkflow(admin, id, input))).toBe(reason);
        expect(await saveLeaveWorkflowAction(id, input)).toEqual({ ok: false, error: R[reason] });
      }
    }
    expect(await everything()).toEqual(before);
  });
});

describe('HR can approve instead of this superior', () => {
  /** The people above Nurul: [0] is Marcus, whom Nurul reports to. */
  const ladder = async (): Promise<Person[]> => {
    const line = [f.manager];
    for (const name of ['Bella Second', 'Chan Third', 'Devi Fourth', 'Evan Fifth', 'Farah Sixth']) {
      const next = await f.hire(name, 'manager');
      await f.line(line.at(-1)!, next);
      line.push(next);
    }
    return line;
  };

  it.each(SUPERIOR_LEVEL_KINDS.map((kind, i) => [i, kind] as const))('level %i above the first (%s): that superior or HR, and nobody else on the line', async (at, kind) => {
    const line = await ladder(), holder = line[at]!, others = line.filter((who) => who !== holder), hana = await f.hire('Hana Resources', 'hr_admin');
    await f.levels([orHr(kind)]);
    const [first, second] = [await f.apply(f.nurul), await f.apply(f.nurul, 1)];
    expect([await f.stepsOf(first), (await inbox(holder)).sort(), (await inbox(hana)).sort()]).toEqual([[kind], [first, second].sort(), [first, second].sort()]);
    for (const who of others) {
      expect(await inbox(who), who.name).toEqual([]);
      await expect(approve(who, first), who.name).rejects.toThrow(REFUSED);
    }
    expect(await approve(holder, first)).toMatchObject({ status: 'approved' });
    expect(await approve(hana, second)).toMatchObject({ status: 'approved' });
    expect([await inbox(holder), await inbox(hana)], 'one approval is enough').toEqual([[], []]);
  });

  it('without a superior at that level the request goes to HR', async () => {
    const hana = await f.hire('Hana Resources', 'hr_admin');
    for (const kind of SUPERIOR_LEVEL_KINDS) {
      const aina = await f.hire('Aina Alone');
      await f.levels([orHr(kind)]);
      const id = await f.apply(aina);
      expect([await f.status(id), await f.stepsOf(id), await inbox(hana)], kind).toEqual(['pending', [kind], [id]]);
      for (const who of [aina, f.manager, f.nurul]) await expect(approve(who, id), `${kind}: ${who.name}`).rejects.toThrow();
      expect(await approve(hana, id), kind).toMatchObject({ status: 'approved' });
    }
  });

  it('a superior in another company decides during their turn, and so can HR', async () => {
    const sara = await f.hire('Sara Second', 'manager', 'second'), evan = await f.hire('Evan Contoh');
    await f.line(evan, sara);
    await f.levels([orHr('direct_manager')]);
    const waiting = async () => (await listOutsideLeaveWaiting(sara.ctx)).requests.map((request) => request.id).sort();
    const ids = [await f.apply(evan), await f.apply(evan, 1)];
    expect(await waiting()).toEqual([...ids].sort());
    expect(await approve(sara, ids[0]!)).toMatchObject({ status: 'approved' });
    expect(await approve(f.hr, ids[1]!)).toMatchObject({ status: 'approved' });
    expect(await waiting()).toEqual([]);
  });

  it('date by date, with a workflow of this one step: the superior decides the dates, or HR does', async () => {
    await f.levels([orHr('direct_manager')]);
    await f.dateByDate(true);
    const bella = await f.hire('Bella Beside', 'manager');
    for (const [week, who] of [f.manager.ctx, f.hr].entries()) {
      const id = await f.apply(f.nurul, week), decisions = [0, 1, 2].map((n) => ({ leaveDate: addDays(MON, 7 * week + n), decision: 'approved' as const }));
      await expect(decideLeaveDates(bella.ctx, { leaveRequestId: id, decisions })).rejects.toThrow(REFUSED);
      await decideLeaveDates(who, { leaveRequestId: id, decisions });
      expect(await f.status(id)).toBe('approved');
    }
  });
});

describe('without the tick', () => {
  const keptIn = async (who: Person, levels: unknown[]) => (await previewApprovalTemplate(f.hr, { employmentId: who.employmentId, levels: sanitizeApprovalLevels(levels), cc: [] }))!.levels.map((level) => level.kept);

  it('a level without a superior is skipped, and the next one decides', async () => {
    const levels = ['manager_manager', f.named(f.daniel)];
    await f.levels(levels);
    const id = await f.apply(f.nurul);
    expect([await keptIn(f.nurul, levels), await f.stepsOf(id)]).toEqual([[false, true], ['specific_employee']]);
    await expect(approve(f.manager, id), 'the first level is not asked instead').rejects.toThrow(REFUSED);
    expect(await approve(f.daniel, id)).toMatchObject({ status: 'approved' });
  });

  it('with every level skipped the request waits: the Direct Superior or HR decides it, and it is never approved by itself', async () => {
    const hana = await f.hire('Hana Resources', 'hr_admin'), aina = await f.hire('Aina Alone'), levels = ['manager_manager', 'fifth_level_manager'];
    await f.levels(levels);
    const steps = async (id: string) => owner.db.select({ index: schema.leaveApprovalStep.stepIndex }).from(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId, id)).orderBy(asc(schema.leaveApprovalStep.stepIndex));
    // Nurul has a Direct Superior, Aina nobody.
    const [nurul, second, alone] = [await f.apply(f.nurul), await f.apply(f.nurul, 1), await f.apply(aina)];
    for (const [who, id] of [[f.nurul, nurul], [aina, alone]] as const) {
      expect([await keptIn(who, levels), await steps(id), await f.status(id)], who.name).toEqual([[false, false], [], 'pending']);
      for (const other of [who, f.daniel]) await expect(approve(other, id), `${who.name}: ${other.name}`).rejects.toThrow();
      expect(await f.status(id)).toBe('pending');
    }
    expect((await inbox(hana)).sort(), 'HR is asked').toEqual([nurul, second, alone].sort());
    expect(await inbox(f.manager)).toEqual(expect.arrayContaining([nurul, second]));
    await expect(approve(f.manager, alone), 'not their employee').rejects.toThrow();
    expect(await approve(f.manager, nurul)).toMatchObject({ status: 'approved' });
    expect(await approve(hana, second)).toMatchObject({ status: 'approved' });
    expect(await approve(hana, alone)).toMatchObject({ status: 'approved' });
  });
});

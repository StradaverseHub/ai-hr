/** Board aa66fa72, stage 2 — Payroll > Management Transaction Submission, entering transactions
 * (app/payroll/my-transaction-submission, core/payroll-txn-submission.ts): the server actions the page calls, against the real
 * database and under the person's own session. Fictional people, companies and amounts only; "today" is fixed.
 *
 *  - IT NEVER WRITES PAYROLL: the page's own code reaches nothing of the Individual Transaction screens, and everything it can do
 *    leaves Individual Transaction as it was. Only the transfer that HR starts adds to it;
 *  - ONE OPEN DRAFT: the first saved row starts it, two rows saved at the same moment end up in one, the open one is continued
 *    for the same configuration, company, month and cycle, and after it was sent the next row starts a new submission. A row or
 *    a file that is refused starts nothing;
 *  - ONLY THE CONFIGURATION'S EMPLOYEES, 50 at a time, with what the caller entered for each and nothing of anyone else's;
 *  - FORGED POSTS are refused: another person's submission or configuration, another company, an employee or a Pay Item outside
 *    the configuration, oneself, and everything while the Payroll module is off;
 *  - VIEW-ONLY once HR has it: every command is refused, and so is a statement straight at the tables. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('../lib/session', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/session')>()), getSession: async () => state.session, getBrowserCommandSession: async () => state.session }));
vi.mock('../lib/hr-date', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/hr-date')>();
  return { ...real, todayInKualaLumpur: (at?: Date) => (at ? real.todayInKualaLumpur(at) : '2026-11-20') };
});
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }), headers: async () => new Headers() }));

import { submissionAttachmentAction, submissionEditAction, submissionLookupAction, type SubmissionActionResult } from '../app/payroll/transaction-submission/actions';
import { parseKeysetPageQuery } from '../lib/pagination';
import { SUBMISSION_EMPLOYEES_PAGE } from '../lib/payroll-txn-submission-model';
import { decideSubmission, getSubmission, listSubmissions, searchSubmitterEmployees, setSubmissionConfigActive, submissionEntry, type EntryHeader } from '../packs/payroll/service';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { PERIOD, giveSubmissionAccess, lineOf, sqlStateOf, statusOf, submissionWorld, transfer, versionOf, type SubmissionLogin, type SubmissionWorld } from './helpers/payroll-submission-config';

type Done = Extract<SubmissionActionResult, { ok: true }>;
let w: SubmissionWorld;
let companyB: string, comm: string, bonus: string, configId: string;
let hr: SubmissionLogin, clerk: SubmissionLogin, other: SubmissionLogin;
let worker: { id: string; code: string; name: string }, second: typeof worker;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  w = await submissionWorld();
  companyB = await w.company('Fictional Entry B Sdn Bhd');
  [comm, bonus] = [await w.payItem('EN_COMM'), await w.payItem('EN_BONUS')];
  hr = await w.login('Fictional Payroll Officer', 'hr_admin');
  clerk = await w.login('Fictional Clerk');
  other = await w.login('Fictional Other Clerk');
  [worker, second] = [await w.employee('Fictional Worker One'), await w.employee('Fictional Worker Two')];
  ({ id: configId } = await giveSubmissionAccess(w.admin, { name: 'Fictional entry', appUserIds: [clerk.userId, other.userId], companyIds: [w.companyA], componentIds: [comm] }));
});

const header = (over: Partial<EntryHeader> = {}): EntryHeader => ({ configId, companyId: w.companyA, payPeriod: PERIOD, payrollCycleId: null, ...over });
const acting = async <T>(who: SessionContext, work: () => Promise<T>): Promise<T> => { state.session = who; return work(); };
/** A row typed on the page and saved for what was chosen at its top. */
const first = (line: ReturnType<typeof lineOf>, over: Partial<EntryHeader> = {}, who: SessionContext = clerk) => acting(who, () => submissionEditAction({ op: 'addLine', header: header(over), line }));
const saved = async (r: Promise<SubmissionActionResult>): Promise<Done> => { const x = await r; expect(x).toMatchObject({ ok: true }); return x as Done; };
const csv = (...rows: string[]) => ['Employee ID,Pay Item,Effective Date,Amount', ...rows].join('\n');
const pdf = () => new File([new TextEncoder().encode('%PDF-1.4\n% fictional\n')], 'fictional.pdf', { type: 'application/pdf' });
const attach = (id: string) => { const f = new FormData(); f.set('id', id); f.set('file', pdf()); return submissionAttachmentAction(f); };
const submit = async (id: string, who: SessionContext = clerk) => acting(who, async () => submissionEditAction({ op: 'submit', id, expectedVersion: await versionOf(id) }));
const count = async (table: string) => Number((await owner.db.execute<{ n: string }>(sql`select count(*) as n from ${sql.identifier(table)}`))[0].n);
/** Everything of Payroll that a row could end up in, as stored. */
const payrollNow = async () => JSON.stringify((await owner.client`select (select jsonb_agg(to_jsonb(t) order by t.id) from payroll_individual_txn t) as txns,
  (select jsonb_agg(to_jsonb(r) order by r.id) from payroll_batch r) as runs, (select count(*)::int from bulk_job) as jobs`)[0]);
/** Every submission with its rows, files and history. */
const submissionsNow = async () => JSON.stringify((await owner.client`select (select jsonb_agg(to_jsonb(x) order by x.id) from payroll_txn_submission x) as submissions,
  (select jsonb_agg(to_jsonb(l) order by l.id) from payroll_txn_submission_line l) as lines, (select jsonb_agg(a.id order by a.id) from payroll_txn_submission_attachment a) as files,
  (select count(*)::int from payroll_txn_submission_action) as history`)[0]);

describe('aa66fa72: the entry page never writes an Individual Transaction', () => {
  it('is built without any part of the Individual Transaction screens or their actions', () => {
    const root = resolve(__dirname, '..');
    /** The files of the screens (app, components) that a file loads, by its static and dynamic imports. */
    const loads = (file: string): string[] => [...readFileSync(file, 'utf8').matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)].flatMap(([, to]) => {
      const at = to.startsWith('@/') ? join(root, to.slice(2)) : to.startsWith('.') ? resolve(dirname(file), to) : null;
      const found = at && ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((end) => at + end).find((p) => /\.tsx?$/.test(p) && existsSync(p));
      return found && /^(app|components)\//.test(relative(root, found)) ? [found] : [];
    });
    const reached = (from: string[]) => {
      const seen = new Set(from.map((p) => join(root, p)));
      for (const file of seen) for (const next of loads(file)) seen.add(next);
      return [...seen].map((p) => relative(root, p));
    };
    const mine = ['page.tsx', '[submissionId]/page.tsx', 'submission-workspace.tsx'].map((f) => `app/payroll/my-transaction-submission/${f}`);
    const files = reached(mine);
    // The walk does find what the page is made of…
    expect(files).toEqual(expect.arrayContaining(['app/payroll/transaction-submission/actions.ts', 'app/payroll/transaction-submission/submission-client.tsx', 'components/ui/combobox.tsx']));
    // …and would find that workspace: this is what it looks like from its own page.
    expect(reached(['app/payroll/transactions/individual/page.tsx'])).toEqual(expect.arrayContaining(['app/payroll/transactions/individual/txn-workspace.tsx', 'app/payroll/transactions/individual/actions.ts']));
    expect(files.filter((f) => f.startsWith('app/payroll/transactions/'))).toEqual([]);
    for (const f of files) expect(readFileSync(join(root, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''), f).not.toMatch(/TxnWorkspace|IndividualTxn\w*Action|createIndividualTxn|addIndividualTxn/);
  });

  it('leaves Individual Transaction as it was, whatever the page is used for; only the transfer HR starts adds to it', async () => {
    // A transaction and a payroll that are there already would show a change or a removal too.
    await owner.db.insert(schema.payrollIndividualTxn).values({ tenantId: w.base.tenantId, companyId: w.companyA, payPeriod: PERIOD, employmentId: worker.id, kind: 'earning', componentId: comm, txnDate: `${PERIOD}-10`,
      amount: '55.00', source: 'manual' });
    await w.run({ status: 'draft' });
    const before = await payrollNow();
    expect(before).toContain('"amount":55');

    const { id } = (await saved(first(lineOf(worker.id, comm, '10.00')))).state!;
    const done: string[] = ['first row'];
    const step = async (what: string, work: () => Promise<{ ok: boolean }>) => { expect(await acting(clerk, work), what).toMatchObject({ ok: true }); done.push(what); expect(await payrollNow(), what).toBe(before); };
    const v = () => versionOf(id);
    await step('next row', () => submissionEditAction({ op: 'addLine', header: header(), line: lineOf(second.id, comm, '20.00') }));
    await step('row of the submission', async () => submissionEditAction({ op: 'addLine', id, expectedVersion: await v(), line: lineOf(second.id, comm, '21.00') }));
    await step('file for what was chosen', () => submissionEditAction({ op: 'import', header: header(), csvText: csv(`${worker.code},EN_COMM,${PERIOD}-11,30.00`) }));
    await step('file of the submission', async () => submissionEditAction({ op: 'import', id, expectedVersion: await v(), csvText: csv(`${worker.code},EN_COMM,${PERIOD}-12,31.00`) }));
    const lines = (await getSubmission(clerk, id))!.lines;
    expect(lines).toHaveLength(5);
    await step('change', async () => submissionEditAction({ op: 'updateLine', id, expectedVersion: await v(), lineId: lines[0].id, line: lineOf(worker.id, comm, '11.00') }));
    await step('remove', async () => submissionEditAction({ op: 'removeLines', id, expectedVersion: await v(), lineIds: [lines[1].id] }));
    await step('details', async () => submissionEditAction({ op: 'header', id, expectedVersion: await v(), payPeriod: PERIOD, payrollCycleId: null, description: 'Fictional' }));
    await step('attach', () => attach(id));
    const [file] = (await getSubmission(clerk, id))!.attachments;
    await step('remove the file', () => submissionEditAction({ op: 'removeAttachment', id, attachmentId: file.id }));
    for (const kind of ['entry', 'employees', 'rows', 'periods'] as const) await step(kind, () => submissionLookupAction(kind === 'rows' ? { kind, id, employmentId: worker.id } : kind === 'entry' ? { kind, ...header(), cycle: '' } : { kind, ...header() }));
    await step('submit', async () => submissionEditAction({ op: 'submit', id, expectedVersion: await v() }));
    const gone = (await saved(first(lineOf(worker.id, comm, '1.00')))).state!.id;
    await step('withdraw', async () => submissionEditAction({ op: 'withdraw', id: gone, expectedVersion: await versionOf(gone) }));
    expect(done).toHaveLength(16);

    // The control: HR confirms and transfers, and the four rows are there.
    await w.confirm(hr, id);
    expect(await payrollNow()).toBe(before);
    expect(await transfer(hr, id)).toMatchObject({ state: 'completed' });
    expect((await w.txns(worker.id)).map((t) => [t.amount, t.source])).toEqual(expect.arrayContaining([['55.00', 'manual'], ['11.00', 'submission'], ['30.00', 'submission'], ['31.00', 'submission']]));
    expect((await w.txns(second.id)).map((t) => t.amount)).toEqual(['21.00']);
  });
});

describe('aa66fa72: one open draft for a configuration, company, month and cycle', () => {
  it('puts rows saved at the same moment into one draft', async () => {
    // Someone else holds the place, so both saves have begun, and wait, before either can make the draft.
    const place = `payroll-txn-submission-draft:${w.base.tenantId}:${clerk.userId}:${configId}:${w.companyA}:${PERIOD}`;
    let go!: () => void;
    const released = new Promise<void>((done) => { go = done; });
    let held!: () => void;
    const holding = new Promise<void>((done) => { held = done; });
    const holder = owner.client.begin(async (tx) => { await tx`select pg_advisory_xact_lock(hashtextextended(${place}, 0))`; held(); await released; });
    await holding;
    state.session = clerk;
    const saves = [submissionEditAction({ op: 'addLine', header: header(), line: lineOf(worker.id, comm, '10.00') }), submissionEditAction({ op: 'addLine', header: header(), line: lineOf(second.id, comm, '20.00') }),
      submissionEditAction({ op: 'import', header: header(), csvText: csv(`${worker.code},EN_COMM,${PERIOD}-12,30.00`) })];
    await vi.waitFor(async () => expect((await owner.client`select 1 from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`).length).toBe(3), { timeout: 20_000, interval: 50 });
    expect(await count('payroll_txn_submission')).toBe(0);
    go();
    await holder;
    const answers = await Promise.all(saves) as Done[];
    for (const r of answers) expect(r).toMatchObject({ ok: true });
    expect(answers.map((r) => r.started).sort()).toEqual([false, false, true]);
    expect(new Set(answers.map((r) => r.state!.id)).size).toBe(1);
    expect(await count('payroll_txn_submission')).toBe(1);
    const x = (await getSubmission(clerk, answers[0].state!.id))!;
    expect(x.lines.map((l) => l.lineNo)).toEqual([1, 2, 3]);
    expect(x.lines.map((l) => l.amount).sort()).toEqual(['10.00', '20.00', '30.00']);
    // Made once, then filled three times.
    expect(x.history.at(-1)!.action).toBe('created');
    expect(x.history.map((h) => h.action).sort()).toEqual(['created', 'imported', 'saved', 'saved']);
    // Each at a time of its own, also the two that the first save records: their order is never left to chance.
    expect((await owner.client`select count(distinct created_at)::int as times from payroll_txn_submission_action where submission_id = ${x.id}`)[0].times).toBe(4);
  });

  it('continues the open one for the same choices, and starts another for any other choice', async () => {
    await w.cycle('Fictional Commission', 'bonus');
    const [{ id: bonusCycle }] = await owner.client<{ id: string }[]>`select id from payroll_cycle where name = 'Fictional Commission'`;
    const { id: two } = await giveSubmissionAccess(w.admin, { name: 'Fictional entry two', appUserId: clerk.userId, companyIds: [w.companyA, companyB], componentIds: [comm] });
    const elsewhere = await w.employee('Fictional Worker Elsewhere', companyB);
    const line = lineOf(worker.id, comm, '5.00'), regular = { payrollCycleId: 'regular' };
    const a = await saved(first(line, regular));
    expect(a).toMatchObject({ started: true, state: { rows: 1, employees: 1, total: '5.00', pricedRows: 0, employmentId: worker.id, lineCount: 1, lines: [{ lineNo: 1, payItemCode: 'EN_COMM', txnDate: `${PERIOD}-10`, amount: '5.00' }] } });
    const again = await saved(first(lineOf(second.id, comm, '7.50'), regular));
    expect(again).toMatchObject({ started: false, state: { id: a.state!.id, rows: 2, employees: 2, total: '12.50', employmentId: second.id, lineCount: 1, lines: [{ lineNo: 2, amount: '7.50' }] } });
    // Another cycle, month, configuration and company each have their own.
    const others = [await saved(first(line, { payrollCycleId: bonusCycle })), await saved(first({ ...line, txnDate: '2026-12-10' }, { ...regular, payPeriod: '2026-12' })), await saved(first(line, { ...regular, configId: two })),
      await saved(first(lineOf(elsewhere.id, comm, '5.00'), { configId: two, companyId: companyB }))];
    expect(others.map((r) => r.started)).toEqual([true, true, true, true]);
    expect(new Set([a, ...others].map((r) => r.state!.id)).size).toBe(5);
    // Which one is open is said when the page opens for the same choices, with its files; a cycle must be chosen first.
    await acting(clerk, () => attach(a.state!.id));
    expect(await submissionEntry(clerk, { ...header(), cycle: 'regular' })).toMatchObject({ cycle: 'regular', returned: null, draft: { id: a.state!.id, reference: a.state!.reference, rows: 2, total: '12.50', attachments: [{ fileName: 'fictional.pdf' }], importing: false } });
    expect((await submissionEntry(clerk, { ...header(), cycle: bonusCycle }))?.draft?.id).toBe(others[0].state!.id);
    expect(await submissionEntry(clerk, { ...header(), cycle: '' })).toMatchObject({ cycle: null, draft: null, choices: { offersRegular: true, cycles: [{ name: 'Fictional Commission' }] } });
    expect(await first(line)).toMatchObject({ ok: false, code: 'cycleRequired' });
  });

  it('starts a new submission once the open one was sent, and leaves one that HR returned alone', async () => {
    const one = (await saved(first(lineOf(worker.id, comm, '5.00')))).state!;
    expect(await submit(one.id)).toMatchObject({ ok: true });
    expect(await submissionEntry(clerk, header())).toMatchObject({ draft: null, returned: null });
    // Also for a page that still shows the draft: it is sent, so the row goes into a new one.
    const two = await saved(first(lineOf(worker.id, comm, '6.00')));
    expect(two).toMatchObject({ started: true, state: { rows: 1, lines: [{ lineNo: 1, amount: '6.00' }] } });
    expect(two.state!.reference).not.toBe(one.reference);
    expect(await statusOf(one.id)).toBe('submitted');
    await decideSubmission(hr, { id: one.id, expectedVersion: await versionOf(one.id), decision: 'start' });
    await decideSubmission(hr, { id: one.id, expectedVersion: await versionOf(one.id), decision: 'return', reason: 'Fictional reason' });
    expect(await submissionEntry(clerk, header())).toMatchObject({ draft: { id: two.state!.id }, returned: { id: one.id, reference: one.reference } });
    expect(await saved(first(lineOf(second.id, comm, '7.00')))).toMatchObject({ started: false, state: { id: two.state!.id, rows: 2 } });
    expect((await getSubmission(clerk, one.id))!.lineCount).toBe(1);
    // My Submissions: both, newest first, each with its configuration.
    const mine = await listSubmissions(clerk, { scope: 'mine', payPeriod: null, q: '', statuses: null, page: parseKeysetPageQuery() });
    expect(mine.rows.map((r) => [r.reference, r.configuration, r.status, r.rows])).toEqual([[two.state!.reference, 'Fictional entry', 'draft', 2], [one.reference, 'Fictional entry', 'returned', 1]]);
  });

  it('starts nothing for a refused row or a file without one valid row, and uses no reference number', async () => {
    expect(await first(lineOf(worker.id, bonus, '5.00'))).toMatchObject({ ok: false, code: 'lines', problems: ['payItem'] });
    expect(await first(lineOf(worker.id, comm, null))).toMatchObject({ ok: false, code: 'lines' });
    expect(await acting(clerk, () => submissionEditAction({ op: 'import', header: header(), csvText: csv(`NOBODY,EN_COMM,${PERIOD}-10,1.00`) }))).toMatchObject({ ok: true, added: 0, started: false, state: null, errors: [{ employeeCode: 'NOBODY' }] });
    expect([await count('payroll_txn_submission'), await count('payroll_txn_submission_action')]).toEqual([0, 0]);
    expect((await saved(first(lineOf(worker.id, comm, '5.00')))).state!.reference).toBe('TS-2026-00001');
  });

  it('is one person\'s own: another Master Employee of the same configuration neither sees nor continues it', async () => {
    const mine = (await saved(first(lineOf(worker.id, comm, '5.00')))).state!;
    const theirs = await submissionEntry(other, header());
    expect(theirs).toMatchObject({ draft: null, returned: null });
    expect(theirs!.employees.find((e) => e.employmentId === worker.id)).toMatchObject({ rows: 0 });
    expect(await searchSubmitterEmployees(other, { ...header(), submissionId: mine.id }).then((list) => list.find((e) => e.employmentId === worker.id)?.rows)).toBe(0);
    const own = await saved(first(lineOf(worker.id, comm, '6.00'), {}, other));
    expect(own).toMatchObject({ started: true, state: { rows: 1 } });
    expect(own.state!.id).not.toBe(mine.id);
  });
});

describe('aa66fa72: the employees of the configuration, a page at a time', () => {
  it('lists 50 of them in Employee ID order, goes on after the last, and finds one that is not on the page', async () => {
    const dept = w.base.deptA;
    const people = await owner.client<{ id: string; code: string }[]>`with p as (insert into person (tenant_id, full_name, primary_email) select ${w.base.tenantId}::uuid, 'Fictional Listed ' || lpad(i::text, 3, '0'),
        'listed-' || i || '@fixture.test' from generate_series(1, 120) i returning id, full_name)
      insert into employment (tenant_id, company_id, person_id, hired_on, employee_code) select ${w.base.tenantId}::uuid, ${w.companyA}::uuid, p.id, '2024-01-01', 'LS-' || right(p.full_name, 3) from p returning id, employee_code as code`;
    await owner.db.insert(schema.assignment).values(people.map((p) => ({ tenantId: w.base.tenantId, employmentId: p.id, departmentId: dept, employmentType: 'full_time' as const, validFrom: '2024-01-01' })));
    const { id: limited } = await giveSubmissionAccess(w.admin, { name: 'Fictional department', appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], criteria: { departmentIds: [dept] } });
    const ask = (more: { term?: string; after?: string | null; submissionId?: string }) => searchSubmitterEmployees(clerk, { ...header({ configId: limited }), ...more });
    const codes = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `LS-${String(from + i).padStart(3, '0')}`);
    expect(SUBMISSION_EMPLOYEES_PAGE).toBe(50);
    const entry = (await submissionEntry(clerk, header({ configId: limited })))!;
    // One more than a page says that there is a next one; the page shows fifty.
    expect(entry.employees.map((e) => e.employeeCode)).toEqual(codes(1, 51));
    const next = await ask({ after: entry.employees[49].employmentId });
    expect(next.map((e) => e.employeeCode)).toEqual(codes(51, 101));
    expect((await ask({ after: next[49].employmentId })).map((e) => e.employeeCode)).toEqual(codes(101, 120));
    expect((await ask({ term: 'Listed 117' })).map((e) => e.employeeCode)).toEqual(['LS-117']);
    expect((await ask({ term: 'ls-09' })).map((e) => e.employeeCode)).toEqual(codes(90, 99));
    expect(await ask({ term: 'Fictional' })).toHaveLength(51);
    // Somebody of the company who is not in the configuration is not found, by name or by Employee ID.
    expect(await ask({ term: worker.name })).toEqual([]);
    expect(await ask({ term: worker.code })).toEqual([]);
    // What the caller entered for each, and only identification beside it.
    const row = await saved(first(lineOf(people.find((p) => p.code === 'LS-002')!.id, comm, '5.00'), { configId: limited }));
    const counted = await ask({ submissionId: row.state!.id });
    expect(counted.slice(0, 3).map((e) => e.rows)).toEqual([0, 1, 0]);
    expect(Object.keys(counted[0]).sort()).toEqual(['employedInPeriod', 'employeeCode', 'employmentId', 'name', 'rows', 'self']);
    expect((await getSubmission(clerk, row.state!.id))!.entryEmployees.map((e) => [e.employeeCode, e.rows]).slice(0, 3)).toEqual([['LS-001', 0], ['LS-002', 1], ['LS-003', 0]]);
  });

  it('marks the caller themselves, and refuses a row for them', async () => {
    const list = (await submissionEntry(clerk, header()))!.employees;
    expect(list.filter((e) => e.self).map((e) => e.employmentId)).toEqual([clerk.employmentId]);
    expect(await first(lineOf(clerk.employmentId, comm, '5.00'))).toMatchObject({ ok: false, code: 'lines', problems: ['self'] });
    expect(await count('payroll_txn_submission')).toBe(0);
  });
});

describe('aa66fa72: forged posts', () => {
  it('refuses what the page does not offer, and changes nothing', async () => {
    const { id: theirs } = await giveSubmissionAccess(w.admin, { name: 'Fictional theirs', appUserId: other.userId, companyIds: [w.companyA], componentIds: [bonus] });
    const x = (await saved(first(lineOf(worker.id, comm, '5.00'), {}, other))).state!;
    const elsewhere = await w.employee('Fictional Worker Elsewhere', companyB), good = lineOf(worker.id, comm, '1.00'), file = csv(`${worker.code},EN_COMM,${PERIOD}-10,1.00`);
    const at = { id: x.id, expectedVersion: x.version }, before = await submissionsNow();
    const cases: [string, () => Promise<{ ok: boolean }>, string[]][] = [
      ['a configuration of someone else', () => submissionEditAction({ op: 'addLine', header: header({ configId: theirs }), line: lineOf(worker.id, bonus, '1.00') }), ['forbidden']],
      ['a file under it', () => submissionEditAction({ op: 'import', header: header({ configId: theirs }), csvText: file }), ['forbidden']],
      ['a company outside the configuration', () => submissionEditAction({ op: 'addLine', header: header({ companyId: companyB }), line: lineOf(elsewhere.id, comm, '1.00') }), ['forbidden']],
      ['no configuration', () => submissionEditAction({ op: 'addLine', header: header({ configId: '' }), line: good }), ['invalid']],
      ['no header at all', () => submissionEditAction({ op: 'addLine', header: null as never, line: good }), ['invalid']],
      ['a month that is none', () => submissionEditAction({ op: 'addLine', header: header({ payPeriod: '2026-13' }), line: good }), ['invalid']],
      ['a cycle that is none', () => submissionEditAction({ op: 'addLine', header: header({ payrollCycleId: theirs }), line: good }), ['cycle']],
      ['an employee of another company', () => submissionEditAction({ op: 'addLine', header: header(), line: lineOf(elsewhere.id, comm, '1.00') }), ['lines']],
      ['a Pay Item outside the configuration', () => submissionEditAction({ op: 'addLine', header: header(), line: lineOf(worker.id, bonus, '1.00') }), ['lines']],
      ['a row into their submission', () => submissionEditAction({ op: 'addLine', ...at, line: good }), ['notFound', 'forbidden']],
      ['a file into it', () => submissionEditAction({ op: 'import', ...at, csvText: file }), ['notFound', 'forbidden']],
      ['a change of it', () => submissionEditAction({ op: 'updateLine', ...at, lineId: x.lines[0].id, line: good }), ['notFound', 'forbidden']],
      ['a removal from it', () => submissionEditAction({ op: 'removeLines', ...at, lineIds: [x.lines[0].id] }), ['notFound', 'forbidden']],
      ['its details', () => submissionEditAction({ op: 'header', ...at, payPeriod: PERIOD, payrollCycleId: null, description: 'Forged' }), ['notFound', 'forbidden']],
      ['sending it', () => submissionEditAction({ op: 'submit', ...at }), ['notFound', 'forbidden']],
      ['withdrawing it', () => submissionEditAction({ op: 'withdraw', ...at }), ['notFound', 'forbidden']],
      ['a supporting file for it', () => attach(x.id), ['notFound', 'forbidden']],
      ['its rows', () => submissionLookupAction({ kind: 'rows', id: x.id, employmentId: worker.id }), ['notFound']],
      ['the entry page of their configuration', () => submissionLookupAction({ kind: 'entry', ...header({ configId: theirs }), cycle: '' }), ['forbidden']],
    ];
    for (const [what, call, codes] of cases) expect(codes, what).toContain((await acting(clerk, call) as { code?: string }).code);
    expect(await acting(clerk, () => submissionLookupAction({ kind: 'employees', ...header({ configId: theirs }) }))).toEqual({ ok: true, employees: [] });
    // Payroll switched off, and a configuration that was switched off meanwhile.
    const off = { ...clerk, entitlements: { ...clerk.entitlements!, enabledModules: clerk.entitlements!.enabledModules.filter((m) => m !== 'payroll') } } as SessionContext;
    for (const [what, call] of cases) expect(await acting(off, call), what).toMatchObject({ ok: false, code: 'module' });
    const [{ version }] = await owner.client<{ version: number }[]>`select version from payroll_txn_submission_config where id = ${configId}::uuid`;
    await setSubmissionConfigActive(w.admin, { id: configId, expectedVersion: version, active: false });
    expect(await first(good)).toMatchObject({ ok: false, code: 'forbidden' });
    expect(await submissionEntry(clerk, header())).toBeNull();
    expect(await submissionsNow()).toBe(before);
  });
});

describe('aa66fa72: view-only once HR has it', () => {
  it('refuses the submitter every change, by command and straight at the tables, from the review to the transfer', async () => {
    const x = (await saved(first(lineOf(worker.id, comm, '5.00')))).state!;
    const attached = await saved(acting(clerk, () => attach(x.id)));
    // The same commands and statements do work while it is a draft, so a refusal below means something.
    const direct = (statement: ReturnType<typeof sql>) => sqlStateOf(withTenant(clerk, (tx) => tx.execute(statement)));
    const lineId = x.lines[0].id;
    const statements: [string, () => ReturnType<typeof sql>][] = [
      ['change a row', () => sql`update payroll_txn_submission_line set amount = 999 where id = ${lineId}::uuid`],
      ['remove a row', () => sql`delete from payroll_txn_submission_line where id = ${lineId}::uuid`],
      ['add a row', () => sql`insert into payroll_txn_submission_line (tenant_id, submission_id, company_id, submitter_user_id, line_no, employment_id, employee_code, employee_name, component_id, txn_date, amount)
        values (${w.base.tenantId}::uuid, ${x.id}::uuid, ${w.companyA}::uuid, ${clerk.userId}::uuid, 90, ${second.id}::uuid, ${second.code}, ${second.name}, ${comm}::uuid, ${`${PERIOD}-08`}::date, 7)`],
      ['take it back', () => sql`update payroll_txn_submission set status = 'draft', version = version + 1 where id = ${x.id}::uuid`],
      ['change its month', () => sql`update payroll_txn_submission set pay_period = '2026-12' where id = ${x.id}::uuid`],
      ['remove its file', () => sql`delete from payroll_txn_submission_attachment where id = ${attached.attachment!.id}::uuid`],
    ];
    expect(await direct(sql`update payroll_txn_submission_line set amount = 6 where id = ${lineId}::uuid`)).toBe('ok');
    expect((await getSubmission(clerk, x.id))!.lines[0].amount).toBe('6.00');
    expect(await submit(x.id)).toMatchObject({ ok: true });

    const commands: [string, (at: { id: string; expectedVersion: number }) => Promise<{ ok: boolean }>][] = [
      ['add', (at) => submissionEditAction({ op: 'addLine', ...at, line: lineOf(second.id, comm, '1.00') })],
      ['import', (at) => submissionEditAction({ op: 'import', ...at, csvText: csv(`${second.code},EN_COMM,${PERIOD}-10,1.00`) })],
      ['change', (at) => submissionEditAction({ op: 'updateLine', ...at, lineId, line: lineOf(worker.id, comm, '9.00') })],
      ['remove', (at) => submissionEditAction({ op: 'removeLines', ...at, lineIds: [lineId] })],
      ['details', (at) => submissionEditAction({ op: 'header', ...at, payPeriod: PERIOD, payrollCycleId: null, description: 'Later' })],
      ['send again', (at) => submissionEditAction({ op: 'submit', ...at })],
      ['attach', (at) => attach(at.id)],
      ['remove the file', (at) => submissionEditAction({ op: 'removeAttachment', id: at.id, attachmentId: attached.attachment!.id })],
    ];
    const lockedNow = async (status: string) => {
      expect(await statusOf(x.id)).toBe(status);
      const before = await submissionsNow(), at = { id: x.id, expectedVersion: await versionOf(x.id) };
      // A submission that HR has not opened yet can still be taken back whole; nothing in it can be changed.
      const refused = status === 'submitted' ? commands : [...commands, ['withdraw', (now) => submissionEditAction({ op: 'withdraw', ...now })] as (typeof commands)[number]];
      for (const [what, call] of refused) expect(await acting(clerk, () => call(at)), `${status}: ${what}`).toMatchObject({ ok: false, code: 'notEditable' });
      // Refused by the guard, or no such row for them to change: either way it stays as it was.
      for (const [, statement] of statements) await direct(statement());
      expect(await submissionsNow(), status).toBe(before);
      // It can be read, by its submitter.
      expect((await getSubmission(clerk, x.id))!.lines.map((l) => l.amount)).toEqual(['6.00']);
    };
    await lockedNow('submitted');
    await decideSubmission(hr, { id: x.id, expectedVersion: await versionOf(x.id), decision: 'start' });
    await lockedNow('in_review');
    await decideSubmission(hr, { id: x.id, expectedVersion: await versionOf(x.id), decision: 'confirm' });
    await lockedNow('confirmed');
    expect(await transfer(hr, x.id)).toMatchObject({ state: 'completed' });
    await lockedNow('transferred');
    // A rejected one is over too.
    const y = (await saved(first(lineOf(worker.id, comm, '8.00')))).state!;
    expect(y.id).not.toBe(x.id);
    await submit(y.id);
    await decideSubmission(hr, { id: y.id, expectedVersion: await versionOf(y.id), decision: 'start' });
    await decideSubmission(hr, { id: y.id, expectedVersion: await versionOf(y.id), decision: 'reject', reason: 'Fictional reason' });
    expect(await acting(clerk, async () => submissionEditAction({ op: 'addLine', id: y.id, expectedVersion: await versionOf(y.id), line: lineOf(second.id, comm, '1.00') }))).toMatchObject({ ok: false, code: 'notEditable' });
  });
});

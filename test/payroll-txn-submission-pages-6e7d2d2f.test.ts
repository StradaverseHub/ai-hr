/** Boards 6e7d2d2f (plan revision 2) and aa66fa72 — the Payroll Transaction Submission screens, RENDERED against a real database
 * under each person's own session, with the English messages people read (app/payroll/my-transaction-submission,
 * app/payroll/transaction-submission, app/payroll/setup/transaction-submission) and the real server actions between them.
 *
 * Journeys: a payroll administrator sets up a configuration; a submitter with two companies enters, continues and sends a
 * submission; HR reviews, confirms and transfers it. Two configurations of one company, a cut-off day that passed and an
 * employee who is no longer covered are said on the submitter's page; someone who was a Master Person finds nothing (aa66fa72). HR checks one with a problem row, transfers only the valid row and closes the rest (stage 2), and
 * Individual Transaction names the submission a row came from. Then: every address and notice link from before revision 2 opens the reader's own view, the submitter's
 * page stays readable after the access ends, and every action refuses a forged call from someone without the access, and
 * everyone when the Payroll module is off.
 *
 * The reporter's 14 test scenarios are met by this file together with test/payroll-txn-submission-config-6e7d2d2f.test.ts
 * (1, 2, 5, 6, 8, 9, 13), test/payroll-txn-submission-periods-6e7d2d2f.test.ts (10, 11, 12), and
 * test/payroll-txn-submission-6e7d2d2f.test.ts (3, 4, 7, 14). Fictional people, companies and amounts only. */
import { readFileSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { sql } from 'drizzle-orm';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fillOrganisationCatalog, ORGANISATION_NAME_DEFAULTS } from '../lib/organisation-names';

const state = vi.hoisted(() => ({ session: undefined as unknown, messages: undefined as unknown }));
vi.mock('../lib/session', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/session')>()), getSession: async () => state.session, getBrowserCommandSession: async () => state.session }));
vi.mock('next-intl/server', () => ({
  getLocale: async () => 'en',
  getTranslations: async (ns?: string | { namespace?: string }) => createTranslator({ locale: 'en', messages: state.messages as never, namespace: (typeof ns === 'string' ? ns : ns?.namespace) as never }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, prefetch: () => {} }), usePathname: () => '/payroll/transaction-submission', useSearchParams: () => new URLSearchParams(),
  redirect: (to: string) => { throw new Error(`NEXT_REDIRECT:${to}`); }, notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
}));
vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }), headers: async () => new Headers() }));

import MyPage from '../app/payroll/my-transaction-submission/page';
import MyDetailPage from '../app/payroll/my-transaction-submission/[submissionId]/page';
import ReviewPage from '../app/payroll/transaction-submission/page';
import ReviewDetailPage from '../app/payroll/transaction-submission/[submissionId]/page';
import OldReviewPage from '../app/payroll/transaction-submission/review/page';
import OldSettingsPage from '../app/payroll/transaction-submission/settings/page';
import SettingsPage from '../app/payroll/setup/transaction-submission/page';
import { submissionAttachmentAction, submissionEditAction, submissionLookupAction, submissionReviewAction, submissionSettingsAction, type SubmissionActionResult } from '../app/payroll/transaction-submission/actions';
import { fetchEmployeeTxnPanelAction } from '../app/payroll/transactions/individual/actions';
import { addSubmissionLine, createSubmission, deleteIndividualTxn, getSubmission, payrollTxnSubmissionTransferJobHandler, setSubmissionConfigActive, startSubmissionTransfer, submissionAccess, type EntryHeader } from '../packs/payroll/service';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { PERIOD, TODAY, check, checkIdOf, giveSubmissionAccess, lineOf, runTransfer, statusOf, submissionWorld, versionOf, type SubmissionLogin, type SubmissionWorld } from './helpers/payroll-submission-config';

const messages = fillOrganisationCatalog(JSON.parse(readFileSync('messages/en.json', 'utf8')), ORGANISATION_NAME_DEFAULTS.en);
state.messages = messages;
/** The group's own word for a company (board 0364a272), here the default English one. */
const COMPANY_WORD = ORGANISATION_NAME_DEFAULTS.en['legalEntity.one'];

type Search = Record<string, string>;
const MINE = '/payroll/my-transaction-submission', REVIEW = '/payroll/transaction-submission', SETTINGS = '/payroll/setup/transaction-submission';
/** The page an address serves, drawn for `who`; a redirect or a 404 rejects with it. */
async function open(who: SessionContext, href: string): Promise<string> {
  state.session = who;
  const url = new URL(href, 'http://app.test'), searchParams = Promise.resolve(Object.fromEntries(url.searchParams) as Search);
  const id = url.pathname.split('/')[3] ?? '';
  const detail = { params: Promise.resolve({ submissionId: id }), searchParams };
  const page: Promise<ReactNode> = url.pathname === MINE ? MyPage({ searchParams }) : url.pathname === REVIEW ? ReviewPage({ searchParams }) : url.pathname === SETTINGS ? SettingsPage({ searchParams })
    : url.pathname === `${REVIEW}/review` ? OldReviewPage({ searchParams }) : url.pathname === `${REVIEW}/settings` ? OldSettingsPage({ searchParams })
      : url.pathname.startsWith(`${MINE}/`) ? MyDetailPage(detail) : ReviewDetailPage(detail);
  const errors: unknown[] = [];
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, { locale: 'en', timeZone: 'Asia/Kuala_Lumpur', messages: messages as never, children: await page }), { onError: (e) => void errors.push(e) });
  await stream.allReady;
  const html = await new Response(stream).text();
  expect(errors).toEqual([]);
  return html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<!--[\s\S]*?-->/g, '');
}
/** Where an address takes `who`, or 'page' when it serves one. Follows redirects, as a browser does. */
async function follow(who: SessionContext, href: string): Promise<{ at: string; html: string }> {
  for (let at = href, hops = 0; hops < 4; hops++) {
    try { return { at, html: await open(who, at) }; } catch (e) {
      const to = /^NEXT_REDIRECT:(.+)$/.exec((e as Error).message)?.[1];
      if (!to) throw e;
      at = to;
    }
  }
  throw new Error(`${href} never settles`);
}
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const headings = (html: string) => [...html.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => text(m[1])).filter(Boolean);
const section = (html: string, marker: string, tag: string) => new RegExp(`<${tag}[^>]*${marker}[^>]*>[\\s\\S]*?</${tag}>`).exec(html)?.[0] ?? '';
const bodyRows = (html: string) => [...(/<tbody[^>]*>([\s\S]*?)<\/tbody>/.exec(html)?.[1] ?? '').matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((r) => [...r[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => text(c[1])));
const options = (html: string, marker: string) => [...section(html, marker, 'select').matchAll(/<option[^>]*>([\s\S]*?)<\/option>/g)].map((m) => text(m[1]));
const form = (values: Record<string, string | File>) => { const f = new FormData(); for (const [k, v] of Object.entries(values)) f.set(k, v); return f; };

let w: SubmissionWorld;
let companyB: string, nameA: string, comm: string, bonus: string;
let adminA: SubmissionLogin, clerk: SubmissionLogin, master: SubmissionLogin, stranger: SubmissionLogin;
let worker: { id: string; code: string; name: string };

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  w = await submissionWorld();
  nameA = 'Fictional Alpha Sdn Bhd';
  await owner.client`update company set legal_name = ${nameA} where id = ${w.companyA}::uuid`;
  companyB = await w.company('Fictional Beta Sdn Bhd');
  await w.company('Fictional Gamma Sdn Bhd');
  comm = await w.payItem('TC_COMM');
  bonus = await w.payItem('TC_BONUS');
  adminA = await w.login('Fictional Administrator Alpha', 'hr_admin', { scope: w.companyA });
  clerk = await w.login('Fictional Clerk Two Companies');
  master = await w.login('Fictional Coordinator');
  stranger = await w.login('Fictional Stranger');
  worker = await w.employee('Fictional Worker Alpha');
});

/** Stored as a Master Person of every configuration and submission so far, as before 10690. */
async function wasMaster(who: SubmissionLogin): Promise<void> {
  await owner.client`insert into payroll_txn_submission_config_master (config_id, tenant_id, app_user_id) select id, tenant_id, ${who.userId}::uuid from payroll_txn_submission_config`;
  await owner.client`update payroll_txn_submission_config_use set masters = ${JSON.stringify([{ userId: who.userId, name: who.name }])}::text::jsonb`;
}

/** What the clerk chose at the top of Enter Transactions: company A under the configuration they have for it, and the month. */
const chose = async (over: Partial<EntryHeader> = {}): Promise<EntryHeader> => ({ configId: (await submissionAccess(clerk)).configs.find((c) => c.companyIds.includes(w.companyA))?.id ?? '',
  companyId: w.companyA, payPeriod: PERIOD, ...over });
/** The clerk's first row for that, saved as the page saves it: it starts the draft whose id is answered. */
async function started(line: ReturnType<typeof lineOf>, over: Partial<EntryHeader> = {}): Promise<string> {
  const header = await chose(over);
  state.session = clerk;
  const r = await submissionEditAction({ op: 'addLine', header, line }) as Extract<SubmissionActionResult, { ok: true }>;
  expect(r).toMatchObject({ ok: true, started: true, state: { rows: 1, employees: 1 } });
  return r.state!.id;
}

/** The clerk's submission of company A with one row, sent through the actions the screens call. */
async function sent(): Promise<{ id: string; reference: string }> {
  const id = await started(lineOf(worker.id, comm, '1234.50', { remarks: 'Fictional remark' }));
  expect(await submissionEditAction({ op: 'header', id, expectedVersion: await versionOf(id), payPeriod: PERIOD, description: 'Fictional private note' })).toMatchObject({ ok: true });
  expect(await submissionAttachmentAction(form({ id, file: new File([new TextEncoder().encode('%PDF-1.4\n% fictional\n')], 'fictional-file.pdf', { type: 'application/pdf' }) })))
    .toEqual({ ok: true, attachment: { id: expect.any(String), fileName: 'fictional-file.pdf' } });
  expect(await submissionEditAction({ op: 'submit', id, expectedVersion: await versionOf(id) })).toMatchObject({ ok: true });
  return { id, reference: (await getSubmission(clerk, id))!.reference };
}

describe('6e7d2d2f: from configuration to payroll, on the screens', () => {
  it('takes a commission from the administrator\'s setup to Individual Transaction', async () => {
    // 1. The administrator of both companies creates a configuration and finds it in the list.
    expect(text(await open(w.admin, SETTINGS))).toContain('No configurations yet.');
    const editor = await open(w.admin, `${SETTINGS}?config=new`);
    expect(text(editor)).toMatch(/A\. Configuration Information[\s\S]*B\. Master Employees[\s\S]*C\. Employee Eligibility[\s\S]*D\. Allowed Pay Items[\s\S]*E\. Monthly Cut-off Day/);
    expect([...editor.matchAll(/data-criteria-field="([^"]+)"/g)].map((m) => m[1])).toEqual(['employmentStatuses', 'employmentTypes', 'departmentIds', 'orgDivision', 'orgSection', 'workLocationIds', 'positionIds', 'gradeIds']);
    state.session = w.admin;
    expect(await submissionSettingsAction({ op: 'saveConfig', name: 'Fictional site commissions', active: true, masterEmployeeIds: [clerk.userId], companyIds: [w.companyA, companyB], componentIds: [comm], criteria: {},
      cutoffDay: '15', afterCutoff: 'late' })).toMatchObject({ ok: true, navigate: SETTINGS });
    const [{ n }] = await owner.client<{ n: number }[]>`select count(*)::int as n from employment where company_id in (${w.companyA}::uuid, ${companyB}::uuid) and terminated_on is null and hired_on < '2026-12-01'`;
    const listed = await open(w.admin, SETTINGS);
    expect(headings(section(listed, 'data-config-table', 'table'))).toEqual(['Configuration', 'Companies', 'Master Employees', 'Employees covered', 'Pay Items', 'Cut-off Day', 'Status', 'Action']);
    expect(bodyRows(section(listed, 'data-config-table', 'table'))[0]).toEqual(['Fictional site commissions', `${nameA} Fictional Beta Sdn Bhd`, clerk.name, `All employees of the companies ${n} employees today`, '1',
      '15 Accepted, marked Late', 'Active', 'Edit · Deactivate']);
    // The form opens again with what was saved.
    const [{ id: configId }] = await owner.client<{ id: string }[]>`select id from payroll_txn_submission_config`;
    const again = await open(w.admin, `${SETTINGS}?config=${configId}`);
    for (const saved of ['value="Fictional site commissions"', `${clerk.code} ${clerk.name}`, 'TC_COMM Fictional TC_COMM', nameA, 'Fictional Beta Sdn Bhd', 'value="15"']) expect(again, saved).toContain(saved);
    expect(text(listed)).toContain('Nobody is chosen, so every payroll administrator');

    // 2. The submitter with two companies has them, and only them, to choose from.
    const landing = await open(clerk, `${MINE}?month=${PERIOD}`);
    expect(text(section(landing, 'data-submission-tab="enter"', 'a'))).toBe('Enter Transactions');
    expect(text(section(landing, 'data-submission-tab="submissions"', 'a'))).toBe('My Submissions');
    expect(options(landing, 'data-entry-company')).toEqual(['Choose…', nameA, 'Fictional Beta Sdn Bhd']);
    // The only configuration is chosen already.
    expect(options(landing, 'data-entry-config')).toEqual(['Fictional site commissions']);
    expect(landing).not.toContain('Fictional Gamma');

    // 3. What was chosen offers the permitted Pay Item, and no other, and is no submission yet.
    const header = await chose({ configId });
    state.session = clerk;
    expect(await submissionLookupAction({ kind: 'entry', configId, companyId: w.companyA, payPeriod: PERIOD })).toMatchObject({ ok: true,
      entry: { monthOpen: true, draft: null, returned: null, payItems: [{ id: comm, code: 'TC_COMM' }] } });
    const entering = await open(clerk, `${MINE}?company=${w.companyA}&month=${PERIOD}`);
    expect(entering).toContain('data-row-editor="closed"');
    expect(section(entering, `data-employee="${worker.id}"`, 'button')).toContain(worker.name);
    expect(entering).not.toContain('data-open-draft');
    expect(await owner.client`select 1 from payroll_txn_submission`).toHaveLength(0);
    // The first saved row starts the draft, which the page then continues.
    state.session = clerk;
    const first = await submissionEditAction({ op: 'addLine', header, line: lineOf(worker.id, comm, '1234.50') }) as Extract<SubmissionActionResult, { ok: true }>;
    expect(first).toMatchObject({ ok: true, started: true, state: { rows: 1, employees: 1, total: '1234.50', employmentId: worker.id, lines: [{ lineNo: 1, payItemCode: 'TC_COMM', amount: '1234.50' }] } });
    const id = first.state!.id, navigate = `${MINE}/${id}`;
    const continued = await open(clerk, `${MINE}?company=${w.companyA}&month=${PERIOD}`);
    expect(continued).toContain(`data-open-draft="${id}"`);
    expect(text(section(continued, 'data-submission-total', 'p'))).toBe('This submission: 1 employee, 1 row, RM 1,234.50');
    const filled = await open(clerk, navigate);
    expect(filled).toContain('data-row-editor="closed"');
    expect(headings(section(filled, 'data-submission-lines', 'table')).slice(1)).toEqual(['#', 'Employee', 'Pay Item', 'Effective date', 'Input type', 'Quantity', 'Amount (RM)', 'Remark', 'Action']);
    expect(bodyRows(section(filled, 'data-submission-lines', 'table')).map((r) => r.slice(1, 9))).toEqual([['1', `${worker.code} ${worker.name}`, 'TC_COMM · Fictional TC_COMM', '10-Nov-2026', 'Amount', '—', '1,234.50', '—']]);
    // The row opens in place for a change.
    const [line] = (await getSubmission(clerk, id))!.lines;
    expect(await open(clerk, `${navigate}?edit=${line.id}`)).toContain('data-row-editor="edit"');
    state.session = clerk;
    expect(await submissionEditAction({ op: 'submit', id, expectedVersion: await versionOf(id) })).toMatchObject({ ok: true });
    const locked = await open(clerk, navigate);
    expect(locked).not.toContain('data-row-editor');
    expect(locked).toContain('data-view-only="submitted"');
    expect(locked).toContain('data-withdraw="sent"');
    // What was sent is not continued: the page is ready for a new submission of the same choices.
    expect(await open(clerk, `${MINE}?company=${w.companyA}&month=${PERIOD}`)).not.toContain('data-open-draft');
    expect(text(locked)).toContain('Submitted');

    // 4. HR sees it in the review list with every column of the plan, and confirms and transfers it.
    const queue = await open(adminA, REVIEW);
    expect(headings(queue)).toEqual(['Reference', COMPANY_WORD, 'Payroll month', 'Payroll cycle', 'Submitted by', 'Submitted', 'Employees', 'Rows', 'Keyed total', 'Status']);
    const [row] = bodyRows(queue);
    expect(row.slice(1, 5)).toEqual([nameA, PERIOD, 'Not chosen yet', clerk.name]);
    // Sent on the 20th; its configuration accepts what comes after the 15th and marks it.
    expect(row.slice(6)).toEqual(['1', '1', '1,234.50', 'Submitted Late']);
    const before = await open(adminA, `${REVIEW}/${id}`);
    expect(text(before)).toContain('Start review');
    expect(before).not.toContain('data-row-editor');
    state.session = adminA;
    for (const op of ['start', 'confirm'] as const) expect(await submissionReviewAction({ op, id, expectedVersion: await versionOf(id) })).toMatchObject({ ok: true });
    // Stage 2: checked before it is sent; the page shows what would happen, then the transfer is chosen.
    expect(text(await open(adminA, `${REVIEW}/${id}`))).toContain('Check before transfer');
    state.session = adminA;
    expect(await submissionReviewAction({ op: 'transfer', id, expectedVersion: await versionOf(id) })).toMatchObject({ ok: false });
    // The company has no payroll cycles: its regular payroll is the only choice, and stands there already.
    const checking = await submissionReviewAction({ op: 'check', id, expectedVersion: await versionOf(id), payrollCycleId: 'regular' }) as { ok: true; jobId: string };
    expect(text(await open(adminA, `${REVIEW}/${id}`))).toContain('Checking 0 of 1 rows');
    expect(await runTransfer(checking.jobId)).toMatchObject({ state: 'completed' });
    const checked = await open(adminA, `${REVIEW}/${id}`);
    expect(text(section(checked, 'data-check-summary', 'div'))).toContain('1 valid row (1,234.50).');
    expect(checked).toContain('data-transfer="all"');
    state.session = adminA;
    const started = await submissionReviewAction({ op: 'transfer', id, expectedVersion: await versionOf(id), checkId: checking.jobId }) as { ok: true; jobId: string };
    expect(started.ok).toBe(true);
    expect(await runTransfer(started.jobId)).toMatchObject({ state: 'completed' });
    const done = await open(adminA, `${REVIEW}/${id}`);
    expect(text(done)).toContain('Transferred');
    // Newest first, each with its date and time as DD-MMM-YYYY HH:MM.
    const history = text(section(done, 'data-submission-history', 'ul'));
    expect(history).toMatch(/\d{2}-[A-Z][a-z]{2}-\d{4} \d{2}:\d{2} · Transferred · Fictional Administrator Alpha[\s\S]*Submitted · Fictional Clerk Two Companies/);
    expect(history).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect((await w.txns(worker.id)).map((x) => [x.amount, x.component_id])).toEqual([['1234.50', comm]]);
    // Its submitter finds it in My Submissions and can only view it.
    const own = await open(clerk, `${MINE}?tab=submissions`);
    expect(headings(own)).toEqual(['Reference', 'Configuration', COMPANY_WORD, 'Payroll month', 'Rows', 'Submitted', 'Status', 'Action']);
    const [listedRow] = bodyRows(own);
    expect([listedRow[1], listedRow[3], listedRow[4], listedRow[7]]).toEqual(['Fictional site commissions', 'November 2026', '1', 'View']);
    const viewed = await open(clerk, navigate);
    expect(text(section(viewed, 'data-view-only="transferred"', 'div'))).toBe('HR has sent this submission to Individual Transaction. You can view it, but not change it.');
    expect(viewed).not.toMatch(/<button|<input|<select|data-submission-workspace|data-withdraw/);
    // It left the open list and is found under every status.
    expect(text(await open(adminA, REVIEW))).not.toContain('1,234.50');
    expect(text(await open(adminA, `${REVIEW}?status=all`))).toContain('1,234.50');
  }, 120_000);

  it('shows HR what a check found, transfers only the valid row when chosen, and closes the rest with a reason (stage 2)', async () => {
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Fictional sites' });
    const leaver = await w.employee('Fictional Worker Leaving');
    const { id, reference } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '1000.00'), lineOf(leaver.id, comm, '500.00', { txnDate: `${PERIOD}-25` })] });
    await wasMaster(master);
    await w.confirm(adminA, id);
    await owner.client`update employment set terminated_on = ${`${PERIOD}-15`}::date where id = ${leaver.id}::uuid`;
    const review = async (input: Omit<Parameters<typeof submissionReviewAction>[0], 'id' | 'expectedVersion'>) => { state.session = adminA; return submissionReviewAction({ ...input, id, expectedVersion: await versionOf(id) }); };
    const page = () => open(adminA, `${REVIEW}/${id}`);

    const confirmed = await page();
    expect(text(section(confirmed, 'data-transfer-panel', 'div'))).toContain('Send to Individual Transaction');
    expect(confirmed).toContain('data-transfer="off"');
    // A confirmed submission can still go back; the button needs a reason first.
    expect(confirmed).toContain('data-return');
    const checking = await review({ op: 'check' }) as { ok: true; jobId: string };
    expect(await runTransfer(checking.jobId)).toMatchObject({ state: 'completed' });

    // 1. What would happen: the counts and amounts, why a row cannot go, and that nothing was sent.
    const checked = await page();
    const facts = text(section(checked, 'data-check-facts', 'dl'));
    for (const fact of [`${COMPANY_WORD} ${nameA}`, `Payroll month ${PERIOD}`, 'Payroll cycle Regular payroll', 'Employees 2', 'Rows 2', 'Total 1,500.00']) expect(facts, fact).toContain(fact);
    const summary = text(section(checked, 'data-check-summary', 'div'));
    expect(summary).toContain('1 valid row (1,000.00). 1 row with a problem (500.00). Nothing is sent until you choose. Payroll is not processed automatically.');
    expect(summary).toContain("After the employee's last day: 1");
    expect(text(checked)).toContain('Transfer the 1 valid row');
    expect(checked).toContain('data-transfer="valid"');
    expect(text(checked)).toMatch(/Checked by Fictional Administrator Alpha, \d{2}-[A-Z][a-z]{2}-\d{4} \d{2}:\d{2}/);
    expect(checked).toContain('data-line-check="valid"');
    expect(checked).toContain('data-line-check="afterLastDay"');
    // The submitter's page says nothing of the check.
    const theirs = await open(clerk, `${MINE}/${id}`);
    for (const hidden of ['data-check-summary', 'data-line-check="valid"', 'data-transfer-panel', 'data-sent-under']) expect(theirs, hidden).not.toContain(hidden);

    // The check's own records hold nothing for the submitter, nor for someone who was a Master Person.
    for (const table of ['payroll_txn_submission_check', 'payroll_txn_submission_check_line', 'payroll_txn_submission_line']) {
      const read = (who: SessionContext) => withTenant(who, (tx) => tx.execute(sql`select 1 from ${sql.identifier(table)}`));
      expect(await read(master), table).toHaveLength(0);
      if (table !== 'payroll_txn_submission_line') expect(await read(clerk), table).toHaveLength(0);
      expect((await read(adminA)).length, table).toBeGreaterThan(0);
    }

    // 2. Every row was not chosen for them: the plain transfer is refused, the valid rows go when HR says so.
    expect(await review({ op: 'transfer', checkId: checking.jobId })).toMatchObject({ ok: false, code: 'checkInvalid' });
    const started = await review({ op: 'transfer', checkId: checking.jobId, validOnly: true }) as { ok: true; jobId: string };
    expect(text(await page())).toContain('The transfer is running.');
    expect(await runTransfer(started.jobId)).toMatchObject({ state: 'completed' });
    const partly = await page();
    expect(text(partly)).toContain('Partly transferred');
    expect(partly).toContain('data-close-rest');
    expect(partly).not.toContain('data-return');

    // 3. The rest is closed: the page is finished, the list no longer waits for HR, and everyone sees the reason.
    expect(await review({ op: 'closeRest' })).toMatchObject({ ok: false, code: 'reasonRequired' });
    expect(await review({ op: 'closeRest', reason: 'Fictional: paid by cheque' })).toMatchObject({ ok: true });
    const ended = await page();
    expect(text(ended)).toContain('Remaining rows closed');
    expect(text(ended)).toContain('Closed: Fictional: paid by cheque');
    for (const gone of ['data-transfer-panel', 'data-close-rest', 'data-check="']) expect(ended, gone).not.toContain(gone);
    expect(text(section(ended, 'data-sent-under', 'section'))).toContain('Fictional sites');
    expect(text(section(ended, 'data-sent-under', 'section'))).toContain(`Master Persons: ${master.name}`);
    expect(text(await open(clerk, `${MINE}/${id}`))).toContain('Closed: Fictional: paid by cheque');
    expect(text(await open(adminA, REVIEW))).not.toContain(reference);
    expect(await open(adminA, `${REVIEW}?status=all`)).toContain('data-rest-closed');

    // 4. Individual Transaction names the submission the row came from, for its link.
    state.session = adminA;
    const panel = await fetchEmployeeTxnPanelAction({ employmentId: worker.id, companyId: w.companyA, payPeriod: PERIOD });
    expect(panel.rows.map((r) => [r.amount, r.source, r.submission])).toEqual([['1000.00', 'submission', { id, reference }]]);
  }, 120_000);

  it('shows HR both amounts of a row typed differently from what Payroll calculates, and the submitter only the reason (stage 2)', async () => {
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm] });
    // Paid RM120.00 a day: 3 days are RM360.00, and RM300.00 was typed.
    await owner.db.insert(schema.compensation).values({ tenantId: w.base.tenantId, employmentId: worker.id, basicSalary: '3120.00', payMode: 'daily', rateAmount: '120.00', validFrom: '2024-01-01' });
    const other = await w.employee('Fictional Worker Beta');
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '300.00', { unit: 'days', quantity: '3' }), lineOf(other.id, comm, '10.00')] });
    await w.confirm(adminA, id);
    const why = 'The amount entered is not the amount calculated for this row';
    const { jobId } = await check(adminA, id);
    const [row] = bodyRows(await open(adminA, `${REVIEW}/${id}`));
    expect(row.join(' | ')).toContain('300.00 Calculated: 360.00');
    expect(row.join(' | ')).toContain(why);
    state.session = adminA;
    const started = await submissionReviewAction({ op: 'transfer', id, expectedVersion: await versionOf(id), checkId: jobId, validOnly: true }) as { ok: true; jobId: string };
    await runTransfer(started.jobId);
    const theirs = await open(clerk, `${MINE}/${id}`);
    expect(text(theirs)).toContain(why);
    expect(text(theirs)).toContain('300.00');
    expect(theirs).not.toContain('360.00');

    // A transaction HR deletes later is not called transferred any more, on either page.
    const [{ id: txnId }] = await w.txns(other.id);
    for (const html of [await open(adminA, `${REVIEW}/${id}`), theirs]) expect(html).not.toContain('data-line-removed');
    await deleteIndividualTxn(adminA, { id: txnId });
    for (const html of [await open(adminA, `${REVIEW}/${id}`), await open(clerk, `${MINE}/${id}`)]) expect(text(html)).toContain('Removed from Individual Transaction');
  });

  it('offers to record a transfer that wrote every row but stopped before saying so (stage 2)', async () => {
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm] });
    const gone = await w.login('Fictional Administrator Leaving', 'hr_admin');
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '10.00')] });
    await w.confirm(gone, id);
    const { jobId: checkId } = await check(gone, id);
    const { jobId } = await startSubmissionTransfer(gone, { id, expectedVersion: await versionOf(id), checkId });
    const [job] = await owner.client`select * from bulk_job where id = ${jobId}::uuid`;
    const [line] = (await getSubmission(gone, id))!.lines;
    await withTenant(gone, (tx) => payrollTxnSubmissionTransferJobHandler.applyStepTx!(tx, gone, job as never, { payload: { lineId: line.id } } as never, new Map()));
    await owner.client`delete from role_assignment where app_user_id = ${gone.userId}::uuid`;
    await runTransfer(jobId);
    // The payroll was closed meanwhile: recording what happened needs no open payroll.
    await w.run({ status: 'closed' });
    const page = await open(adminA, `${REVIEW}/${id}`);
    expect(text(page)).toContain('Every row is in Individual Transaction, but the transfer stopped before its result was recorded.');
    expect(/<button[^>]*data-check="record"[^>]*>/.exec(page)?.[0]).not.toContain('disabled=""');
    for (const button of ['data-return', 'data-close-rest', 'data-transfer="']) expect(page, button).not.toContain(button);
    state.session = adminA;
    expect(await submissionReviewAction({ op: 'check', id, expectedVersion: await versionOf(id) })).toMatchObject({ ok: true });
    expect(await statusOf(id)).toBe('transferred');
    expect(await open(adminA, `${REVIEW}/${id}`)).not.toContain('data-transfer-panel');
  });

  it('shows someone who was a Master Person nothing any more (aa66fa72)', async () => {
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Fictional sites' });
    await wasMaster(master);
    const x = await sent();
    const list = await open(master, MINE);
    expect(text(list)).toContain(text(messages.payroll.transactionSubmission.noAccess));
    for (const hidden of [x.reference, clerk.name, 'data-submission-id', 'data-submission-tab', 'data-enter-transactions']) expect(list, hidden).not.toContain(hidden);
    for (const href of [`${MINE}/${x.id}`, `${REVIEW}/${x.id}`]) await expect(open(master, href), href).rejects.toThrow('NEXT_NOT_FOUND');
    // Not a submitter, not HR: the review list and settings hold nothing for them.
    const review = await follow(master, REVIEW);
    expect(review.at).toBe(REVIEW);
    expect(text(review.html)).toContain(text(messages.payroll.transactionSubmission.noReviewAccess));
    expect(review.html).not.toContain(x.reference);
    expect(text(await open(master, SETTINGS))).toContain('Only payroll administrators change these settings.');
  });

  it('lets a submitter with two configurations for one company choose, and offers what the chosen one gives (aa66fa72)', async () => {
    const one = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Fictional one' });
    const two = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA, companyB], componentIds: [bonus], name: 'Fictional two', cutoffDay: 15, afterCutoff: 'refuse' });
    // Which one is never guessed, by the page or by the server; the companies are those of the one that is chosen.
    const entering = await open(clerk, `${MINE}?month=${PERIOD}`);
    expect(options(entering, 'data-entry-config')).toEqual(['Choose…', 'Fictional one', 'Fictional two']);
    expect(options(entering, 'data-entry-company')).toEqual(['Choose…']);
    expect(options(await open(clerk, `${MINE}?month=${PERIOD}&config=${one.id}`), 'data-entry-company')).toEqual([nameA]);
    expect(options(await open(clerk, `${MINE}?month=${PERIOD}&config=${two.id}`), 'data-entry-company')).toEqual(['Choose…', nameA, 'Fictional Beta Sdn Bhd']);
    state.session = clerk;
    expect(await submissionEditAction({ op: 'addLine', header: await chose({ configId: '' }), line: lineOf(worker.id, bonus, '5.00') })).toMatchObject({ ok: false, code: 'invalid' });
    // November's cut-off day is long over, so the page starts nothing for that one and says until when it could.
    const late = await open(clerk, `${MINE}?month=${PERIOD}&config=${two.id}&company=${w.companyA}`);
    expect(late).toContain('data-cutoff-passed');
    expect(/<button[^>]*data-add-row[^>]*>/.exec(late)?.[0]).toContain('disabled=""');
    const id = await started(lineOf(worker.id, bonus, '5.00'), { configId: two.id }), address = `${MINE}/${id}`;
    const draft = await open(clerk, address);
    expect(draft).toContain('TC_BONUS');
    expect(draft).not.toContain('TC_COMM');
    const chosen = section(draft, 'data-header-config', 'select');
    expect(/<option value="([^"]*)" selected="">/.exec(chosen)?.[1]).toBe(two.id);
    expect(chosen).toContain(one.id);
    // November's cut-off day is long over: the page says so, and Submit is off (the server refuses it too).
    expect(draft).toContain('data-cutoff-passed');
    expect(text(draft)).toContain('15-Nov-2026');
    state.session = clerk;
    expect(await submissionEditAction({ op: 'submit', id, expectedVersion: await versionOf(id) })).toMatchObject({ ok: false, code: 'cutoffPassed', cutoffOn: '2026-11-15' });
    // Moved to the other configuration, its Pay Item is not one of that one's: named, and still not sent.
    expect(await submissionEditAction({ op: 'header', id, expectedVersion: await versionOf(id), configId: one.id, payPeriod: PERIOD, description: '' })).toMatchObject({ ok: true });
    const moved = await open(clerk, address);
    expect(moved).not.toContain('data-cutoff-passed');
    expect(text(section(moved, 'data-blocked-pay-items', 'div'))).toContain('TC_BONUS');
    state.session = clerk;
    expect(await submissionEditAction({ op: 'submit', id, expectedVersion: await versionOf(id) })).toMatchObject({ ok: false, code: 'lines', rows: [{ lineNo: 1, employeeCode: worker.code, problems: ['payItem'] }] });
    expect(await statusOf(id)).toBe('draft');
  });

  it('names an employee who is no longer covered, and sends the rest once the row is removed (aa66fa72)', async () => {
    const stays = await w.employee('Fictional Worker Staying');
    for (const e of [worker, stays]) await owner.db.insert(schema.assignment).values({ tenantId: w.base.tenantId, employmentId: e.id, departmentId: w.base.deptA, employmentType: 'full_time', validFrom: '2024-01-01' });
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], criteria: { departmentIds: [w.base.deptA] }, name: 'Fictional department' });
    const id = await started(lineOf(worker.id, comm, '5.00')), navigate = `${MINE}/${id}`;
    expect(await submissionEditAction({ op: 'addLine', id, expectedVersion: await versionOf(id), line: lineOf(stays.id, comm, '5.00') })).toMatchObject({ ok: true });
    expect(await open(clerk, navigate)).not.toContain('data-blocked-employees');
    await owner.client`update assignment set department_id = ${w.base.deptB}::uuid where employment_id = ${worker.id}::uuid`;
    expect(text(section(await open(clerk, navigate), 'data-blocked-employees', 'div'))).toContain(`${worker.code} ${worker.name}`);
    state.session = clerk;
    expect(await submissionEditAction({ op: 'submit', id, expectedVersion: await versionOf(id) })).toMatchObject({ ok: false, code: 'lines',
      rows: [{ lineNo: 1, employeeCode: worker.code, employeeName: worker.name, problems: ['notEligible'] }] });
    const [gone] = (await getSubmission(clerk, id))!.lines;
    expect(await submissionEditAction({ op: 'removeLines', id, expectedVersion: await versionOf(id), lineIds: [gone.id] })).toMatchObject({ ok: true });
    expect(await open(clerk, navigate)).not.toContain('data-blocked-employees');
    state.session = clerk;
    expect(await submissionEditAction({ op: 'submit', id, expectedVersion: await versionOf(id) })).toMatchObject({ ok: true });
  });

  it('keeps a configuration that holds another company read-only, with a count and no name', async () => {
    const { id } = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA, companyB], componentIds: [comm], name: 'Fictional shared sites' });
    const list = await open(adminA, SETTINGS), page = await open(adminA, `${SETTINGS}?config=${id}`);
    expect(text(list)).toContain('Includes 1 other');
    expect(text(page)).toContain('so you can read it but not change it');
    expect(list).not.toContain('data-config-toggle');
    for (const html of [list, page]) expect(html).not.toContain('Fictional Beta');
    // An administrator of the other company alone does not find a configuration of company A.
    const own = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Fictional sites of Alpha' });
    const adminB = await w.login('Fictional Administrator Beta', 'hr_admin', { companyId: companyB, scope: companyB });
    expect(await open(adminB, SETTINGS)).not.toContain('Fictional sites of Alpha');
    await expect(open(adminB, `${SETTINGS}?config=${own.id}`)).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('keeps the page readable after the access ends and says why nothing can be sent', async () => {
    const access = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm] });
    const x = await sent();
    const navigate = `${MINE}/${await started(lineOf(worker.id, comm, '5.00'))}`;
    await setSubmissionConfigActive(w.admin, { id: access.id, expectedVersion: access.version, active: false });
    const list = await open(clerk, MINE);
    expect(list).toContain('data-submit-access-ended');
    expect(list).toContain(x.reference);
    expect(list).not.toContain('data-submission-tab="enter"');
    const draft = await open(clerk, navigate);
    expect(draft).toContain('data-access-ended');
    expect(draft).not.toContain('data-row-editor');
    expect(await open(adminA, `${REVIEW}/${x.id}`)).toContain('data-access-ended');
    // Returned to someone who can no longer correct it: HR can reject it, and do nothing else with it.
    expect(await open(adminA, `${REVIEW}/${x.id}`)).not.toContain('data-reject');
    state.session = adminA;
    await submissionReviewAction({ op: 'start', id: x.id, expectedVersion: await versionOf(x.id) });
    expect(await submissionReviewAction({ op: 'return', id: x.id, expectedVersion: await versionOf(x.id), reason: 'Fictional' })).toMatchObject({ ok: true });
    const returned = await open(adminA, `${REVIEW}/${x.id}`);
    expect(returned).toContain('data-reject');
    expect(returned).toContain('reject it with a reason so that someone else can key it again');
    expect(returned).not.toMatch(/data-transfer-panel|>Confirm<|>Return for correction</);
    expect(await submissionReviewAction({ op: 'reject', id: x.id, expectedVersion: await versionOf(x.id), reason: 'Fictional: keyed again' })).toMatchObject({ ok: true });
    expect(await open(adminA, `${REVIEW}/${x.id}`)).not.toContain('data-review-panel');
  });

  it('shows a closed payroll to the submitter and to HR, with the reporter\'s message', async () => {
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm] });
    const x = await sent();
    await w.run({ status: 'closed' });
    const message = 'This payroll period has already been closed. Transaction submission is not allowed for this payroll period. Please contact the Payroll Administrator.';
    for (const [who, base] of [[clerk, MINE], [adminA, REVIEW]] as const) expect(text(await open(who, `${base}/${x.id}`))).toContain(message);
    state.session = clerk;
    expect(await submissionEditAction({ op: 'addLine', header: await chose(), line: lineOf(worker.id, comm, '5.00') })).toMatchObject({ ok: false, code: 'periodClosed' });
    const entering = await open(clerk, `${MINE}?month=${PERIOD}`);
    expect(text(section(entering, 'data-entry-status', 'div'))).toContain(message);
    expect(/<button[^>]*data-add-row[^>]*>/.exec(entering)?.[0]).toContain('disabled=""');
  });

  it('gives HR the company\'s payroll cycles to choose from, and the submitter none of them (c464e05a)', async () => {
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm] });
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '5.00')] });
    await w.confirm(adminA, id);
    const page = () => open(adminA, `${REVIEW}/${id}`), offered = async () => options(await page(), 'data-cycle-select');
    // No cycles at all: the regular payroll is the only one, and is filled in.
    expect(await offered()).toEqual(['Regular payroll (Open)']);
    expect(/<button[^>]*data-check="check"[^>]*>/.exec(await page())?.[0]).not.toContain('disabled=""');
    // Several: nothing is filled in, and nothing can be checked before one is chosen.
    const commission = await w.cycle('Fictional Commission', 'bonus');
    expect(await offered()).toEqual(['Choose…', 'Regular payroll (Open)', 'Fictional Commission (Open)']);
    const undecided = await page();
    expect(/<button[^>]*data-check="check"[^>]*>/.exec(undecided)?.[0]).toContain('disabled=""');
    expect(undecided).toContain('data-transfer="off"');
    expect(text(undecided)).toContain(`Payroll month ${PERIOD} · Payroll cycle: Not chosen yet · submitted by ${clerk.name}`);
    await w.cycle('Fictional Monthly', 'regular');
    expect((await offered()).slice(1).sort()).toEqual(['Fictional Commission (Open)', 'Fictional Monthly (Open)']);
    // A closed one is shown and cannot be chosen.
    await w.run({ status: 'closed', runType: 'bonus', cycleId: commission });
    expect(section(await page(), 'data-cycle-select', 'select')).toMatch(/<option[^>]*disabled=""[^>]*>Fictional Commission \(Closed\)<\/option>/);
    for (const href of [`${MINE}?month=${PERIOD}`, `${MINE}?tab=submissions`, `${MINE}/${id}`]) expect(text(await open(clerk, href)), href).not.toMatch(/payroll cycle|Regular payroll|Fictional Commission|Fictional Monthly|Not chosen yet/i);
  });

  it('management submits, HR confirms, chooses the payroll cycle, checks and sends, and Individual Transaction shows that cycle (c464e05a)', async () => {
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm] });
    const commission = await w.cycle('Fictional Commission', 'bonus');
    await w.cycle('Fictional Monthly', 'regular');
    // The entry page asks for the configuration, the company and the month, and for nothing else.
    const entering = await open(clerk, `${MINE}?month=${PERIOD}`);
    expect(entering).toContain('data-entry-header');
    expect(entering).not.toMatch(/data-entry-cycle|Payroll cycle/i);
    const { id, reference } = await sent();
    state.session = adminA;
    for (const op of ['start', 'confirm'] as const) expect(await submissionReviewAction({ op, id, expectedVersion: await versionOf(id) }), op).toMatchObject({ ok: true });
    // Nothing goes on before the choice, whatever is sent.
    expect(await submissionReviewAction({ op: 'check', id, expectedVersion: await versionOf(id) })).toMatchObject({ ok: false, code: 'cycleRequired' });
    expect(await submissionReviewAction({ op: 'transfer', id, expectedVersion: await versionOf(id), checkId: commission })).toMatchObject({ ok: false, code: 'cycleRequired' });
    const checking = await submissionReviewAction({ op: 'check', id, expectedVersion: await versionOf(id), payrollCycleId: commission }) as { ok: true; jobId: string };
    expect(await runTransfer(checking.jobId)).toMatchObject({ state: 'completed' });
    const checked = await open(adminA, `${REVIEW}/${id}`);
    expect(/<option[^>]*selected=""[^>]*>([^<]*)/.exec(section(checked, 'data-cycle-select', 'select'))?.[1]).toBe('Fictional Commission (Open)');
    expect(text(section(checked, 'data-check-facts', 'dl'))).toContain('Fictional Commission');
    state.session = adminA;
    const sending = await submissionReviewAction({ op: 'transfer', id, expectedVersion: await versionOf(id), checkId: await checkIdOf(id) }) as { ok: true; jobId: string };
    expect(await runTransfer(sending.jobId)).toMatchObject({ state: 'completed' });
    // Its details in Individual Transaction name the payroll cycle HR chose, and the submission.
    const panel = await fetchEmployeeTxnPanelAction({ employmentId: worker.id, companyId: w.companyA, payPeriod: PERIOD });
    expect(panel.rows.map((r) => [r.amount, r.intendedCycleName, r.submission])).toEqual([['1234.50', 'Fictional Commission', { id, reference }]]);
    expect(await open(clerk, `${MINE}/${id}`)).not.toMatch(/Fictional Commission|Fictional Monthly/);
  }, 120_000);

  it('finds the submissions without a payroll cycle, and tells its history once HR chose one (c464e05a)', async () => {
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm] });
    const commission = await w.cycle('Fictional Commission', 'bonus');
    await w.cycle('Fictional Monthly', 'regular');
    const undecided = await w.send(clerk, { lines: [lineOf(worker.id, comm, '5.00')] }), decided = await w.send(clerk, { lines: [lineOf(worker.id, comm, '6.00')] });
    await w.confirm(adminA, decided.id);
    await check(adminA, decided.id, commission);
    const listed = async (query: string) => bodyRows(await open(adminA, `${REVIEW}?${query}`)).map((r) => [r[0].split(' ')[0], r[3]]);
    const queue = await open(adminA, REVIEW);
    expect(options(queue, 'name="cycle"').slice(0, 2)).toEqual(['All cycles', 'Not chosen yet']);
    expect(await listed('')).toEqual([[decided.reference, 'Fictional Commission'], [undecided.reference, 'Not chosen yet']]);
    expect(await listed('cycle=none')).toEqual([[undecided.reference, 'Not chosen yet']]);
    expect(await listed('cycle=Fictional+Commission')).toEqual([[decided.reference, 'Fictional Commission']]);
    const page = await open(adminA, `${REVIEW}/${decided.id}`);
    expect(text(page)).toContain('Payroll cycle: Fictional Commission');
    expect(text(section(page, 'data-submission-history', 'ul'))).toContain('Payroll cycle chosen: Fictional Commission · Fictional Administrator Alpha');
    expect(await open(clerk, `${MINE}/${decided.id}`)).not.toContain('Fictional Commission');
  });

  it('tells a reviewer who sent it, or whose pay is in it, that someone else reviews it', async () => {
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm] });
    const x = await sent();
    const paid = await w.login('Fictional Administrator Paid', 'hr_admin', { scope: w.companyA });
    await owner.client.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update payroll_txn_submission_line set employment_id = ${paid.employmentId}::uuid where submission_id = ${x.id}::uuid`; });
    const refused = await open(paid, `${REVIEW}/${x.id}`);
    expect(refused).toContain('data-review-refused');
    expect(text(refused)).not.toContain('Start review');
    expect(await open(adminA, `${REVIEW}/${x.id}`)).not.toContain('data-review-refused');
    // The submitter's other login administers payroll: it reads the submission, is told why, and has no review button.
    const again = await open(await w.secondLogin(clerk, 'hr_admin', w.companyA), `${REVIEW}/${x.id}`);
    expect(text(again)).toContain('You sent this submission, so another payroll administrator must review it.');
    expect(text(again)).not.toContain('Start review');
    // An administrator who is also a submitter opens their own on the submitter's page, without a review button.
    await giveSubmissionAccess(w.admin, { appUserId: adminA.userId, companyIds: [w.companyA], componentIds: [comm] });
    const own = await w.send(adminA, { lines: [lineOf(worker.id, comm, '5.00')] });
    const landed = await follow(adminA, `${REVIEW}/${own.id}`);
    expect(landed.at).toBe(`${MINE}/${own.id}`);
    expect(landed.html).toContain('data-own-submission');
    expect(text(landed.html)).not.toContain('Start review');
  });
});

describe('6e7d2d2f: addresses and notices from before plan revision 2', () => {
  it('open the reader\'s own view', async () => {
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm] });
    const x = await sent();
    await wasMaster(master);
    const [line] = (await getSubmission(clerk, x.id))!.lines;
    const cases: [string, SessionContext, string, string][] = [
      ['the landing page, a submitter', clerk, REVIEW, MINE],
      ['the landing page, HR', adminA, REVIEW, REVIEW],
      ['the review list, HR', adminA, `${REVIEW}/review`, REVIEW],
      ['the review list with its filters, HR', adminA, `${REVIEW}/review?status=submitted&month=${PERIOD}`, `${REVIEW}?status=submitted&month=${PERIOD}`],
      ['the review list, a submitter', clerk, `${REVIEW}/review`, MINE],
      ['a submission, HR', adminA, `${REVIEW}/${x.id}`, `${REVIEW}/${x.id}`],
      ['a submission, its submitter', clerk, `${REVIEW}/${x.id}`, `${MINE}/${x.id}`],
      ['the submitter\'s address, HR', adminA, `${MINE}/${x.id}`, `${REVIEW}/${x.id}`],
      ['a row, HR', adminA, `${REVIEW}/review?line=${line.id}`, `${REVIEW}/${x.id}`],
      ['the settings, HR', adminA, `${REVIEW}/settings`, SETTINGS],
      ['one company\'s settings, HR', adminA, `${REVIEW}/settings?company=${w.companyA}`, `${SETTINGS}?company=${w.companyA}`],
    ];
    for (const [label, who, from, to] of cases) expect((await follow(who, from)).at, label).toBe(to);
    expect((await follow(clerk, `${REVIEW}/${x.id}`)).html).toContain(x.reference);
    for (const href of [`${REVIEW}/${x.id}`, `${MINE}/${x.id}`]) for (const who of [stranger, master]) await expect(open(who, href), href).rejects.toThrow('NEXT_NOT_FOUND');
    expect(text(await open(stranger, MINE))).toContain(text(messages.payroll.transactionSubmission.noAccess));
    expect(text((await follow(stranger, REVIEW)).html)).not.toContain(x.reference);
  });
});

describe('6e7d2d2f: forged calls', () => {
  it('refuses every action to someone without the access, and to everyone when the module is off', async () => {
    const { id: configId, version } = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm] });
    const x = await sent();
    const expectedVersion = await versionOf(x.id);
    const forged = { name: 'Forged', active: true, masterEmployeeIds: [stranger.userId], companyIds: [w.companyA], componentIds: [bonus], criteria: {}, cutoffDay: 1, afterCutoff: 'late' as const };
    const header = await chose({ configId }), lineId = (await getSubmission(clerk, x.id))!.lines[0].id, csvText = `Employee ID,Pay Item,Effective Date,Amount\n${worker.code},TC_COMM,${PERIOD}-10,1.00`;
    const calls: [string, () => Promise<unknown>][] = [
      ['first row', () => submissionEditAction({ op: 'addLine', header, line: lineOf(worker.id, comm, '1.00') })],
      ['first file', () => submissionEditAction({ op: 'import', header, csvText })],
      ['entry', () => submissionLookupAction({ kind: 'entry', configId, companyId: w.companyA, payPeriod: PERIOD })],
      ['rows', () => submissionLookupAction({ kind: 'rows', id: x.id, employmentId: worker.id })],
      ['employee list', () => submissionLookupAction({ kind: 'employees', configId, companyId: w.companyA, payPeriod: PERIOD, submissionId: x.id })],
      ['employees', () => submissionLookupAction({ kind: 'employees', configId, companyId: w.companyA, payPeriod: PERIOD, term: 'Fictional' })],
      ['month', () => submissionLookupAction({ kind: 'month', companyId: w.companyA, payPeriod: PERIOD })],
      ['people', () => submissionLookupAction({ kind: 'people', term: 'Fictional' })],
      ['addLine', () => submissionEditAction({ op: 'addLine', id: x.id, expectedVersion, line: lineOf(worker.id, comm, '1.00') })],
      ['updateLine', () => submissionEditAction({ op: 'updateLine', id: x.id, expectedVersion, lineId, line: lineOf(worker.id, comm, '1.00') })],
      ['removeLines', () => submissionEditAction({ op: 'removeLines', id: x.id, expectedVersion, lineIds: [lineId] })],
      ['import', () => submissionEditAction({ op: 'import', id: x.id, expectedVersion, csvText })],
      ['submit', () => submissionEditAction({ op: 'submit', id: x.id, expectedVersion })],
      ['header', () => submissionEditAction({ op: 'header', id: x.id, expectedVersion, payPeriod: '2026-12', description: '' })],
      ['withdraw', () => submissionEditAction({ op: 'withdraw', id: x.id, expectedVersion })],
      ['attach', () => submissionAttachmentAction(form({ id: x.id, file: new File([new TextEncoder().encode('%PDF-1.4\n')], 'forged.pdf', { type: 'application/pdf' }) }))],
      ...(['start', 'return', 'reject', 'confirm', 'check', 'transfer', 'closeRest'] as const).map((op): [string, () => Promise<unknown>] => [op, () => submissionReviewAction({ op, id: x.id, expectedVersion, reason: 'Forged' })]),
      ['saveConfig', () => submissionSettingsAction({ op: 'saveConfig', ...forged })],
      ['saveConfig of another', () => submissionSettingsAction({ op: 'saveConfig', id: configId, expectedVersion: version, ...forged })],
      ['setConfigActive', () => submissionSettingsAction({ op: 'setConfigActive', id: configId, expectedVersion: version, active: false })],
      ['deleteConfig', () => submissionSettingsAction({ op: 'deleteConfig', id: configId, expectedVersion: version })],
      ['addReviewer', () => submissionSettingsAction({ op: 'addReviewer', companyId: w.companyA, appUserId: stranger.userId })],
      ['eligible', () => submissionLookupAction({ kind: 'eligible', companyIds: [w.companyA], criteria: {} })],
    ];
    const world = async () => (await owner.client`select (select count(*)::int from payroll_txn_submission) as submissions, (select count(*)::int from payroll_txn_submission_line) as lines,
      (select count(*)::int from payroll_txn_submission_attachment) as files, (select count(*)::int from payroll_txn_submission_reviewer) as reviewers, (select count(*)::int from payroll_txn_submission_setting) as settings,
      (select count(*)::int from bulk_job) as jobs, (select jsonb_agg(to_jsonb(c) order by c.id) from payroll_txn_submission_config c) as configs, (select jsonb_agg(to_jsonb(g) order by g.id) from payroll_txn_submitter_grant g) as grants`)[0];
    const before = JSON.stringify(await world());
    // Nothing is given away: a refusal, an empty search, or no payroll state at all.
    const givesNothing = (r: unknown) => {
      const o = r as { ok?: boolean; employees?: unknown[]; people?: unknown[]; monthOpen?: unknown; eligible?: { count: number }; entry?: unknown; state?: unknown };
      return o.ok === false || (o.ok === true && !(o.employees?.length || o.people?.length || o.monthOpen != null || o.eligible?.count || o.entry || o.state));
    };
    for (const [label, call] of calls) { state.session = stranger; const r = await call(); expect(givesNothing(r), `${label}: ${JSON.stringify(r)}`).toBe(true); }
    // The submitter takes no review or settings action either.
    for (const [label, call] of calls.slice(calls.findIndex(([label]) => label === 'start'))) { state.session = clerk; const r = await call(); expect(givesNothing(r), `submitter ${label}: ${JSON.stringify(r)}`).toBe(true); }
    const off = (s: SubmissionLogin | SessionContext) => ({ ...s, entitlements: { ...s.entitlements!, enabledModules: s.entitlements!.enabledModules.filter((m) => m !== 'payroll') } }) as SessionContext;
    for (const who of [off(clerk), off(w.admin)]) for (const [label, call] of calls) { state.session = who; const r = await call(); expect(givesNothing(r), `module off ${label}`).toBe(true); }
    expect(JSON.stringify(await world())).toBe(before);
    expect(await statusOf(x.id)).toBe('submitted');
  });

  it('refuses a row for a company or Pay Item outside the pairs, posted straight to the action', async () => {
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm] });
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [companyB], componentIds: [bonus] });
    const elsewhere = await w.employee('Fictional Worker Beta', companyB);
    // As a first row neither starts a submission, and a company outside the configuration is refused as if there were none.
    state.session = clerk;
    for (const line of [lineOf(worker.id, bonus, '1.00'), lineOf(elsewhere.id, comm, '1.00')]) expect(await submissionEditAction({ op: 'addLine', header: await chose(), line })).toMatchObject({ ok: false, code: 'lines' });
    expect(await submissionEditAction({ op: 'addLine', header: await chose({ companyId: companyB }), line: lineOf(elsewhere.id, comm, '1.00') })).toMatchObject({ ok: false, code: 'forbidden' });
    expect(await owner.client`select 1 from payroll_txn_submission`).toHaveLength(0);
    const { id } = await createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY });
    expect(await submissionEditAction({ op: 'addLine', id, expectedVersion: await versionOf(id), line: lineOf(worker.id, bonus, '1.00') })).toMatchObject({ ok: false, code: 'lines' });
    expect(await submissionEditAction({ op: 'addLine', id, expectedVersion: await versionOf(id), line: lineOf(elsewhere.id, comm, '1.00') })).toMatchObject({ ok: false, code: 'lines' });
    expect((await getSubmission(clerk, id))!.lines).toHaveLength(0);
    // The control: the permitted pair is taken.
    await addSubmissionLine(clerk, { id, expectedVersion: await versionOf(id), line: lineOf(worker.id, comm, '1.00') });
    expect((await getSubmission(clerk, id))!.lines).toHaveLength(1);
  });
});

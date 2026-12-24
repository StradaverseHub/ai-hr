/** Board aa66fa72, stage 2 — Payroll > Management Transaction Submission: entering transactions, My Submissions and one
 * submission, in a real browser with the app's own styles, on a desktop beside the sidebar and on a phone, in every theme.
 * What the server decides is proved against the database (test/payroll-txn-submission-entry-aa66fa72.test.ts); here a small
 * stand-in answers as it would, a moment later. What only a browser can say:
 *  - THE PAGE HOLDS STILL: from the first click to Submit to HR no field, button, list or frame moves, changes size, disappears
 *    or comes back. Looked at on every frame, so a jump that is over again before a step ends counts as well;
 *  - what a Pay Item does not take is greyed out in its place, a refused row keeps what was typed, a second press while a row
 *    is being saved does nothing, and the keyboard is never left on something greyed out;
 *  - everything fits, and the parts stand as in the approved pictures: the employees beside the transactions on a desktop,
 *    above them on a phone;
 *  - once HR has it there is nothing to fill in or press but the way back.
 * Every company, person and Pay Item is invented. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import '../app/globals.css';
import '../app/atelier.css';
import { SIZES, button, click, fits, mount, one, resolved, watching, type Width } from './helpers/transaction-submission-browser';

const server = vi.hoisted(() => ({ lookup: vi.fn(), edit: vi.fn(), attach: vi.fn(), access: vi.fn(), entry: vi.fn(), list: vi.fn(), submission: vi.fn(), replace: vi.fn(), language: { locale: 'en', messages: null as unknown } }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: server.replace, refresh: vi.fn() }), usePathname: () => '/payroll/my-transaction-submission', useSearchParams: () => new URLSearchParams(),
  notFound: () => { throw new Error('not found'); }, redirect: () => { throw new Error('redirect'); },
}));
vi.mock('next-intl/server', () => ({ getLocale: async () => server.language.locale,
  getTranslations: async (namespace: string) => createTranslator({ locale: server.language.locale, messages: server.language.messages ?? en, namespace } as never) }));
vi.mock('../lib/scope', () => ({ scopedSession: async () => ({ s: { tenantId: 'fixture', userId: 'fixture' } }) }));
vi.mock('../lib/authz', () => ({ requireModule: async () => {}, canManagePayroll: () => false, isAdmin: () => false }));
vi.mock('../lib/hr-date', async (original) => ({ ...await original<typeof import('../lib/hr-date')>(), todayInKualaLumpur: (at?: Date) => (at ? new Date(at.getTime() + 8 * 3_600_000).toISOString().slice(0, 10) : '2026-11-18') }));
vi.mock('../components/pager', () => ({ Pager: () => null }));
vi.mock('../app/payroll/transaction-submission/actions', () => ({
  submissionLookupAction: server.lookup, submissionEditAction: server.edit, submissionAttachmentAction: server.attach, submissionReviewAction: vi.fn(), submissionSettingsAction: vi.fn(),
}));
vi.mock('../packs/payroll/service', () => ({ submissionAccess: server.access, submissionEntry: server.entry, listSubmissions: server.list, getSubmission: server.submission }));

const { default: MyPage } = await import('../app/payroll/my-transaction-submission/page');
const { default: MyDetailPage } = await import('../app/payroll/my-transaction-submission/[submissionId]/page');

const T = en.payroll.transactionSubmission;
const COMPANIES = [{ id: 'c-a', name: 'Fictional Alpha Trading Sdn Bhd', currency: 'MYR' }, { id: 'c-b', name: 'Fictional Beta Logistics Sdn Bhd', currency: 'MYR' }];
const CONFIGS = [{ id: 'cfg-sales', name: 'Sales incentives', cutoffDay: 20, afterCutoff: 'refuse', limited: true, companyIds: ['c-a'] },
  { id: 'cfg-store', name: 'Store allowances', cutoffDay: null, afterCutoff: 'late', limited: false, companyIds: ['c-a', 'c-b'] }];
const PAY_ITEMS = [{ id: 'p-comm', code: 'COMM', name: 'Fictional Commission', entry: { mode: 'amount' } }, { id: 'p-meal', code: 'MEAL', name: 'Fictional Meal Allowance', entry: { mode: 'quantity', unit: 'days' } },
  { id: 'p-fixed', code: 'FIXED', name: 'Fictional Fixed Allowance', entry: { mode: 'none' } }];
type Employee = { employmentId: string; employeeCode: string; name: string; employedInPeriod: boolean; rows: number; self: boolean };
const person = (id: string, code: string, name: string, over: Partial<Employee> = {}): Employee => ({ employmentId: id, employeeCode: code, name, employedInPeriod: true, rows: 0, self: false, ...over });
const PEOPLE = [person('e-1', 'FX-0001', 'Fictional Aisyah binti Rahman'), person('e-2', 'FX-0002', 'Fictional Daniel Wong Kah Meng, with a name that is longer than the list is wide'),
  person('e-3', 'FX-0003', 'Fictional Kavitha a/p Subramaniam', { self: true }), person('e-4', 'FX-0004', 'Fictional Lim Wei Jie')];
const STORE = Array.from({ length: 60 }, (_, i) => person(`s-${i + 1}`, `ST-${String(i + 1).padStart(4, '0')}`, `Fictional Store Worker ${i + 1}`));

type Line = { employmentId: string; componentId: string; txnDate: string; unit: string | null; quantity: string | null; amount: string | null; remarks: string | null };
type Row = Line & { id: string; lineNo: number };
type Draft = { id: string; reference: string; version: number; rows: Row[]; files: { id: string; fileName: string }[] };
let drafts: Map<string, Draft>, sequence: number;
const soon = <V,>(value: V) => new Promise<V>((done) => { setTimeout(() => done(value), 60); });
const place = (p: { configId: string; companyId: string; payPeriod: string }) => `${p.configId}|${p.companyId}|${p.payPeriod}`;
const named = (id: string) => [...drafts.values()].find((d) => d.id === id);
const stateOf = (d: Draft, employmentId: string | null) => {
  const lines = d.rows.filter((r) => r.employmentId === employmentId).map(({ employmentId: _e, ...r }) => ({ ...r, payItemCode: PAY_ITEMS.find((p) => p.id === r.componentId)!.code, payItemName: PAY_ITEMS.find((p) => p.id === r.componentId)!.name }));
  return { id: d.id, reference: d.reference, version: d.version, rows: d.rows.length, employees: new Set(d.rows.map((r) => r.employmentId)).size, total: d.rows.reduce((sum, r) => sum + Number(r.amount ?? 0), 0).toFixed(2),
    pricedRows: d.rows.filter((r) => r.amount == null).length, employmentId, lineCount: lines.length, lines };
};
const counted = (list: Employee[], d: Draft | undefined) => list.map((e) => ({ ...e, rows: d?.rows.filter((r) => r.employmentId === e.employmentId).length ?? 0 }));
const entryOf = (p: { configId: string; companyId: string; payPeriod: string }) => {
  const d = drafts.get(place(p));
  return { choices: { cycles: [], regular: 'open', offersRegular: false }, payItems: p.configId === 'cfg-sales' ? PAY_ITEMS : PAY_ITEMS.slice(0, 1), cycle: 'regular', returned: null,
    employees: counted(p.configId === 'cfg-sales' ? PEOPLE : STORE.slice(0, 51), d), draft: d ? { ...stateOf(d, null), attachments: [...d.files], importing: false } : null };
};
const lookup = async (p: { kind: string; configId: string; companyId: string; payPeriod: string; term?: string; after?: string | null; id: string; employmentId: string }) => {
  if (p.kind === 'entry') return soon({ ok: true, entry: entryOf(p) });
  if (p.kind === 'rows') return soon({ ok: true, state: stateOf(named(p.id)!, p.employmentId) });
  const all = p.configId === 'cfg-sales' ? PEOPLE : STORE, term = (p.term ?? '').toLowerCase(), found = all.filter((e) => `${e.employeeCode} ${e.name}`.toLowerCase().includes(term));
  return soon({ ok: true, employees: counted(found.slice(p.after ? found.findIndex((e) => e.employmentId === p.after) + 1 : 0).slice(0, 51), drafts.get(place(p))) });
};
type Edit = { op: string; id?: string; header?: { configId: string; companyId: string; payPeriod: string }; line: Line; lineId: string; lineIds: string[]; employmentId?: string; expectedVersion?: number };
const edit = async (p: Edit) => {
  let d = p.header ? drafts.get(place(p.header)) : named(p.id!), started = false;
  if (p.op === 'submit') { drafts.delete([...drafts].find(([, x]) => x === d)![0]); return soon({ ok: true, version: d!.version + 1, late: false }); }
  if (!d) { started = true; d = { id: `sub-${++sequence}`, reference: `TS-2026-${String(sequence).padStart(5, '0')}`, version: 1, rows: [], files: [] }; drafts.set(place(p.header!), d); }
  if (!p.header && p.expectedVersion !== d.version) return soon({ ok: false, code: 'stale' });
  if (p.op === 'addLine') d.rows.push({ ...p.line, id: `line-${sequence}-${d.rows.length + 1}`, lineNo: Math.max(0, ...d.rows.map((r) => r.lineNo)) + 1 });
  if (p.op === 'updateLine') Object.assign(d.rows.find((r) => r.id === p.lineId)!, p.line);
  if (p.op === 'removeLines') d.rows = d.rows.filter((r) => !p.lineIds.includes(r.id));
  d.version++;
  return soon({ ok: true, version: d.version, duplicates: 0, started, state: stateOf(d, p.line?.employmentId ?? p.employmentId ?? null) });
};

beforeEach(() => {
  drafts = new Map();
  sequence = 6;
  server.lookup.mockReset().mockImplementation(lookup);
  server.edit.mockReset().mockImplementation(edit);
  server.attach.mockReset().mockImplementation(async (f: FormData) => { const d = named(String(f.get('id')))!, file = { id: 'file-1', fileName: (f.get('file') as File).name }; d.files.push(file); return soon({ ok: true, attachment: file }); });
  server.entry.mockReset().mockImplementation(async (_s: unknown, p: Parameters<typeof entryOf>[0]) => entryOf(p));
  server.access.mockReset().mockResolvedValue({ submitCompanies: COMPANIES, configs: CONFIGS, reviewCompanyIds: [], myPage: true });
  server.replace.mockReset();
  server.language = { locale: 'en', messages: null };
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  window.history.replaceState(null, '', window.location.pathname);
  await page.viewport(1280, 720);
});

const enter = async (theme: string, width: Width, search: Record<string, string> = {}) => mount(theme, width, await resolved(await MyPage({ searchParams: Promise.resolve(search) })));
const ENTRY = '[data-enter-transactions]';
/** Everything that stands on the entry page, but the rows of the table, the files listed last and what opens over it (the list of
 *  a drop-down). */
const PARTS = ['[data-entry-header]', '[data-entry-header] label', '[data-entry-status]', '[data-employee-panel]', '[data-employee-list]', '[data-employee]', '[data-employee-count]', '[data-row-panel]', '[data-chosen-employee]',
  '[data-entry-rows]', '[data-row-editor]', '[data-row-editor] label', '[data-row-message]', '[data-submission-total]', '[data-pick-file]', '[data-submission-answer]', '[data-submission-foot] dl', 'select',
  'input:not([type="file"], [data-enter-owner] *)', 'button:not([data-entry-edit], [data-entry-remove], [data-entry-files] *)'].join(', ');
const field = <E extends HTMLElement = HTMLInputElement>(name: string) => one<E>(`[data-entry-${name}]`);
const fill = (name: string, value: string) => page.elementLocator(field(name)).fill(value);
const says = (selector: string, words: string) => vi.waitFor(() => expect(one(selector).textContent).toContain(words), { timeout: 5000 });
const chosen = (id: string) => vi.waitFor(() => expect(one('[data-chosen-employee]').getAttribute('data-chosen-employee')).toBe(id));
const editor = (state: string) => vi.waitFor(() => expect(one('[data-row-editor]').getAttribute('data-row-editor')).toBe(state));
/** The transactions of the chosen employee, as they read. */
const rows = () => [...document.querySelectorAll('[data-entry-line]')].map((tr) => [...tr.children].slice(0, 6).map((c) => (c as HTMLElement).innerText.replace(/\s*\n+\s*/g, ' | ').trim()));
async function payItem(code: string) {
  const trigger = field<HTMLButtonElement>('item');
  await click(trigger);
  const option = await vi.waitFor(() => {
    const found = [...trigger.parentElement!.querySelectorAll('[role="option"]')].find((o) => o.textContent?.startsWith(code));
    if (!found) throw new Error(`${code} is not offered`);
    return found;
  });
  await click(option);
  await vi.waitFor(() => expect(trigger.textContent).toContain(code));
}

describe('entering transactions', () => {
  it.each(SIZES)('%s on a %s: from the first click to Submit to HR nothing moves', async (theme, width) => {
    const main = await enter(theme, width, { config: 'cfg-sales' });
    fits(main);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Management Transaction Submission');
    expect([...main.querySelectorAll('[data-submission-tab]')].map((x) => [x.textContent, x.getAttribute('aria-current')])).toEqual([['Enter Transactions', 'page'], ['My Submissions', null]]);
    // The only company of the configuration, the month and the only cycle are chosen already.
    expect([field('company'), field('month'), field('cycle')].map((x) => x.value)).toEqual(['c-a', '2026-11', 'regular']);
    expect(one('[data-entry-status]').textContent).toBe(`Submit by 20-Nov-2026.${T.draftNone}`);
    expect(one('[data-employee-count]').textContent).toContain('4 eligible employees');
    expect(one<HTMLButtonElement>('[data-employee="e-3"]').disabled).toBe(true);
    expect(one('[data-employee="e-3"]').textContent).toContain(T.employeeSelf);
    expect([one<HTMLButtonElement>('[data-add-row]').disabled, one<HTMLButtonElement>('[data-submit-to-hr]').disabled, one('[data-row-editor]').getAttribute('data-row-editor')]).toEqual([true, true, 'closed']);
    const watch = watching(ENTRY, PARTS);

    await click(one('[data-employee="e-1"]'));
    await chosen('e-1');
    await watch.still('an employee chosen');
    await click(one('[data-add-row]'));
    await editor('add');
    await watch.still('the form opened');
    await vi.waitFor(() => expect(document.activeElement).toBe(field('item')));
    await payItem('COMM');
    await fill('date', '2026-11-05');
    await fill('amount', '1500');
    await fill('remarks', 'Fictional target met');
    await watch.still('a row typed');

    // Refused: the reason stands in the form, what was typed stays, and no draft is made.
    server.edit.mockImplementationOnce(async () => soon({ ok: false, code: 'lines', problems: ['date', 'amount'] }));
    await click(one('[data-row-save]'));
    await says('[data-row-message]', T.problem.date);
    expect([field('date').value, field('amount').value, field('remarks').value]).toEqual(['2026-11-05', '1500', 'Fictional target met']);
    expect(document.querySelector('[data-open-draft]')).toBeNull();
    await watch.still('a refused row');

    await click(one('[data-row-save]'));
    await says('[data-row-message]', 'TS-2026-00007');
    expect(server.edit).toHaveBeenLastCalledWith({ op: 'addLine', header: { configId: 'cfg-sales', companyId: 'c-a', payPeriod: '2026-11', payrollCycleId: 'regular' },
      line: { employmentId: 'e-1', componentId: 'p-comm', txnDate: '2026-11-05', unit: null, quantity: null, amount: '1500', remarks: 'Fictional target met' } });
    await editor('closed');
    expect(rows()).toEqual([['Fictional Commission | COMM', '05-Nov-2026', 'Amount', '—', '1,500.00', 'Fictional target met']]);
    expect(one('[data-entry-status]').textContent).toContain('Draft TS-2026-00007, saved as you go.');
    expect(one('[data-employee="e-1"]').textContent).toContain('FX-0001 · 1 row');
    await watch.still('the first row saved and the draft started');
    // The keyboard is on the next thing to do, not on a button that was greyed out.
    await vi.waitFor(() => expect(document.activeElement).toBe(one('[data-add-row]')));

    // The next employee: a Pay Item that counts days takes no amount, one that is priced takes neither.
    await click(one('[data-employee="e-2"]'));
    await chosen('e-2');
    expect(rows()).toEqual([]);
    await watch.still('another employee chosen');
    await click(one('[data-add-row]'));
    await editor('add');
    await payItem('MEAL');
    expect([field<HTMLSelectElement>('unit').value, field('unit').disabled, field('quantity').disabled, field('amount').disabled]).toEqual(['days', true, false, true]);
    await says('[data-row-message]', T.pricedByPayItem);
    await watch.still('a Pay Item that counts days');
    await payItem('FIXED');
    expect([field('quantity').disabled, field('amount').disabled]).toEqual([true, true]);
    await watch.still('a Pay Item with nothing to type');
    await payItem('COMM');
    await fill('amount', '330');
    await click(one('[data-row-save-another]'));
    await says('[data-submission-total]', '2 employees, 2 rows, RM 1,830.00');
    await editor('add');
    // Ready for the next one: the same Pay Item and day, no amount.
    expect([field<HTMLElement>('item').textContent, field('amount').value]).toEqual(['COMM · Fictional Commission', '']);
    await vi.waitFor(() => expect(document.activeElement).toBe(field('amount')));
    await fill('amount', '100');
    await watch.still('a row saved with another one to follow');
    // Two presses, one row: the second one comes while the first is being saved.
    const before = server.edit.mock.calls.length;
    one('[data-row-save]').click();
    one('[data-row-save]').click();
    await says('[data-submission-total]', '2 employees, 3 rows, RM 1,930.00');
    expect(server.edit.mock.calls.length).toBe(before + 1);
    await watch.still('two presses of Save');

    // A saved row opens in the same form, and one is taken out.
    await click(document.querySelectorAll('[data-entry-edit]')[1]);
    await editor('edit');
    expect(field('amount').value).toBe('100');
    await click(one('[data-row-cancel]'));
    await editor('closed');
    await click(document.querySelectorAll('[data-entry-remove]')[1]);
    await says('[data-submission-total]', '2 employees, 2 rows, RM 1,830.00');
    expect(rows()).toHaveLength(1);
    await watch.still('a row opened, closed and removed');
    fits(main);

    // Sent: said below the button with the way to it, and the page is ready for a new submission.
    await click(one('[data-submit-to-hr]'));
    await says('[data-submission-message]', 'TS-2026-00007 was submitted to HR for review.');
    expect(server.edit).toHaveBeenLastCalledWith({ op: 'submit', id: 'sub-7', expectedVersion: 5 });
    expect(one('[data-submission-message] a').getAttribute('href')).toBe('/payroll/my-transaction-submission/sub-7');
    expect(one('[data-submission-total]').textContent).toContain('0 employees, 0 rows, RM 0.00');
    expect(one('[data-entry-status]').textContent).toContain(T.draftNone);
    expect(one('[data-employee="e-1"]').textContent).not.toContain('row');
    expect(one<HTMLButtonElement>('[data-submit-to-hr]').disabled).toBe(true);
    await watch.still('sent to HR');
    fits(main);
    // The next saved row starts another one.
    await click(one('[data-add-row]'));
    await payItem('COMM');
    await fill('amount', '5');
    await click(one('[data-row-save]'));
    await says('[data-entry-status]', 'Draft TS-2026-00008');
    await watch.still('the next submission started');
    watch.stop();
  });

  it.each(SIZES)('%s on a %s: the parts stand as in the approved picture', async (theme, width) => {
    const main = await enter(theme, width, { config: 'cfg-sales' });
    const at = (selector: string) => one(selector).getBoundingClientRect(), tops = (selector: string) => new Set([...main.querySelectorAll(selector)].map((x) => Math.round(x.getBoundingClientRect().top))).size;
    const labels = (root: string) => [...main.querySelectorAll(`${root} label`)].map((x) => (x.querySelector('span')?.firstChild?.textContent ?? '').trim());
    expect(labels('[data-entry-header]')).toEqual(['Configuration', 'Company', 'Payroll Month / Year', 'Payroll cycle']);
    expect(labels('[data-row-editor]')).toEqual(['Pay Item', 'Effective date', 'Input type', 'Quantity', 'Amount (RM)', 'Remark']);
    expect([...main.querySelectorAll('[data-entry-rows] th')].map((x) => x.textContent)).toEqual(['Pay Item', 'Effective date', 'Input type', 'Quantity', 'Amount (RM)', 'Remark', 'Action']);
    expect([...main.querySelectorAll('[data-row-editor] button')].slice(-3).map((x) => x.textContent)).toEqual(['Cancel', 'Save & add another', 'Save']);
    // The Pay Item can be read: its column is not squeezed by the others.
    expect(one('[data-entry-rows] th').getBoundingClientRect().width).toBeGreaterThanOrEqual(112);
    if (width === 'desktop') {
      expect(tops('[data-entry-header] select, [data-entry-header] input'), 'the four choices in one line').toBe(1);
      expect(tops('[data-entry-item], [data-entry-date], [data-entry-unit]'), 'three fields in one line').toBe(1);
      const table = one('[data-entry-rows]');
      expect(table.scrollWidth, 'every column in sight').toBeLessThanOrEqual(table.clientWidth);
      expect(at('[data-employee-panel]').top).toBe(at('[data-row-panel]').top);
      expect(at('[data-employee-panel]').right).toBeLessThan(at('[data-row-panel]').left);
      expect(at('[data-employee-panel]').width).toBeLessThan(at('[data-row-panel]').width / 2);
      expect(tops('[data-row-editor] label'), 'two lines of three fields').toBe(2);
      expect(at('[data-submit-to-hr]').right).toBeGreaterThan(at('[data-row-panel]').right - 24);
    } else {
      expect(at('[data-employee-panel]').bottom).toBeLessThan(at('[data-row-panel]').top);
      expect(tops('[data-row-editor] label'), 'one field to a line').toBe(6);
      // The table is wider than a phone: it scrolls inside its own frame, and the last column can be reached.
      const frame = one('[data-entry-rows]');
      expect(frame.scrollWidth).toBeGreaterThan(frame.clientWidth);
    }
    expect(at('[data-submission-foot]').top).toBeGreaterThan(at('[data-row-panel]').bottom);
    fits(main);
  });

  it.each([['ms', ms], ['zh', zh], ['ta', ta], ['th', th], ['vi', vi_]] as const)('in %s the longer words fit: the parts stand where they stand in English', async (locale, messages) => {
    server.language = { locale, messages };
    const words = messages.payroll.transactionSubmission;
    for (const width of ['desktop', 'phone'] as const) {
      const main = await mount('atelier', width, await resolved(await MyPage({ searchParams: Promise.resolve({ config: 'cfg-sales' }) })), locale, messages);
      const tops = (selector: string) => new Set([...main.querySelectorAll(selector)].map((x) => Math.round(x.getBoundingClientRect().top))).size;
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(words.myTitle);
      expect(one('[data-submit-to-hr]').textContent).toBe(words.submit);
      fits(main);
      if (width === 'desktop') {
        expect(tops('[data-entry-header] select, [data-entry-header] input'), 'the four choices in one line').toBe(1);
        expect(tops('[data-entry-item], [data-entry-date], [data-entry-unit]'), 'three fields in one line').toBe(1);
        expect(tops('[data-entry-quantity], [data-entry-amount], [data-entry-remarks]'), 'and the other three').toBe(1);
      }
      const watch = watching(ENTRY, PARTS);
      await click(one('[data-employee="e-1"]'));
      await chosen('e-1');
      await click(one('[data-add-row]'));
      await editor('add');
      await payItem('COMM');
      await fill('amount', '1500');
      await click(one('[data-row-save]'));
      await editor('closed');
      expect(rows()).toHaveLength(1);
      await watch.still(`a row saved on a ${width}`);
      watch.stop();
      fits(main);
      cleanup();
      drafts.clear();
    }
  });

  it.each(['desktop', 'phone'] as const)('on a %s, another choice at the top changes what is below without moving it', async (width) => {
    const main = await enter('atelier', width);
    // Two configurations: which one is asked, never guessed, and nothing can be typed until then.
    expect([field('config').value, field('company').value, field('company').disabled]).toEqual(['', '', true]);
    expect(one('[data-employee-list]').textContent).toBe(T.chooseFirst);
    const watch = watching(ENTRY, PARTS.replace('[data-employee], ', '').replace('button:not(', 'button:not([data-employee], '));
    await page.elementLocator(field('config')).selectOptions('cfg-store');
    await vi.waitFor(() => expect([...field<HTMLSelectElement>('company').options].map((o) => o.textContent)).toEqual([T.choose, ...COMPANIES.map((c) => c.name)]));
    await watch.still('a configuration chosen');
    await page.elementLocator(field('company')).selectOptions('c-b');
    await says('[data-employee-count]', 'Employees 1–50');
    expect(document.querySelectorAll('[data-employee]')).toHaveLength(50);
    await watch.still('a company chosen');
    // The address keeps the choice.
    expect(window.location.search).toBe('?config=cfg-store&company=c-b&month=2026-11&cycle=regular');
    await click(button(one('[data-employee-panel]'), T.nextPage)!);
    await says('[data-employee-count]', 'Employees 51–60');
    expect([...document.querySelectorAll('[data-employee]')].map((x) => x.getAttribute('data-employee'))).toEqual(STORE.slice(50).map((e) => e.employmentId));
    await watch.still('the next page of employees');
    await page.elementLocator(one('[data-employee-panel] input')).fill('worker 37');
    await says('[data-employee-count]', '1 employee found');
    await watch.still('a search');
    await page.elementLocator(one('[data-employee-panel] input')).fill('nobody');
    await says('[data-employee-list]', T.noEmployeeFound);
    await watch.still('a search that finds nobody');
    await page.elementLocator(one('[data-employee-panel] input')).fill('');
    await says('[data-employee-count]', 'Employees 1–50');

    // The only Pay Item is chosen already. A row that is typed and not saved is not lost by accident.
    await click(one('[data-employee="s-2"]'));
    await click(one('[data-add-row]'));
    await editor('add');
    expect(field<HTMLElement>('item').textContent).toBe('COMM · Fictional Commission');
    await fill('amount', '77');
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await click(one('[data-employee="s-3"]'));
    expect(ask).toHaveBeenCalledWith(T.leaveRow);
    await page.elementLocator(field('config')).selectOptions('cfg-sales');
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    expect([one('[data-chosen-employee]').getAttribute('data-chosen-employee'), field('amount').value, field('config').value]).toEqual(['s-2', '77', 'cfg-store']);
    await watch.still('a row that is not given up');
    ask.mockReturnValue(true);
    await page.elementLocator(field('config')).selectOptions('cfg-sales');
    await says('[data-employee-count]', '4 eligible employees');
    expect([field('company').value, one('[data-chosen-employee]').getAttribute('data-chosen-employee')]).toEqual(['c-a', '']);
    await watch.still('another configuration chosen');
    watch.stop();
    fits(main);
  });

  it('says what stopped a submission row by row, and shows the rows again when another window changed it', async () => {
    drafts.set('cfg-sales|c-a|2026-11', { id: 'sub-3', reference: 'TS-2026-00003', version: 4, files: [], rows: [{ id: 'line-a', lineNo: 1, employmentId: 'e-1', componentId: 'p-comm', txnDate: '2026-11-05', unit: null, quantity: null, amount: '10.00', remarks: null }] });
    await enter('atelier', 'desktop', { config: 'cfg-sales' });
    expect(one('[data-open-draft]').textContent).toContain('Draft TS-2026-00003');
    const watch = watching(ENTRY, PARTS);
    await click(one('[data-employee="e-1"]'));
    await vi.waitFor(() => expect(rows()).toHaveLength(1));
    await click(one('[data-entry-edit]'));
    await fill('amount', '12');
    named('sub-3')!.rows.push({ id: 'line-b', lineNo: 2, employmentId: 'e-1', componentId: 'p-comm', txnDate: '2026-11-06', unit: null, quantity: null, amount: '20.00', remarks: null });
    named('sub-3')!.version = 5;
    await click(one('[data-row-save]'));
    await says('[data-row-message]', T.changedElsewhere);
    await vi.waitFor(() => expect(rows().map((r) => r[4])).toEqual(['10.00', '20.00']));
    expect(field('amount').value).toBe('12');
    await click(one('[data-row-save]'));
    await vi.waitFor(() => expect(rows().map((r) => r[4])).toEqual(['12.00', '20.00']));
    server.edit.mockImplementationOnce(async () => soon({ ok: false, code: 'lines', rows: [{ lineNo: 1, employeeCode: 'FX-0001', employeeName: 'Fictional Aisyah', problems: ['notEligible'] }, { lineNo: 2, employeeCode: 'FX-0001', employeeName: 'Fictional Aisyah', problems: ['payItem'] }] }));
    await watch.still('changed in another window');
    watch.stop();
    await click(one('[data-submit-to-hr]'));
    await says('[data-submission-message]', T.rowsBlocked);
    expect(one('[data-submission-message]').textContent!.split('\n')).toHaveLength(3);
    // Still there to be corrected.
    expect(one<HTMLButtonElement>('[data-submit-to-hr]').disabled).toBe(false);
  });

  it('attaches a file to the draft by keyboard or click, below everything else', async () => {
    drafts.set('cfg-sales|c-a|2026-11', { id: 'sub-3', reference: 'TS-2026-00003', version: 4, files: [], rows: [{ id: 'line-a', lineNo: 1, employmentId: 'e-1', componentId: 'p-comm', txnDate: '2026-11-05', unit: null, quantity: null, amount: '10.00', remarks: null }] });
    await enter('atelier', 'desktop', { config: 'cfg-sales' });
    const watch = watching(ENTRY, PARTS), pick = one<HTMLInputElement>('[data-pick-file="attachment"] input');
    await userEvent.upload(page.elementLocator(pick), new File(['%PDF-1.4'], 'fictional-timesheet.pdf', { type: 'application/pdf' }));
    await vi.waitFor(() => expect(one('[data-entry-files]').textContent).toContain('fictional-timesheet.pdf'));
    await says('[data-submission-message]', T.attached);
    expect(one('[data-entry-files]').textContent!.split('fictional-timesheet.pdf'), 'listed once').toHaveLength(2);
    await watch.still('a file attached');
    watch.stop();
  });
});

const listed = (id: string, status: string, over: Record<string, unknown> = {}) => ({ id, reference: `TS-2026-0000${id.slice(-1)}`, companyId: 'c-a', company: COMPANIES[0].name, configuration: 'Sales incentives', payPeriod: '2026-11', description: null,
  status, cycle: null, submittedBy: 'Fictional Clerk', submittedByMe: true, submittedAt: '2026-11-18T06:12:00Z', createdAt: '2026-11-18T01:00:00Z', employees: 2, rows: 3, keyedTotal: '1930.00', pricedRows: 0, transferred: 0, failed: 0,
  decisionReason: null, late: false, cutoffOn: null, duplicates: 0, restClosed: false, ...over });

describe('My Submissions', () => {
  it.each(SIZES)('%s on a %s: each with its configuration, its status and what can be done with it', async (theme, width) => {
    server.list.mockResolvedValue({ rows: [listed('sub-7', 'draft', { submittedAt: null }), listed('sub-6', 'returned'), listed('sub-5', 'transferred', { configuration: 'Store allowances', cycle: 'Fictional Commission run' })], total: { count: 3, capped: false }, anchorFound: true, hasNext: false, hasPrevious: false });
    const main = await enter(theme, width, { tab: 'submissions' });
    fits(main);
    expect([...main.querySelectorAll('[data-submission-tab]')].map((x) => x.getAttribute('aria-current'))).toEqual([null, 'page']);
    expect([...main.querySelectorAll('thead th')].map((x) => x.textContent)).toEqual(['Reference', 'Configuration', 'Company', 'Payroll month', 'Payroll cycle', 'Rows', 'Submitted', 'Status', 'Action']);
    const reads = [...main.querySelectorAll('[data-submission-id]')].map((tr) => [...tr.children].map((c) => (c as HTMLElement).innerText.trim().toLowerCase()));
    expect(reads).toEqual([
      ['ts-2026-00007', 'sales incentives', COMPANIES[0].name.toLowerCase(), 'november 2026', 'regular payroll', '3', '—', 'draft', 'continue'],
      ['ts-2026-00006', 'sales incentives', COMPANIES[0].name.toLowerCase(), 'november 2026', 'regular payroll', '3', '18-nov-2026 14:12', 'returned', 'correct'],
      ['ts-2026-00005', 'store allowances', COMPANIES[0].name.toLowerCase(), 'november 2026', 'fictional commission run', '3', '18-nov-2026 14:12', 'transferred', 'view']]);
    expect(one('[data-submission-open="transferred"]').getAttribute('href')).toBe('/payroll/my-transaction-submission/sub-5');
    expect(one('[data-submission-open="transferred"]').getAttribute('aria-label')).toBe('View TS-2026-00005');
  });
});

const line = (n: number, over: Record<string, unknown> = {}) => ({ id: `line-${n}`, lineNo: n, employmentId: `e-${n}`, employeeCode: PEOPLE[n - 1].employeeCode, employeeName: PEOPLE[n - 1].name, componentId: 'p-comm', payItemCode: 'COMM', payItemName: 'Fictional Commission',
  txnDate: '2026-11-05', unit: null, quantity: null, amount: '1500.00', remarks: n === 1 ? 'Fictional target met' : null, txnId: null, txnRemoved: false, transferredAt: null, transferError: null, closedReason: null, check: null, duplicateOf: null, ...over });
const submission = (over: Record<string, unknown> = {}) => ({ id: 'sub-7', reference: 'TS-2026-00007', companyId: 'c-a', company: COMPANIES[0].name, currency: 'MYR', configuration: 'Sales incentives', payPeriod: '2026-11', description: null, status: 'draft', version: 4, round: 0,
  submittedById: 'fixture', submittedBy: 'Fictional Clerk', submittedAt: null, createdAt: '2026-11-18T01:00:00Z', decisionReason: null, decidedAt: null, confirmedAt: null, transferredAt: null, transferJobId: null, mine: true, ownSubmission: true, reviewer: false,
  canReview: false, ownPay: false, cycleId: null, cycle: null, periodState: 'open', choices: { cycles: [], regular: 'open', offersRegular: false }, submitterHasAccess: true, blockedPayItems: [], blockedEmployees: [], config: CONFIGS[0], configChoices: CONFIGS,
  payItems: PAY_ITEMS, entryEmployees: PEOPLE, submitBy: '2026-11-20', lines: [line(1), line(2)], lineCount: 2, employees: 2, keyedTotal: '3000.00', pricedRows: 0, lineFrom: 1, nextLineFrom: null, prevLineFrom: null, duplicates: 0, late: false, cutoffOn: null,
  purged: false, importJob: null, attachments: [], history: [{ action: 'created', actor: 'Fictional Clerk', at: '2026-11-18T01:00:00Z', reason: null, round: 0, counts: null }], versions: [], transferredRows: 0, openRows: 2, restClosedAt: null,
  transferRunning: false, checkRunning: false, check: null, sentUnder: [], ...over });
const openOne = async (theme: string, width: Width, x: Record<string, unknown>, search: Record<string, string> = {}) => {
  server.submission.mockResolvedValue(x);
  return mount(theme, width, await resolved(await MyDetailPage({ params: Promise.resolve({ submissionId: 'sub-7' }), searchParams: Promise.resolve(search) })));
};

describe('one submission', () => {
  it.each(SIZES)('%s on a %s: once HR has transferred it, it says so and there is nothing to fill in or press', async (theme, width) => {
    const main = await openOne(theme, width, submission({ status: 'transferred', submittedAt: '2026-11-18T06:12:00Z', round: 1, periodState: 'closed', entryEmployees: [], payItems: [], attachments: [{ id: 'file-1', fileName: 'fictional-timesheet.pdf', sizeBytes: 2048, uploadedAt: '2026-11-18T02:00:00Z', uploadedBy: 'Fictional Clerk' }],
      lines: [line(1, { txnId: 'txn-1' }), line(2, { txnId: 'txn-2' })], transferredRows: 2, openRows: 0 }));
    fits(main);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('TS-2026-00007 · Sales incentives');
    expect(one('[data-page-header]').textContent).toContain(`${COMPANIES[0].name} · November 2026 · Regular payroll`);
    expect(one('[data-view-only]').textContent).toBe('HR has sent this submission to Individual Transaction. You can view it, but not change it.');
    expect(main.querySelectorAll('button, input, select, textarea, [data-submission-workspace], [data-line-edit]')).toHaveLength(0);
    expect([...main.querySelectorAll('thead th')].map((x) => x.textContent)).toEqual(['#', 'Employee', 'Pay Item', 'Effective date', 'Input type', 'Quantity', 'Amount (RM)', 'Remark', 'Processing']);
    expect([...main.querySelectorAll('[data-line-id]')].map((tr) => (tr.lastElementChild as HTMLElement).innerText.trim().toLowerCase())).toEqual(['transferred', 'transferred']);
    expect(main.textContent).toContain('fictional-timesheet.pdf');
  });

  it.each(['desktop', 'phone'] as const)('on a %s, a draft is entered on its own page as on Enter Transactions, and a row of the table opens in the form', async (width) => {
    drafts.set('sub', { id: 'sub-7', reference: 'TS-2026-00007', version: 4, files: [], rows: [line(1), line(2)].map((l) => ({ id: l.id, lineNo: l.lineNo, employmentId: l.employmentId, componentId: l.componentId, txnDate: l.txnDate, unit: null, quantity: null, amount: l.amount, remarks: l.remarks })) });
    const main = await openOne('atelier', width, submission(), { edit: 'line-2' });
    fits(main);
    await editor('edit');
    await vi.waitFor(() => expect(field('amount').value).toBe('1500.00'));
    expect(one('[data-chosen-employee]').getAttribute('data-chosen-employee')).toBe('e-2');
    const watch = watching('[data-submission-workspace]', PARTS);
    await fill('amount', '1600');
    await click(one('[data-row-save]'));
    await says('[data-row-message]', T.rowSaved);
    expect(server.edit).toHaveBeenLastCalledWith(expect.objectContaining({ op: 'updateLine', id: 'sub-7', expectedVersion: 4, lineId: 'line-2' }));
    // The page's own table is drawn again, at the address without the row.
    await vi.waitFor(() => expect(server.replace).toHaveBeenCalledWith('/payroll/my-transaction-submission/sub-7', { scroll: false }));
    expect(one('[data-submission-total]').textContent).toContain('2 employees, 2 rows, RM 3,100.00');
    await watch.still('a row changed on the submission\'s own page');
    watch.stop();
    expect(document.querySelectorAll('[data-line-edit]')).toHaveLength(2);
    fits(main);
  });
});

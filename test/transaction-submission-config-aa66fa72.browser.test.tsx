/** Board aa66fa72, stage 1 — Transaction Submission Settings (the list and the one form of a configuration) and the page a
 * submission is started from, in a real browser with the app's own styles, on a desktop beside the sidebar and on a phone.
 * The rules themselves are proved against the database (test/payroll-txn-submission-*.test.ts); here the server answers are
 * fixed. What only a browser can say:
 *  - THE FORM HOLDS STILL: choosing companies, people, Pay Items and employment details, counting the employees again and a
 *    refused save move no part, no field and no button;
 *  - everything fits: the page never slides sideways, a wide table scrolls inside its own frame, search results open over the
 *    page and can be picked;
 *  - the parts stand as in the approved picture: D beside E on a desktop, below each other on a phone.
 * Every company, person and Pay Item is invented. */
import { cloneElement, isValidElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import en from '../messages/en.json';
import '../app/globals.css';
import '../app/atelier.css';

const server = vi.hoisted(() => ({
  push: vi.fn(), settings: vi.fn(), lookup: vi.fn(), configs: vi.fn(), access: vi.fn(),
  fields: null as unknown,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: server.push, replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/payroll', useSearchParams: () => new URLSearchParams(),
  notFound: () => { throw new Error('not found'); }, redirect: () => { throw new Error('redirect'); },
}));
vi.mock('next-intl/server', () => ({ getTranslations: async (namespace: string) => createTranslator({ locale: 'en', messages: en, namespace } as never) }));
vi.mock('../lib/scope', () => ({ scopedSession: async () => ({ s: { tenantId: 'fixture', userId: 'fixture' } }) }));
vi.mock('../lib/authz', () => ({ requireModule: async () => {}, canManagePayroll: () => true, isAdmin: () => true }));
vi.mock('../lib/hr-date', async (original) => ({ ...await original<typeof import('../lib/hr-date')>(), todayInKualaLumpur: (at?: Date) => (at ? new Date(at.getTime() + 8 * 3_600_000).toISOString().slice(0, 10) : '2026-11-20') }));
vi.mock('../components/pager', () => ({ Pager: () => null }));
vi.mock('../components/ui/toast-trigger', () => ({ useActionFeedbackToast: () => () => false }));
vi.mock('../app/payroll/setup/transaction-submission/eligibility-fields', () => ({ eligibilityFields: async () => server.fields }));
vi.mock('../app/payroll/transaction-submission/actions', () => ({
  submissionSettingsAction: server.settings, submissionLookupAction: server.lookup, createSubmissionAction: vi.fn(), submissionEditAction: vi.fn(), submissionAttachmentAction: vi.fn(), submissionReviewAction: vi.fn(),
}));
vi.mock('../packs/payroll/service', () => ({
  submissionConfigs: server.configs, submissionAccess: server.access,
  submissionConfig: async (_s: unknown, id: string) => (id === 'cfg-review' ? REVIEWED : null),
  submissionConfigChoices: async () => ({ companies: COMPANIES, payItems: PAY_ITEMS, catalogues: {} }),
  submissionCompanySettings: async () => ({ recipients: [], candidates: [{ appUserId: 'u-hr', name: 'Fictional Payroll Officer' }] }),
  submissionPeriodChoices: async () => ({ cycles: [], regular: 'open', offersRegular: false }),
  listSubmissions: async () => ({ rows: [{ id: 'sub-1', reference: 'TS-2026-00011', companyId: 'c-a', company: 'Fictional Alpha Trading Sdn Bhd', payPeriod: '2026-10', description: 'October commission', status: 'returned', cycle: null,
    submittedBy: 'Fictional Clerk', submittedByMe: true, submittedAt: '2026-10-18T02:00:00Z', createdAt: '2026-10-18T01:00:00Z', employees: 2, rows: 3, keyedTotal: '120.00', pricedRows: 0, transferred: 0, failed: 0,
    decisionReason: null, late: true, cutoffOn: '2026-10-15', duplicates: 0, restClosed: false }], total: 1, hasNext: false, hasPrevious: false }),
}));

const { default: SettingsPage } = await import('../app/payroll/setup/transaction-submission/page');
const { default: MyPage } = await import('../app/payroll/my-transaction-submission/page');
const { ConfigEditor } = await import('../app/payroll/setup/transaction-submission/config-client');

const COMPANIES = [{ id: 'c-a', name: 'Fictional Alpha Trading Sdn Bhd' }, { id: 'c-b', name: 'Fictional Beta Logistics Sdn Bhd' }, { id: 'c-c', name: 'Fictional Gamma Foods Sdn Bhd' }];
const PAY_ITEMS = [['p-comm', 'COMM', 'Fictional Commission'], ['p-ph', 'OTPH', 'Fictional Public Holiday Allowance'], ['p-meal', 'MEAL', 'Fictional Meal Allowance']].map(([id, code, name]) => ({ id, code, name }));
const multi = (name: string, label: string, values: string[]) => ({ name, label, kind: 'multi' as const, options: values.map((v) => ({ value: `${name}:${v}`, label: v })) });
const MAIN = [
  multi('employmentStatuses', 'Employment Status', ['Probation', 'Active', 'Active (Serving Notice)', 'Resigned']), multi('employmentTypes', 'Employment Type', ['Full time', 'Part time', 'Contract']),
  multi('departmentIds', 'Department', ['Sales and Marketing', 'Finance', 'Warehouse and Distribution']), multi('orgDivision', 'Division', ['North']), multi('orgSection', 'Section', ['Counter', 'Van sales']),
  multi('workLocationIds', 'Location', ['Fictional Main Office']), multi('positionIds', 'Position', ['Fictional Sales Executive']), multi('gradeIds', 'Job Grade', ['G1', 'G2']),
];
const MORE = [multi('orgBranch', 'Branch', ['East']), multi('confirmationStatuses', 'Confirmation Status', ['Confirmed', 'On probation']),
  { name: 'hiredFrom', label: 'Hired on or after', kind: 'date' as const }, { name: 'minYearsOfService', label: 'Years of service, at least', kind: 'number' as const }];
const PEOPLE = [['u-1', 'FX-0001', 'Fictional Aisyah binti Rahman'], ['u-2', 'FX-0002', 'Fictional Daniel Wong Kah Meng'], ['u-3', 'FX-0003', 'Fictional Kavitha a/p Subramaniam']]
  .map(([appUserId, employeeCode, name]) => ({ appUserId, employeeCode, name, employedBy: 'Fictional Alpha Trading Sdn Bhd' }));
const base = { description: null, criteria: {}, cutoffDay: null, afterCutoff: 'late', outsideCompanies: 0, manageable: true, used: false, version: 1, active: true };
const REVIEWED = { ...base, id: 'cfg-review', name: 'Commission (2)', used: true, companyIds: ['c-a', 'c-b'], masterEmployees: PEOPLE.slice(0, 1), payItems: PAY_ITEMS.slice(0, 1), cutoffDay: 15,
  review: { formerMasters: ['Fictional Former Master'], splitFrom: 'Commission', cutoffDays: [{ company: 'Fictional Alpha Trading Sdn Bhd', day: 15 }, { company: 'Fictional Beta Logistics Sdn Bhd', day: 20 }] }, switchedOff: [] };
const LISTED = [
  { ...base, id: 'cfg-sales', name: 'Sales commission', companyNames: ['Fictional Alpha Trading Sdn Bhd'], companies: 1, employeeNames: PEOPLE.map((p) => p.name), masterEmployees: 3, payItems: 2, eligibleToday: 4, needsReview: false,
    criteria: { departmentIds: ['departmentIds:Sales and Marketing'], employmentStatuses: ['employmentStatuses:Active'], employmentTypes: ['employmentTypes:Full time'] }, cutoffDay: 20, afterCutoff: 'refuse' },
  { ...base, id: 'cfg-review', name: 'Commission (2)', companyNames: COMPANIES.slice(0, 2).map((c) => c.name), companies: 2, employeeNames: ['Fictional Aisyah binti Rahman'], masterEmployees: 1, payItems: 1, eligibleToday: 214, needsReview: true, cutoffDay: 15 },
  { ...base, id: 'cfg-old', name: 'Old allowance', companyNames: ['Fictional Beta Logistics Sdn Bhd'], companies: 1, employeeNames: [], masterEmployees: 0, payItems: 12, eligibleToday: 1, needsReview: false, active: false, manageable: false, outsideCompanies: 2 },
];

/** What the server would answer the form: people by name, and fewer matching employees as more is chosen. */
const lookup = async (p: { kind: string; term?: string; companyIds?: string[]; criteria?: Record<string, unknown> }) => {
  if (p.kind === 'people') return { ok: true, people: PEOPLE.filter((x) => `${x.employeeCode} ${x.name}`.toLowerCase().includes((p.term ?? '').toLowerCase())) };
  if (p.kind === 'periods') return { ok: true, periods: { cycles: [], regular: 'open', offersRegular: false } };
  const limited = Object.values(p.criteria ?? {}).some((v) => (Array.isArray(v) ? v.length : v));
  return { ok: true, eligible: { count: limited ? 4 : 214, employees: PEOPLE.map((x) => ({ employeeCode: x.employeeCode, name: x.name, company: COMPANIES[0].name })) } };
};
beforeEach(() => {
  server.push.mockReset();
  server.settings.mockReset().mockResolvedValue({ ok: true, navigate: '/payroll/setup/transaction-submission' });
  server.lookup.mockReset().mockImplementation(lookup);
  server.configs.mockResolvedValue({ configs: LISTED, truncated: false, companies: COMPANIES, catalogues: {} });
  // The list names the values in the shared filters' own order: the department first.
  server.fields = { main: MAIN, more: MORE, all: [MAIN[2], ...MAIN.filter((f) => f !== MAIN[2]), ...MORE] };
});
afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

/** Resolve the page's own async server components before mounting what is left. */
async function resolved(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(resolved));
  if (!isValidElement<{ children?: ReactNode; actions?: ReactNode }>(node)) return node;
  if (typeof node.type === 'function' && node.type.constructor.name === 'AsyncFunction') return resolved(await (node.type as (p: unknown) => Promise<ReactNode>)(node.props));
  const { children } = node.props;
  if (children === undefined) return node;
  const inner = await resolved(children);
  return Array.isArray(inner) ? cloneElement(node, {}, ...inner) : cloneElement(node, {}, inner);
}

type Width = 'phone' | 'desktop';
const SIZES: [string, Width][] = [['atelier', 'desktop'], ['atelier', 'phone'], ['classic', 'desktop'], ['classic', 'phone'], ['monolith', 'desktop'], ['monolith', 'phone']];
/** The page column with the shell's own margins: the whole screen on a phone, the room beside the sidebar on a desktop. */
async function mount(theme: string, width: Width, node: ReactNode): Promise<HTMLElement> {
  await page.viewport(width === 'phone' ? 375 : 1360, 900);
  document.documentElement.setAttribute('data-ui-theme', theme);
  document.body.style.margin = '0';
  await act(async () => {
    render(
      <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={en as never}>
        <main data-testid="main" style={{ boxSizing: 'border-box', height: 900, width: width === 'phone' ? 375 : 1112, padding: width === 'phone' ? '0 16px' : '0 32px', overflowX: 'hidden', overflowY: 'auto' }}>{node}</main>
      </NextIntlClientProvider>,
    );
  });
  return screen.getByTestId('main');
}
const one = <T extends HTMLElement = HTMLElement>(selector: string): T => {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`nothing matches ${selector}`);
  return found;
};
/** Where everything of the form stands, measured from the form's own top left corner (so scrolling does not count). */
const places = (root: string, parts: string) => {
  const from = one(root).getBoundingClientRect();
  return [...document.querySelectorAll(`${root} :is(${parts})`)].map((el, i) => {
    const r = el.getBoundingClientRect(), named = [...el.attributes].find((a) => a.name.startsWith('data-'));
    return `${i} ${el.tagName} ${named ? `${named.name}=${named.value}` : (el as HTMLInputElement).name ?? ''}: ${[r.left - from.left, r.top - from.top, r.width, r.height].map((n) => Math.round(n)).join(' ')}`;
  });
};
/** Nothing sticks out sideways: only a frame that scrolls inside itself may be wider than the page. */
const fits = (main: HTMLElement) => {
  expect(main.scrollWidth, 'the page slides sideways').toBeLessThanOrEqual(main.clientWidth);
  const right = main.getBoundingClientRect().right;
  for (const el of main.querySelectorAll('input:not([type="hidden"]), select, button, a, h1, h2, p')) {
    if (el.closest('.ui-table-wrap') || el.closest('.sr-only') || !el.getClientRects().length) continue;
    expect(el.getBoundingClientRect().right, `"${el.textContent?.slice(0, 40)}" sticks out`).toBeLessThanOrEqual(right + 0.5);
  }
};
const click = (el: Element) => page.elementLocator(el).click();
const button = (root: Element, name: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.includes(name) || b.getAttribute('aria-label')?.includes(name));
/** Pick one offer of a search box: type, wait for the list over the page, click it, close the list. */
async function pick(box: string, term: string, name: string) {
  const root = one(`[data-pick-box="${box}"]`), input = root.querySelector('input')!;
  await page.elementLocator(input).fill(term);
  const offer = await vi.waitFor(() => {
    const found = button(root, name);
    if (!found) throw new Error(`"${name}" is not offered`);
    return found;
  });
  offer.scrollIntoView({ block: 'nearest' });
  const r = offer.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  expect(hit && offer.contains(hit), `"${name}" is covered`).toBe(true);
  await click(offer);
  await vi.waitFor(() => expect(button(root, name)!.disabled).toBe(true));
  await act(async () => { input.focus(); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  await vi.waitFor(() => expect(button(root, name)).toBeUndefined());
}
/** Tick values in one of the shared choice lists, then close it. */
async function tick(root: Element, names: string[]) {
  const trigger = root.querySelector('button')!;
  await click(trigger);
  for (const name of names) {
    const row = await vi.waitFor(() => {
      const found = [...root.querySelectorAll('[role="checkbox"]')].find((x) => x.textContent?.includes(name));
      if (!found) throw new Error(`"${name}" is not in the list`);
      return found;
    });
    await click(row);
  }
  await act(async () => { trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  await vi.waitFor(() => expect(root.querySelector('[role="checkbox"]')).toBeNull());
}
const matches = (count: number) => vi.waitFor(() => expect(one('[data-match-count]').getAttribute('data-match-count')).toBe(String(count)), { timeout: 5000 });

const EDITOR = '[data-config-editor]', FORM_PARTS = '[data-config-part], [data-criteria-field], [data-pick-box], [data-chosen], [data-match-bar], input:not([type="hidden"]), select, [data-config-save], [data-config-delete]';

describe('the form of a configuration', () => {
  it.each(SIZES)('%s on a %s: filling it in moves nothing, everything fits, and it saves what was chosen', async (theme, width) => {
    const main = await mount(theme, width, <ConfigEditor config={null} companies={COMPANIES} payItems={PAY_ITEMS} fields={MAIN} moreFields={MORE} />);
    fits(main);
    expect([...main.querySelectorAll('[data-config-part] h2')].map((h) => h.textContent)).toEqual(['A. Configuration Information', 'B. Master Employees', 'C. Employee Eligibility', 'D. Allowed Pay Items', 'E. Monthly Cut-off Day']);
    expect([...main.querySelectorAll('[data-criteria-field]')].map((f) => f.getAttribute('data-criteria-field'))).toEqual(MAIN.map((f) => f.name));
    const box = (part: string) => one(`[data-config-part="${part}"]`).getBoundingClientRect();
    if (width === 'desktop') { expect(box('cutoff').top).toBe(box('pay-items').top); expect(box('cutoff').left).toBeGreaterThan(box('pay-items').right); }
    else expect(box('cutoff').top).toBeGreaterThan(box('pay-items').bottom);
    const day = one<HTMLInputElement>('[data-config-part="cutoff"] input[type="number"]');
    expect(day.getBoundingClientRect().width, 'the day is a short field').toBeLessThan(120);
    // A new configuration takes no late submission, and what happens after the day is greyed out until there is a day.
    const after = main.querySelectorAll<HTMLInputElement>('input[name="afterCutoff"]');
    expect([...after].map((r) => [r.value, r.checked, r.matches(':disabled')])).toEqual([['refuse', true, true], ['late', false, true]]);

    const empty = places(EDITOR, FORM_PARTS);
    const still = (step: string) => expect(places(EDITOR, FORM_PARTS), `the form moved: ${step}`).toEqual(empty);
    await page.elementLocator(main.querySelector('[data-config-part="information"] input')!).fill('Fictional sales commission');
    await tick(one('[data-config-companies]'), [COMPANIES[0].name, COMPANIES[1].name]);
    still('companies chosen, the employees being counted');
    await matches(214);
    still('the employees counted');
    await pick('people', 'fictional', PEOPLE[0].name);
    await pick('people', 'FX-0002', PEOPLE[1].name);
    await pick('people', 'kavitha', PEOPLE[2].name);
    still('people chosen');
    await tick(one('[data-criteria-field="departmentIds"]'), ['Sales and Marketing']);
    await tick(one('[data-criteria-field="employmentStatuses"]'), ['Active', 'Probation']);
    expect(one('[data-criteria-field="departmentIds"]').textContent).toContain('Sales and Marketing');
    await matches(4);
    still('employment details chosen');
    for (const item of PAY_ITEMS) await pick('pay-items', item.code, item.name);
    still('Pay Items chosen');
    await page.elementLocator(day).fill('20');
    await vi.waitFor(() => expect(after[1].matches(':disabled')).toBe(false));
    await click(after[1]);
    await vi.waitFor(() => expect(after[1].checked).toBe(true));
    still('the cut-off day set');
    // The names stand in the part they belong to, each once, and can be taken out again.
    expect([...main.querySelectorAll('[data-config-part="people"] [data-chosen] li')].map((li) => li.textContent?.replace('×', ''))).toEqual(PEOPLE.map((p) => `${p.employeeCode} ${p.name}`));
    await click(button(one('[data-config-part="people"] [data-chosen]'), PEOPLE[2].name)!);
    await vi.waitFor(() => expect(main.querySelectorAll('[data-config-part="people"] [data-chosen] li')).toHaveLength(2));

    // Refused: the reason stands beside the buttons and nothing moves. Then saved, with exactly what was chosen.
    server.settings.mockResolvedValueOnce({ ok: false, code: 'configName' });
    await click(one('[data-config-save]'));
    const refused = await screen.findByRole('alert');
    expect(refused.textContent).toBe(en.payroll.transactionSubmission.error.configName);
    still('a refused save');
    const alert = refused.getBoundingClientRect();
    expect(alert.top).toBeGreaterThanOrEqual(0);
    expect(alert.bottom, 'the reason is on the screen').toBeLessThanOrEqual(window.innerHeight);
    fits(main);
    await click(one('[data-config-save]'));
    await vi.waitFor(() => expect(server.push).toHaveBeenCalledWith('/payroll/setup/transaction-submission'));
    expect(server.settings).toHaveBeenLastCalledWith({ op: 'saveConfig', name: 'Fictional sales commission', active: true, companyIds: ['c-a', 'c-b'], masterEmployeeIds: ['u-1', 'u-2'],
      criteria: { departmentIds: ['departmentIds:Sales and Marketing'], employmentStatuses: ['employmentStatuses:Active', 'employmentStatuses:Probation'] }, componentIds: PAY_ITEMS.map((p) => p.id), cutoffDay: '20', afterCutoff: 'late' });
  });

  it.each(['desktop', 'phone'] as const)('on a %s, "More fields" and "See the list" open in place, and what is above them stays', async (width) => {
    const main = await mount('atelier', width, <ConfigEditor config={null} companies={COMPANIES.slice(0, 1)} payItems={PAY_ITEMS} fields={MAIN} moreFields={MORE} />);
    // The only company there is is chosen already, so the employees are counted at once.
    await matches(214);
    const above = '[data-config-part="information"], [data-config-part="people"], [data-criteria-field]';
    const before = places(EDITOR, above);
    await click(button(main, 'More fields')!);
    await vi.waitFor(() => one('[data-more-fields]'));
    expect(places(EDITOR, above).slice(0, before.length)).toEqual(before);
    expect([...main.querySelectorAll('[data-more-fields] [data-criteria-field]')].map((f) => f.getAttribute('data-criteria-field'))).toEqual(MORE.map((f) => f.name));
    fits(main);
    await click(button(main, 'See the list')!);
    expect((await vi.waitFor(() => one('[data-match-list]'))).textContent).toContain(`FX-0001 ${PEOPLE[0].name}`);
    expect(one('[data-match-list]').textContent).toContain('and 211 more');
    fits(main);
  });
});

describe('the list of configurations', () => {
  it.each(SIZES)('%s on a %s: each row says who submits, for whom and until when, and only the table scrolls sideways', async (theme, width) => {
    const main = await mount(theme, width, await resolved(await SettingsPage({ searchParams: Promise.resolve({}) })));
    fits(main);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Transaction Submission Settings');
    const create = screen.getByRole('link', { name: 'Create Configuration' });
    expect(create.getAttribute('href')).toBe('/payroll/setup/transaction-submission?config=new');
    if (width === 'desktop') expect(create.getBoundingClientRect().left, 'the button stands at the right of the title').toBeGreaterThan(main.getBoundingClientRect().left + 800);
    expect([...main.querySelectorAll('thead th')].map((h) => h.textContent)).toEqual(['Configuration', 'Companies', 'Master Employees', 'Employees covered', 'Pay Items', 'Cut-off Day', 'Status', 'Action']);
    // As it reads on the screen, line by line; the styles write their badges in capitals or not, which says nothing here.
    const cells = (id: string) => [...one(`[data-config-id="${id}"]`).children].map((c) => (c as HTMLElement).innerText.replace(/\s*\n+\s*/g, ' | ').trim().toLowerCase());
    const reads = (id: string, expected: string[]) => expect(cells(id)).toEqual(expected.map((x) => x.toLowerCase()));
    reads('cfg-sales', ['Sales commission', 'Fictional Alpha Trading Sdn Bhd', PEOPLE.map((p) => p.name).join(' | '), 'Sales and Marketing, Active, Full time | 4 employees today', '2', '20 | Not accepted after', 'Active', 'Edit · Deactivate']);
    reads('cfg-review', ['Commission (2) | Please check', 'Fictional Alpha Trading Sdn Bhd | Fictional Beta Logistics Sdn Bhd', 'Fictional Aisyah binti Rahman', 'All employees of the companies | 214 employees today', '1', '15 | Accepted, marked Late', 'Active', 'Edit · Deactivate']);
    reads('cfg-old', ['Old allowance', 'Fictional Beta Logistics Sdn Bhd | Includes 2 other companies you do not administer payroll for', '—', 'All employees of the companies | 1 employee today', '12', 'No cut-off', 'Inactive', 'View']);
    const frame = main.querySelector<HTMLElement>('.ui-table-wrap')!;
    if (width === 'phone') {
      expect(frame.scrollWidth, 'the table scrolls inside its frame').toBeGreaterThan(frame.clientWidth);
      frame.scrollLeft = frame.scrollWidth;
      const toggle = one('[data-config-id="cfg-sales"] [data-config-toggle]').getBoundingClientRect();
      expect(toggle.right, 'the last column can be reached').toBeLessThanOrEqual(frame.getBoundingClientRect().right + 0.5);
    }
    // Who is told, per company, below the list; the monthly cut-off card is gone.
    expect(one('[data-company-settings] h2').textContent).toBe('Who is told about new submissions');
    expect(one('[data-notice-editor]').textContent).toContain('every payroll administrator of this company is told');
  });

  it.each(['desktop', 'phone'] as const)('on a %s, the notes a changed configuration carries stand above its form', async (width) => {
    const main = await mount('atelier', width, await resolved(await SettingsPage({ searchParams: Promise.resolve({ config: 'cfg-review' }) })));
    fits(main);
    const notes = one('[data-config-review]');
    expect(notes.getBoundingClientRect().bottom).toBeLessThanOrEqual(one(EDITOR).getBoundingClientRect().top);
    expect(notes.textContent).toContain('It was made from Commission');
    expect(notes.textContent).toContain('Fictional Alpha Trading Sdn Bhd: 15; Fictional Beta Logistics Sdn Bhd: 20');
    expect(notes.textContent).toContain('Fictional Former Master');
    // Used by a submission: it can be switched off, not deleted, and the page says so.
    expect(one<HTMLButtonElement>('[data-config-delete]').disabled).toBe(true);
    expect(main.textContent).toContain('so it can only be deactivated');
  });
});

describe('starting a submission', () => {
  const CONFIGS = [{ id: 'cfg-early', name: 'Sales commission', cutoffDay: 10, afterCutoff: 'refuse', limited: true, companyIds: ['c-a'] }, { id: 'cfg-open', name: 'Holiday allowance', cutoffDay: null, afterCutoff: 'refuse', limited: false, companyIds: ['c-a', 'c-b'] },
    { id: 'cfg-late', name: 'Meal allowance', cutoffDay: 15, afterCutoff: 'late', limited: false, companyIds: ['c-b'] }];
  it.each(SIZES)('%s on a %s: the chosen configuration says until when, and choosing another moves nothing', async (theme, width) => {
    server.access.mockResolvedValue({ submitCompanies: COMPANIES.slice(0, 2), configs: CONFIGS, reviewCompanyIds: [], myPage: true });
    const main = await mount(theme, width, await resolved(await MyPage({ searchParams: Promise.resolve({ create: '1' }) })));
    fits(main);
    const FORM = '[data-new-submission]', PARTS = 'label, select, input:not([type="hidden"]), button';
    const create = button(one(FORM), 'Create draft')!, choose = one<HTMLSelectElement>(`${FORM} select[name="configId"]`), company = one<HTMLSelectElement>(`${FORM} select[name="companyId"]`);
    const offered = () => [...company.options].map((o) => o.textContent);
    const before = places(FORM, PARTS);
    // 20 November: the cut-off day of the first one was the 10th, and it takes no more.
    expect(one('[data-cutoff-passed]').textContent).toContain('10-Nov-2026');
    expect([create.disabled, offered()]).toEqual([true, [COMPANIES[0].name]]);
    await page.elementLocator(choose).selectOptions('cfg-open');
    await vi.waitFor(() => expect(create.disabled).toBe(false));
    expect(document.querySelector('[data-submit-by]')).toBeNull();
    expect(offered()).toEqual(COMPANIES.slice(0, 2).map((c) => c.name));
    expect(places(FORM, PARTS), 'the form moved').toEqual(before);
    await page.elementLocator(choose).selectOptions('cfg-late');
    await vi.waitFor(() => expect(one('[data-submit-by]').textContent).toContain('15-Nov-2026'));
    await vi.waitFor(() => expect(create.disabled).toBe(false));
    expect(one('[data-submit-by]').textContent).toContain('marked Late');
    expect([document.querySelector('[data-cutoff-passed]'), offered()]).toEqual([null, [COMPANIES[1].name]]);
    await vi.waitFor(() => expect(places(FORM, PARTS), 'the form moved').toEqual(before));
    fits(main);
    // What was sent before stands below, with its mark.
    expect(one('[data-submission-id="sub-1"]').textContent).toContain('Late');
  });
});

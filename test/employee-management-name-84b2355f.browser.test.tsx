/** Board 84b2355f — the page of employee records is called Employee Management. Drawn by a real engine with the app's own styles,
 * in all six languages, on a desktop (1366 px), a tablet (768 px) and a phone (390 px). What only a browser can say:
 *   · the menu row (menu open and collapsed), the page title and the back links show the whole name on one line;
 *   · the screens that name the page show the new name and nothing is cut or pushed out of the screen by it;
 *   · the pictures the reviewer compares with the approved ones (pictures 1 and 2 of the plan).
 * The words themselves are test/employee-management-name-84b2355f.test.ts. Every person, company and figure is invented. */
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, server } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator, useTranslations } from 'next-intl';
import '../app/globals.css';
import '../app/atelier.css';
import '../app/onboarding-workspace.css';
import '../app/lifecycle/v9/workspace.css';
import '../app/lifecycle/contracts/shared-contract.css';
import '../app/lifecycle/probation/probation.css';
import '../app/lifecycle/probation/tracker-parity.css';
import '../app/automation/pcg.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vietnamese from '../messages/vi.json';
import { withAiCentre } from './helpers/ai-centre-messages';
import { communicationsFixture } from './helpers/communications-fixture';
import { blankCase, defaultConfig, progress } from '../lib/onboarding-model';
import { defaultV9CaseFields } from '../lib/lifecycle-v9-case-form';
import { DEFAULT_PROBATION_CONFIG, PROBATION_SETTINGS_FIELD_DEFAULTS } from '../lib/probation-model';

const language = vi.hoisted(() => ({ locale: 'en', messages: null as unknown }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not found'); }, redirect: vi.fn(), usePathname: () => '/admin/personnel', useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock('next-intl/server', () => ({ getTranslations: async (namespace?: string) => createTranslator({ locale: language.locale, messages: language.messages ?? {}, namespace } as never) }));
// next/link is a CommonJS package: without the mark its default would be read as the whole module.
vi.mock('next/link', async () => { const React = await import('react'); return { __esModule: true, default: ({ prefetch: _prefetch, ...props }: { prefetch?: boolean }) => React.createElement('a', props) }; });
vi.mock('../components/intent-link', async () => { const React = await import('react'); const Link = ({ prefetch: _prefetch, prefetchOnIntentOnly: _intent, ...props }: { prefetch?: boolean; prefetchOnIntentOnly?: boolean }) => React.createElement('a', props); return { default: Link, IntentLink: Link }; });
vi.mock('../app/lifecycle/onboarding/v31-actions', () => ({ changeOnboarding: vi.fn(), writeOnboardingNote: vi.fn(), markOnboardingSeen: vi.fn().mockResolvedValue(undefined), searchOnboardingTaUsers: vi.fn().mockResolvedValue({ users: [], error: null }) }));
vi.mock('../app/lifecycle/v9/actions', () => ({ readV9PersonnelPreview: vi.fn().mockResolvedValue({ ok: true, values: {} }), commandV9: vi.fn(), readV9Case: vi.fn().mockResolvedValue({ ok: false, error: 'Salary source unavailable' }), readV9Email: vi.fn(), readV9UpdatedEmail: vi.fn(), readV9Workflow: vi.fn() }));
vi.mock('../app/lifecycle/probation/actions', () => ({ saveSettingsScope: vi.fn(), retireCompanySetting: vi.fn(), refreshCompanySettings: vi.fn() }));
vi.mock('../app/lifecycle/contracts/actions', () => ({ runContractCommand: vi.fn() }));
vi.mock('../app/lifecycle/contracts/shared-actions', () => ({ previewSharedDecision: vi.fn(), readSharedDecisionPreview: vi.fn(), submitSharedDecision: vi.fn(), adoptSharedCase: vi.fn(), recordSharedDecline: vi.fn(), confirmSharedPay: vi.fn(), readSharedPeriods: vi.fn(), readSharedManualWorkflows: vi.fn().mockResolvedValue({ ok: true, value: [] }), startSharedManualWorkflow: vi.fn(), readSharedFallbacks: vi.fn(), readSharedEmailReconciliations: vi.fn() }));
vi.mock('../lib/session', () => ({ getSession: async () => ({ tenantId: 'fixture', roles: ['hr_admin'] }) }));
vi.mock('../lib/authz', () => ({ isAdmin: () => true, canManagePayroll: () => true }));
vi.mock('../core/read', () => ({ myEmploymentIdsAll: async () => [] }));
vi.mock('../core/reporting', () => ({ employeeEaCompanies: async () => [{ companyId: 'company', name: 'Contoh Holdings Sdn Bhd', isCurrent: true }], employeeEaStatement: async () => eaStatement() }));
vi.mock('../packs/payroll/service', () => ({ taxBasisNoticeReferences: async () => [] }));
vi.mock('../lib/payroll-tax-basis-notice-labels', () => ({ taxBasisNoticeStrings: async () => ({}) }));
vi.mock('../components/payroll-tax-basis-notice', () => ({ TaxBasisCorrectionNotice: () => null }));
vi.mock('../components/ui/toast-trigger', () => ({ ToastFromQuery: () => null }));
vi.mock('../app/payroll/statutory-forms/tax-basis-refusal', () => ({ TaxBasisRefusal: () => null, readOrTaxBasisRefusal: async (read: () => Promise<unknown>) => ({ ok: true, value: await read() }) }));
// The EA readiness list reads the form's box register, which sits beside the PDF writer; its fonts come from the server's disk.
vi.mock('../lib/payslip-pdf-fonts', () => ({ bestFaceFor: vi.fn(), embedPayslipFaces: vi.fn(), payslipFaceScripts: vi.fn() }));
vi.mock('../app/payroll/reports/ea/[employmentId]/actions', () => ({ amendEaFieldAction: vi.fn(), clearEaFieldAction: vi.fn() }));

const { Sidebar } = await import('../components/sidebar');
const { PageHeader } = await import('../components/ui');
const { Joiners } = await import('../app/lifecycle/onboarding/joiners');
const { OnboardingCaseView } = await import('../app/lifecycle/onboarding/case-view');
const { OffboardingCaseView } = await import('../app/lifecycle/v9/offboarding-case-view');
const { ProbationTracker } = await import('../app/lifecycle/probation/tracker');
const { SettingsScopeEditor } = await import('../app/lifecycle/probation/settings-scope-editor');
const { SharedContractDetail } = await import('../app/lifecycle/contracts/[caseId]/shared-detail');
const { ContractDecline } = await import('../app/lifecycle/contracts/record-decline');
const { RoleEditor } = await import('../app/admin/security-center/roles/role-editor');
const { default: EaStatementPage } = await import('../app/payroll/reports/ea/[employmentId]/page');

const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const;
type Locale = (typeof LOCALES)[number];
const NAME: Record<Locale, string> = { en: 'Employee Management', ms: 'Pengurusan Pekerja', zh: '员工管理', ta: 'பணியாளர் மேலாண்மை', th: 'การจัดการพนักงาน', vi: 'Quản lý Nhân viên' };
const WORDS = Object.fromEntries(Object.entries({ en, ms, zh, ta, th, vi: vietnamese }).map(([locale, words]) => [locale, withAiCentre(locale, words as unknown as typeof en)])) as Record<Locale, typeof en>;
const WIDTHS = [1366, 768, 390] as const;
const frame = () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

type Look = { locale: Locale; width: number; theme?: 'atelier' | 'classic' | 'monolith' };
async function mount(node: ReactNode, { locale, width, theme = 'atelier' }: Look, menu?: ReactNode): Promise<HTMLElement> {
  cleanup();
  await page.viewport(width, 900);
  document.documentElement.setAttribute('data-ui-theme', theme);
  document.body.style.margin = '0';
  Object.assign(language, { locale, messages: WORDS[locale] });
  await act(async () => {
    render(
      <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={WORDS[locale]} onError={(error) => { throw error; }}>
        <div data-testid="shell" data-app-shell className="flex bg-background text-foreground" style={{ width, minHeight: '100dvh', ...(menu ? { height: '100dvh' } : {}) }}>
          {menu}
          <main data-testid="main" className="min-w-0 flex-1" style={{ boxSizing: 'border-box', padding: width < 640 ? '64px 16px 16px' : '24px 32px' }}>{node}</main>
        </div>
      </NextIntlClientProvider>,
    );
  });
  await frame();
  return screen.getByTestId('main');
}
/** The pictures go into the log as text, once (Chromium's). The other two engines run every check above them. The test window is drawn
 * smaller when it is taller than the real one, so a long page is printed as screens of its own size: those that name the page, two at
 * the most, side by side in the log. */
async function picture(name: string, locale: Locale) {
  if (server.browser !== 'chromium') return;
  const shell = screen.getByTestId('shell'), clip = shell.parentElement!, tall = Math.max(720, Math.round((window.innerWidth * 9) / 16));
  await page.viewport(window.innerWidth, tall);
  window.scrollTo(0, 0);
  await frame();
  const { width, height, top } = shell.getBoundingClientRect(), long = height > tall + 1;
  const parts = long ? [...new Set(naming(screen.getByTestId('main'), locale).map((el) => Math.floor((el.getBoundingClientRect().top - top) / tall)))].sort((a, b) => a - b).slice(0, 2) : [0];
  Object.assign(clip.style, { width: `${width}px`, height: `${tall}px`, overflow: 'hidden' });
  for (const part of parts) {
    shell.style.marginTop = `${-part * tall}px`;
    await frame();
    const called = parts.length > 1 ? `${name}-screen${part + 1}` : name;
    const shot = await page.screenshot({ element: clip, path: `../.vitest-attachments/84b2355f-${called}.png`, animations: 'disabled', scale: 'css', base64: true });
    console.info('EMPLOYEE_MANAGEMENT_PREVIEW ' + JSON.stringify({ name: called, png: shot.base64 }));
  }
  shell.style.marginTop = '';
  Object.assign(clip.style, { width: '', height: '', overflow: '' });
}
/** Every drawn element whose own text names the page. A text for screen readers only has no size, and an option is drawn by its list. */
const naming = (root: Element, locale: Locale) =>
  [...root.querySelectorAll('*')].filter((el) => [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.includes(NAME[locale])) && el.getClientRects().length > 0 && el.tagName !== 'OPTION' && !el.closest('.sr-only'));
/** The lines a text takes, and whether any part of it is cut off by its own box. */
function drawn(element: Element) {
  const range = document.createRange();
  range.selectNodeContents(element);
  // An arrow and a Chinese or Thai word come from different fonts, so their boxes start at slightly different heights on the same line:
  // a new line begins only where the middle of a box is below everything before it.
  let lines = 0, bottom = -Infinity;
  for (const rect of [...range.getClientRects()].filter((r) => r.width > 0).sort((x, y) => x.top - y.top)) {
    if ((rect.top + rect.bottom) / 2 > bottom) lines++;
    bottom = Math.max(bottom, rect.bottom);
  }
  const box = element as HTMLElement;
  return { lines, cut: getComputedStyle(box).overflowX !== 'visible' && box.scrollWidth > box.clientWidth + 1, rect: range.getBoundingClientRect() };
}
/** The innermost element that carries exactly this text. */
const carrying = (root: Element, text: string) => [...root.querySelectorAll('*')].filter((el) => el.textContent?.trim() === text && ![...el.children].some((child) => child.textContent?.trim() === text)).at(0)!;

// ---------------------------------------------------------------- the menu, the page and the back links (picture 1)

function EmployeeRecords() {
  const list = useTranslations('people.list'), detail = useTranslations('people.detail'), wizard = useTranslations('people.wizard');
  return (
    <div className="space-y-8">
      <div data-testid="page-title"><PageHeader title={list('adminTitle')} /></div>
      <div data-testid="record"><PageHeader title="Aina Contoh" description="CH-0067 · Accountant · Finance" back={{ href: '/admin/personnel', label: detail('backToPersonnelAdmin') }} /></div>
      <div data-testid="form"><PageHeader title={wizard('title')} back={{ href: '/admin/personnel', label: wizard('backLabel') }} /></div>
    </div>
  );
}
/** The menu's own row: the page's back links lead to the same address. */
const menuRow = () => [...document.querySelectorAll<HTMLAnchorElement>('a[href="/admin/personnel"]')].find((link) => !link.closest('main')) ?? null;
/** Opens the menu the way a person does: on a phone its button first, then the People module. */
async function openMenu(locale: Locale, width: number) {
  if (width < 640) await act(async () => { fireEvent.click(document.querySelector<HTMLButtonElement>('.atelier-mobile-toggle, [data-mobile-navigation-toggle]')!); });
  if (!menuRow()) await act(async () => { fireEvent.click(screen.getByRole('button', { name: WORDS[locale].nav.modulePeople })); });
  await waitFor(() => expect(menuRow()).not.toBeNull());
  menuRow()!.scrollIntoView({ block: 'nearest' });
  await frame();
  return menuRow()!;
}
function expectWholeName(row: Element, name: string, width: number) {
  const label = carrying(row, name) ?? row, seen = drawn(label);
  expect(label.textContent?.trim()).toBe(name);
  expect(seen.cut, 'the name is cut').toBe(false);
  expect(seen.lines, 'the name takes one line').toBe(1);
  expect(seen.rect.left).toBeGreaterThanOrEqual(0);
  expect(seen.rect.right).toBeLessThanOrEqual(width + 0.5);
}

describe('the menu, the page title and the back links', () => {
  it.each(LOCALES)('%s: the whole name on one line, menu open and collapsed, at 1366, 768 and 390 px', async (locale) => {
    for (const width of WIDTHS) for (const collapsed of [false, true]) {
      const main = await mount(<EmployeeRecords />, { locale, width }, <Sidebar isAdmin canApprove canAccessTeam onboardingAccess enabledModules={null} defaultCollapsed={collapsed} />);
      const named = within(main);
      expectWholeName(named.getByRole('heading', { level: 1, name: NAME[locale] }), NAME[locale], width);
      expect(drawn(within(screen.getByTestId('record')).getByRole('link')).lines).toBe(1);
      expect(within(screen.getByTestId('record')).getByRole('link').textContent).toBe(`← ${NAME[locale]}`);
      const back = within(screen.getByTestId('form')).getByRole('link');
      expect(back.textContent).toContain(NAME[locale]);
      expect(drawn(back).lines).toBe(1);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      const pictured = locale === 'en' || locale === 'ta';
      if (pictured && !collapsed) await picture(`page-${width}-${locale}`, locale);
      expectWholeName(await openMenu(locale, width), NAME[locale], width);
      expect(menuRow()!.getAttribute('aria-current')).toBe('page');
      if (pictured && (width >= 640 || !collapsed)) await picture(`menu-${collapsed ? 'collapsed' : 'open'}-${width}-${locale}`, locale);
    }
  }, 60_000);

  it.each(['classic', 'monolith'] as const)('%s theme: the longest name fits the menu too', async (theme) => {
    for (const width of [1366, 390] as const) {
      await mount(<EmployeeRecords />, { locale: 'ta', width, theme }, <Sidebar isAdmin canApprove canAccessTeam onboardingAccess enabledModules={null} defaultCollapsed={false} />);
      expectWholeName(await openMenu('ta', width), NAME.ta, width);
    }
  }, 60_000);
});

// ---------------------------------------------------------------- the other screens (picture 2)

const TODAY = '2026-12-01', AT = '2026-12-01T02:00:00Z';
const none = vi.fn();
const id = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function joiner() {
  const config = defaultConfig('owner');
  config.v9ChecklistRevision = 1; config.v9CaseFields = defaultV9CaseFields('onb');
  const env = { today: TODAY, now: AT, id: () => 'history', nextNumber: () => '', leave: {}, taskLoads: {}, lastTaskAssignment: {}, pendingApprovals: {}, lifetimeApprovals: {}, users: ['owner'] };
  const c = blankCase('joiner', 'OB-0042', 'draft', { fullName: 'Aina Contoh', joinDate: '2026-12-14' }, env);
  c.personnelStatus = 'Draft';
  return { c, config, detail: { case: c, config, revision: 1, actor: { id: 'owner', name: 'Fictional HR', module: true, hr: true, master: false }, directory: [], labels: {}, notes: [], availability: {}, today: TODAY, canOpenRequisition: false } };
}
function joinersList() {
  const { c, config } = joiner(), options = { businessGroup: [], company: [], department: [], title: [], grade: [], employmentType: [], supervisor: [] };
  const rows = [{ case: c, revision: 1, isNew: false, progress: progress(config, c) }];
  return <Joiners rows={rows as never} display={{ today: TODAY, latestSync: AT }} config={config} options={options as never} />;
}
function tracker() {
  const part = (over: object) => ({ id: 'part', type: 1, cycle: 1, state: 'issued', dueOn: '2026-12-10', managerSubmittedAt: null, staffSubmittedAt: null, acknowledgedAt: null, scoreBand: null, override: false, waitingRole: 'lm', waitingName: 'Fictional Manager', ...over });
  const row = { id: 'case-one', employmentId: 'employment-one', companyId: 'company', revision: 1, employeeName: 'Aina Contoh', employeeCode: 'CH-0067', title: 'Accountant', businessGroupId: 'g1', businessGroup: 'Contoh Group', businessUnitId: 'u1', businessUnit: 'Contoh Unit', departmentId: 'd1', department: 'Finance', pbpUserId: null, grade: '12', startOn: '2026-10-01', endOn: '2027-03-31', planMonths: 6, planFlag: false, extensionCount: 0, extensionMax: 2, action: null, startStatus: null, state: 'in_review', kpiAcknowledged: false, canOpen: true, letterWaiting: null, lowBand: null, parts: [part({})] };
  const data = { options: { businessGroups: [{ id: 'g1', name: 'Contoh Group' }], businessUnits: [{ id: 'u1', name: 'Contoh Unit' }], departments: [{ id: 'd1', name: 'Finance' }], grades: ['12'], pbps: [], states: [], facets: [] }, total: 1, offset: 0, limit: 50, hasMore: false, totals: { overdue: 0, end_passed: 0, ending14: 0, low_result: 0, kpi_submit: 1, kpi_ack: 0, overridden: 0 }, rows: [row] };
  return <div className="v9-workspace probation"><ProbationTracker data={data as unknown as ComponentProps<typeof ProbationTracker>['data']} filters={{}} configure={false} today={TODAY} /></div>;
}
function probationSettings() {
  const data = { ...structuredClone(DEFAULT_PROBATION_CONFIG), ...PROBATION_SETTINGS_FIELD_DEFAULTS, eligibleGrades: ['JG 12', 'JG 13'], plans: [{ months: 6, midpointMonths: 3 }], postingApproverGroupId: id(1), overrides: [] };
  const published = { id: id(2), settingKey: id(3), scope: 'standard', version: 1, state: 'published', name: 'Group standard', companyIds: [], data, publishedAt: AT, createdAt: AT, reason: null };
  const view = { canConfigure: true, truncated: false, members: [], groups: [{ id: id(1), name: 'Fictional People Ops' }], companies: [{ id: id(4), name: 'Contoh Retail Sdn Bhd', settingsVersion: 1, provenance: null, memberKey: null, current: true, data: null }], standard: { settingKey: id(3), scope: 'standard', name: 'Group standard', latestVersion: 1, latestState: 'published', published, draft: null }, companySettings: [] };
  const options = { businessGroups: [], grades: ['JG 12', 'JG 13'], companies: [{ id: id(4), name: 'Contoh Retail Sdn Bhd' }], users: [], departments: [], businessUnits: [] };
  return <div className="v9-workspace probation"><div className="pcg v9-stack"><SettingsScopeEditor {...({ view, options, selection: null, live: { live: 1, total: 1 } } as unknown as ComponentProps<typeof SettingsScopeEditor>)} /></div></div>;
}
function contractCase() {
  const hash = 'a'.repeat(64), period = { startOn: '2026-01-01', endOn: '2026-12-31' };
  const source = { employmentId: id(5), companyId: id(4), personId: id(5), name: 'Daniel Contoh', employeeId: 'CH-0071', designation: 'Store Manager', grade: 'G12', department: 'Retail Operations', businessGroup: 'Contoh Group', company: 'Contoh Retail Sdn Bhd', manager: 'Fictional Manager', signatoryName: 'Fictional People BP', signatoryTitle: 'People Business Partner', ...period, salaryCents: '480000', allowanceCents: '0', allowanceComponentId: null, sourceRevision: hash, ended: false, sourceIssue: null, contractNumber: 4, periodRevision: hash, departmentId: null, jobTitle: 'Store Manager', businessUnitId: null };
  const flow = { version: 2, revision: 5, stage: 'open', period: { id: 'period', ...period, number: '4', sourceRevision: hash }, decision: null, decisionHistory: [], flags: [], lastActivityAt: AT, posting: null, payConfirmation: null, offboardingId: null, declined: null };
  const reasons = [{ code: 'contract_expiry', label: 'Contract expiry', category: 'involuntary' }];
  const workspace = { view: { id: id(6), caseNumber: 'CT-0041', companyId: id(4), employmentId: id(5), permissions: ['view', 'seePay', 'decide', 'manual'], source, sourceCurrent: true, flow, legacyState: 'open', sourceConflict: null, cutoverAvailable: false }, approvals: [], letters: [], runs: [], ending: null, postingSummary: null, attention: null, reasons, activity: [], waiting: null, periods: { total: 1, rows: [{ id: id(6), caseNumber: 'CT-0041', ...period, contractNumber: 4, stage: 'open', legacyState: 'open', shared: true, current: true }] }, legacyReadable: false, canOpenPersonnel: true };
  return (
    <div className="v9-workspace v9-workspace-global">
      <SharedContractDetail workspace={workspace as unknown as ComponentProps<typeof SharedContractDetail>['workspace']} today={TODAY} />
      <ContractDecline caseId={id(6)} revision={5} reasons={reasons as unknown as ComponentProps<typeof ContractDecline>['reasons']} />
    </div>
  );
}
function offboardingCase() {
  const { c, config } = communicationsFixture('off');
  Object.assign(c, { contractSharedSourceCaseId: id(6), contractSharedNoticeReviewRequired: true });
  return <div className="v9-workspace v9-workspace-global"><OffboardingCaseView c={c} config={config} users={[]} actor={{ id: 'hr', name: 'Fictional HR' }} personnelWritableKeys={['mobile']} busy={false} command={vi.fn().mockResolvedValue({ ok: false, error: '' })} onDocument={none} onReason={none} onOpenWorkflow={none} onBack={none} today={TODAY} /></div>;
}
function role() {
  const action = vi.fn();
  return <RoleEditor {...({ previewAction: action, saveAction: action, revision: id(8), mode: 'view', kind: 'custom', group: { id: id(12), name: 'Fictional HR Clerks', retired: false, systemAdministrator: false, grants: [{ capabilityId: 'workforce.view', companyId: null }] }, groups: [{ id: id(12), name: 'Fictional HR Clerks' }], catalog: [{ id: 'workforce.view', scope: 'company', supported: true }, { id: 'workforce.maintain', scope: 'company', supported: true }], members: [], users: [], companies: [{ id: id(4), label: 'Contoh Retail Sdn Bhd' }], capabilityLabels: {} } as unknown as ComponentProps<typeof RoleEditor>)} />;
}
/** A statement whose form has two empty boxes: one is filled in on the Profile tab, one on Bank & Statutory. */
function eaStatement() {
  const zero = (...names: string[]) => Object.fromEntries(names.map((name) => [name, 0]));
  return {
    year: '2026', statutoryVersion: '2026', employerId: 'company', employer: { name: 'Contoh Holdings Sdn Bhd', eNumber: null }, overrides: [], taxBasisCorrections: [],
    employee: { name: 'Aina Contoh', ic: null, passport: null, taxNo: null, epfNo: 'EPF-CONTOH', socsoNo: 'SOCSO-CONTOH', hiredOn: '2024-01-01', terminatedOn: null, jobTitle: 'Accountant', employeeNo: 'CH-0067', category: 1, children: 0 },
    partB: { ...zero('bonus', 'allowances', 'directorFee', 'tipsPerquisites', 'taxBorneByEmployer', 'esos', 'gratuity', 'arrears', 'benefitsInKind', 'livingAccommodation', 'unapprovedFundRefund', 'compensation', 'exemptAllowances'), grossSalary: 48000, gross: 48000 },
    partC: zero('pension', 'annuity', 'total'), partD: zero('mtd', 'cp38', 'zakat', 'donations', 'tp1Relief', 'zakatOther', 'childRelief'), partE: { fundName: 'KWSP', epf: 5280, socso: 236, eis: 95, skbbk: 0 },
    routing: { unmapped: [], active: true, fromYear: 2026, nonCashComplete: true },
  };
}
const eaForm = () => EaStatementPage({ params: Promise.resolve({ employmentId: id(5) }), searchParams: Promise.resolve({ year: '2026' }) });

type Screen = { name: string; node: () => ReactNode | Promise<ReactNode>; open?: (main: HTMLElement, words: typeof en) => void; says: (words: typeof en) => string[] };
const SCREENS: Screen[] = [
  { name: 'onboarding-joiners', node: joinersList, says: (w) => [w.onboardingV31.copy.c75902b9bc190, w.onboardingV31.copy.cbf600646c36d] },
  { name: 'onboarding-case', node: () => { const { detail } = joiner(); return <div className="v9-workspace v9-workspace-global"><OnboardingCaseView detail={detail as never} registerHref="/lifecycle/v9" /></div>; }, says: (w) => [w.onboardingV31.copy.c36bd513dc20c, w.onboardingV31.copy.ce0170ffe8375] },
  { name: 'probation-tracker', node: tracker, says: (w) => [w.probation.tracker.intro, w.probation.tracker.hints.grade] },
  { name: 'probation-settings', node: probationSettings, says: (w) => [w.probationConfig.settings.whoHelp, w.probationConfig.settings.plansHelp] },
  { name: 'contract-case', node: contractCase, open: (main, w) => fireEvent.click(within(main).getByRole('button', { name: contractWord(w, 'End') })), says: (w) => [w.contractShared.c6884ece84aae, w.contractShared.ce6f07521c609, w.contractShared.c85b435be8744] },
  { name: 'offboarding-case', node: offboardingCase, open: (main) => { const tabs = within(main).getAllByRole('tab'); fireEvent.click(tabs[tabs.length - 1]); }, says: (w) => [w.contractShared.c614f0a9d2cb7, w.personnelCompletion.pmTitle, pushOne(w)] },
  { name: 'payroll-ea-form', node: eaForm, says: (w) => [w.payroll.ea.readiness.whereProfile, w.payroll.ea.readiness.whereStatutory] },
  { name: 'roles', node: role, says: (w) => [w.accessRoles.matrix.rows.employeeRecords] },
];
/** The button that sends one ticked change to the page's record. */
const pushOne = (words: typeof en) => (createTranslator({ locale: language.locale, messages: words, namespace: 'personnelCompletion' } as never) as unknown as (key: string, values: { count: number }) => string)('pushSelected', { count: 1 });
/** The label of a Contract button in a language: the English word's own entry. */
const contractWord = (words: typeof en, english: string) => {
  const key = (Object.entries(en.contractShared) as [keyof typeof en.contractShared, string][]).find(([, text]) => text === english)![0];
  return words.contractShared[key] as string;
};
const scrolls = (el: Element | null): boolean => !!el && (/(auto|scroll)/.test(getComputedStyle(el).overflowX) || scrolls(el.parentElement));

describe('the screens that name the page', () => {
  it.each(SCREENS.flatMap((item) => LOCALES.map((locale) => [item.name, locale, item] as const)))('%s, %s: the new name is there, whole, at every width', async (_name, locale, item) => {
    const words = WORDS[locale], pictured = locale === 'en' || locale === 'ta';
    // Two languages at every width (the shortest reading and the longest name); the others on the phone, where a name is cut first.
    for (const width of pictured ? WIDTHS : [390]) {
      Object.assign(language, { locale, messages: words });
      const main = await mount(await item.node(), { locale, width });
      if (item.open) await act(async () => { item.open!(main, words); });
      const text = main.textContent ?? '';
      for (const sentence of item.says(words)) {
        expect(sentence).toContain(NAME[locale]);
        expect(text, sentence).toContain(sentence);
      }
      expect(text).not.toMatch(/personnel management/i);
      // Whatever names the page stays inside the screen, or inside a part that scrolls (a wide table).
      const named = naming(main, locale);
      expect(named.length).toBeGreaterThan(0);
      for (const el of named) {
        const seen = drawn(el);
        expect(seen.cut, el.textContent!).toBe(false);
        if (!scrolls(el)) expect(seen.rect.right, el.textContent!).toBeLessThanOrEqual(width + 0.5);
      }
      if (pictured) await picture(`${item.name}-${width}-${locale}`, locale);
    }
  }, 60_000);
});

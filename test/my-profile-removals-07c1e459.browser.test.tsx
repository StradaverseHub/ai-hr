/** Board 07c1e459, first part — My Profile without the payslip list, the two attendance links, Assistant data and private cases,
 * and the left menu without "My private cases", drawn by a real engine with the app's own styles, on a desktop and on a 375 px
 * phone, in every theme and in Tamil. The page function runs for real; what its reads would answer is a fixture with two released
 * payslips, so a list that came back would have something to show. What only a browser can say:
 *   · nothing of the removed parts can be seen under any tab, and no empty box or gap is left where they stood;
 *   · nothing sticks out sideways;
 *   · the pictures the reviewer compares with the approved ones.
 * The same for every address (?tab=…) is test/r401-monolith-dashboard-profile.dom.test.tsx; the menu per role is
 * test/private-cases-sidebar.dom.test.tsx. Every person, company and figure is invented. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import { withAiCentre } from './helpers/ai-centre-messages';
import { EMPLOYMENT, clearLook, mountProfile, printPicture, profileFacts, profileRecord, profileWorkspace, releasedPayslips, type Look } from './helpers/my-profile-page';
import { resolveEssVisibleIds } from '../lib/personnel-ess-visibility';

const language = vi.hoisted(() => ({ locale: 'en', messages: null as unknown }));
vi.mock('next/navigation', () => ({ redirect: vi.fn(), usePathname: () => '/me', useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock('next-intl/server', () => ({ getTranslations: async (namespace?: string) => createTranslator({ locale: language.locale, messages: language.messages ?? en, namespace } as never) }));
// next/link is a CommonJS package: without the mark its default would be read as the whole module.
vi.mock('next/link', async () => { const React = await import('react'); return { __esModule: true, default: ({ prefetch: _prefetch, ...props }: { prefetch?: boolean }) => React.createElement('a', props) }; });
vi.mock('../components/intent-link', async () => { const React = await import('react'); const Link = ({ prefetch: _prefetch, prefetchOnIntentOnly: _intent, ...props }: { prefetch?: boolean; prefetchOnIntentOnly?: boolean }) => React.createElement('a', props); return { default: Link, IntentLink: Link }; });
vi.mock('../lib/session', () => ({ getSession: async () => ({ tenantId: 'fixture', roles: [], entitlements: { scopedModules: {} } }) }));
vi.mock('../lib/profile-policy-fingerprint', () => ({ profileVisibilityFingerprint: () => 'fixture' }));
vi.mock('../core/entitlements', () => ({ isModuleEnabledOrFalse: (_s: unknown, module: string) => module !== 'lifecycle', getSetting: () => null }));
vi.mock('../core/profile-edit-policy', () => ({ readProfilePresentationPolicy: async () => ({ ctx: {}, visible: resolveEssVisibleIds('all') }) }));
vi.mock('../core/person-photo', () => ({ ownPhotoSubmissionAllowed: () => true }));
vi.mock('../app/me/own-photo-action', () => ({ saveOwnPhotoAction: vi.fn() }));
vi.mock('../core/read', () => ({
  myOwnEmploymentSubjects: async () => [{ employmentId: EMPLOYMENT, company: 'Contoh Holdings Sdn Bhd', employeeCode: 'CH-0142' }], myPayslips: async () => releasedPayslips,
  myTaxRelief: async () => ({ year: 2026, rows: [], ytd: 0 }), myTaxReliefEmploymentIds: async () => [EMPLOYMENT], myEmploymentIdsAll: async () => [{ employmentId: EMPLOYMENT, company: 'Contoh Holdings Sdn Bhd' }],
}));
vi.mock('../core/loans', () => ({ listLoansForEmployment: async () => [] }));
vi.mock('../core/profile', () => ({ myProfileChangeRequests: async () => [] }));
vi.mock('../core/offboarding', () => ({ myResignation: async () => null }));
vi.mock('../packs/lifecycle/service', () => ({ resignationEmployeeView: async () => null }));
vi.mock('../components/resignation/employee', () => ({ EmployeeResignation: () => null }));
vi.mock('../packs/leave/service', () => ({ serviceYearsMonthsDaysAt: () => ({ years: 4, months: 2, days: 10 }) }));
vi.mock('../core/profile-edit', () => ({ readOwnProfileWorkspace: async () => profileWorkspace() }));
vi.mock('../core/own-profile-edit-seed', () => ({ ownProfileEditSeed: async () => null }));
vi.mock('../core/profile-view', () => ({ readOwnProfileFacts: async () => profileFacts() }));
vi.mock('../app/me/record', () => ({ myProfileRecord: async () => profileRecord }));
vi.mock('../app/me/review-card', () => ({ MeReviewCard: () => null }));
vi.mock('../app/me/actions', () => ({ mySubmitResignation: vi.fn(), myWithdrawResignation: vi.fn() }));
vi.mock('../app/me/profile-edit-actions', () => ({ saveMyProfileEditAction: vi.fn(), readMyProfileMovementAction: vi.fn() }));
vi.mock('../app/auth-actions', () => ({ logoutAction: async () => {} }));
vi.mock('../app/ui-theme-actions', () => ({ setUiTheme: async () => ({ ok: true }) }));

const { default: MePage } = await import('../app/me/page');
const { Sidebar } = await import('../components/sidebar');
const { UserMenu } = await import('../components/user-menu');

type Catalogue = typeof en;
const WORDS: Record<string, Catalogue> = { en: withAiCentre('en', en), ta: withAiCentre('ta', ta as unknown as Catalogue) };
const TABS = ['profile', 'family', 'job', 'careerMovement', 'attendance', 'bankStatutory', 'payroll', 'leave', 'documents', 'qualification', 'others'] as const;
const THEMES = ['atelier', 'classic', 'monolith'] as const;

async function open(tab: string, look: Omit<Look, 'locale' | 'messages'> & { locale?: 'en' | 'ta' }, withMenus = false) {
  const locale = look.locale ?? 'en', messages = WORDS[locale];
  Object.assign(language, { locale, messages });
  const body = await MePage({ searchParams: Promise.resolve({ tab }) });
  const rail = withMenus ? <Sidebar isAdmin={false} enabledModules={null} defaultCollapsed={false} /> : undefined;
  return mountProfile(<>{withMenus && <div className="mb-3 flex justify-end"><UserMenu name="Aisyah Contoh" employeeCode="CH-0142" employed /></div>}{body}</>, { ...look, locale, messages }, rail);
}
const shown = (el: Element) => el.getClientRects().length > 0;

afterEach(async () => { cleanup(); clearLook(); await page.viewport(1280, 720); });

describe('nothing of the removed parts can be seen', () => {
  it.each(THEMES.flatMap((theme) => ([375, 1360] as const).map((width) => [theme, width] as const)))('%s at %i px, under every tab', async (theme, width) => {
    const main = await open('profile', { theme, width });
    const column = main.firstElementChild as HTMLElement;
    for (const tab of TABS) {
      await act(async () => { fireEvent.click(screen.getByRole('tab', { name: en.people.detail.tabs[tab] })); });
      const links = [...main.querySelectorAll<HTMLAnchorElement>('a[href]')].filter(shown).map((a) => a.getAttribute('href')!);
      expect(links.filter((href) => /^\/(me\/payslip|attendance|assistant|me\/cases|cases)/.test(href)), tab).toEqual([]);
      // Assistant data and private cases were the last cards of the page: the tabs are the last thing on it again, and the
      // page ends where they end.
      const parts = [...column.children].filter(shown), last = parts.at(-1)!;
      expect(last.querySelector('[role="tablist"]'), tab).not.toBeNull();
      expect(column.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom, tab).toBeLessThanOrEqual(0.5);
      // An emptied card would leave a box with nothing in it.
      const panel = screen.getByRole('tabpanel');
      for (const box of panel.querySelectorAll('.rounded-xl, .rounded-lg, .rounded-md')) if (shown(box) && !box.matches('input, select, textarea, button, p')) expect(box.textContent?.trim(), `${tab}: an empty box`).not.toBe('');
      expect(document.documentElement.scrollWidth, `${tab}: the page slides sideways`).toBeLessThanOrEqual(width);
    }
    // What stays is there: Payroll keeps the current pay and TP1, Documents the EA statement of the year.
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: en.people.detail.tabs.payroll })); });
    expect(shown(screen.getByRole('link', { name: `${en.me.manageTp1} →` }))).toBe(true);
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: en.people.detail.tabs.documents })); });
    expect(shown(screen.getByRole('link', { name: en.me.eaDownloadPdf }))).toBe(true);
  });

  it.each(['en', 'ta'] as const)('%s: neither menu has a row for private cases or Assistant data', async (locale) => {
    await open('profile', { width: 1360, locale }, true);
    const words = WORDS[locale];
    await act(async () => { fireEvent.click(document.querySelector('[aria-haspopup="menu"]')!); });
    const rows = [...document.querySelectorAll('[role="menuitem"]')].filter(shown);
    expect(rows.map((row) => row.textContent?.trim())).toEqual([words.topbar.viewProfile, words.topbar.homePreferences, words.onboarding.launch, words.auth.logout]);
    const all = [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].map((a) => a.getAttribute('href')!);
    // AI Centre keeps its own row; what is gone is the way into its privacy view.
    expect(all.filter((href) => /^\/(assistant\?|me\/cases|cases)/.test(href))).toEqual([]);
    expect(all).toContain('/me');
    expect(document.body.textContent).not.toContain(words.nav.myPrivateCases);
  });
});

// The reviewer cannot open the page, so it is printed: with both menus on a desktop, as the approved picture shows it, and the
// two tabs that lost something. The approved pictures are in the item's plan (revision 3, "After").
describe('the pictures', () => {
  it.each([
    ['menus-desktop', 'profile', 1360, 'en', false], ['menus-desktop-dark', 'profile', 1360, 'en', true], ['menus-desktop-tamil', 'profile', 1360, 'ta', false],
    ['payroll-desktop', 'payroll', 1360, 'en', false], ['payroll-phone', 'payroll', 375, 'en', false], ['payroll-phone-tamil', 'payroll', 375, 'ta', false],
    ['attendance-desktop', 'attendance', 1360, 'en', false], ['attendance-phone-tamil', 'attendance', 375, 'ta', false],
  ] as const)('%s', async (name, tab, width, locale, dark) => {
    const menus = name.startsWith('menus');
    const main = await open(tab, { width, locale, dark }, menus);
    if (menus) await act(async () => { fireEvent.click(document.querySelector('[aria-haspopup="menu"]')!); });
    await printPicture('MY_PROFILE_REMOVALS_PREVIEW', name, menus ? screen.getByTestId('shell') : main, menus ? 1 : 2);
  });
});

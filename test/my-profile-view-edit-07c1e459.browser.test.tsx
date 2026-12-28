/** Board 07c1e459, second part — viewing, editing and the photo of My Profile, drawn by real engines with the app's own styles. The
 * page function runs for real; what its reads would answer is invented. What only a browser can say:
 *   · nothing on the page moves while somebody types, chooses, enters something that does not apply, or puts a value back;
 *   · a field is as tall in View as in Edit, whether it may be changed or not;
 *   · a locked value can be read on its grey ground, in every theme, light and dark;
 *   · a hidden number is selected as a whole by a click and typed over with real keys;
 *   · the photo works with the keyboard, and a refusal moves nothing in its window;
 *   · the pictures the reviewer compares with the approved ones.
 * What is saved, marked and spoken is test/employee-profile-editor.dom.test.tsx; the photo's course is test/own-photo.dom.test.tsx. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import { withAiCentre } from './helpers/ai-centre-messages';
import { DEPENDANT, EMPLOYMENT, REQUEST, clearLook, mountProfile, printPicture, profileFacts, profileRecord, profileWorkspace, releasedPayslips, type Look } from './helpers/my-profile-page';
import { resolveEssVisibleIds } from '../lib/personnel-ess-visibility';

const state = vi.hoisted(() => ({ locale: 'en', messages: null as unknown, requests: [] as unknown[], send: vi.fn(), save: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn(), usePathname: () => '/me', useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock('next-intl/server', () => ({ getTranslations: async (namespace?: string) => createTranslator({ locale: state.locale, messages: state.messages ?? en, namespace } as never) }));
// next/link is a CommonJS package: without the mark its default would be read as the whole module.
vi.mock('next/link', async () => { const React = await import('react'); return { __esModule: true, default: ({ prefetch: _prefetch, ...props }: { prefetch?: boolean }) => React.createElement('a', props) }; });
vi.mock('../lib/session', () => ({ getSession: async () => ({ tenantId: 'fixture', roles: [], entitlements: { scopedModules: {} } }) }));
vi.mock('../lib/profile-policy-fingerprint', () => ({ profileVisibilityFingerprint: () => 'fixture' }));
vi.mock('../core/entitlements', () => ({ isModuleEnabledOrFalse: (_s: unknown, module: string) => module !== 'lifecycle', getSetting: () => null }));
vi.mock('../core/profile-edit-policy', () => ({ readProfilePresentationPolicy: async () => ({ ctx: {}, visible: resolveEssVisibleIds('all') }) }));
vi.mock('../core/person-photo', () => ({ ownPhotoSubmissionAllowed: () => true }));
vi.mock('../app/me/own-photo-action', () => ({ saveOwnPhotoAction: state.send }));
vi.mock('../core/read', () => ({
  myOwnEmploymentSubjects: async () => [{ employmentId: EMPLOYMENT, company: 'Contoh Holdings Sdn Bhd', employeeCode: 'CH-0142' }], myPayslips: async () => releasedPayslips,
  myTaxRelief: async () => ({ year: 2026, rows: [], ytd: 0 }), myTaxReliefEmploymentIds: async () => [EMPLOYMENT], myEmploymentIdsAll: async () => [{ employmentId: EMPLOYMENT, company: 'Contoh Holdings Sdn Bhd' }],
}));
vi.mock('../core/loans', () => ({ listLoansForEmployment: async () => [] }));
vi.mock('../core/profile', () => ({ myProfileChangeRequests: async () => state.requests }));
vi.mock('../core/offboarding', () => ({ myResignation: async () => null }));
vi.mock('../packs/lifecycle/service', () => ({ resignationEmployeeView: async () => null }));
vi.mock('../components/resignation/employee', () => ({ EmployeeResignation: () => null }));
vi.mock('../packs/leave/service', () => ({ serviceYearsMonthsDaysAt: () => ({ years: 4, months: 2, days: 10 }) }));
// Full name, birthday, gender and marital status are HR's to change in this company; bank details need a document.
const LOCKED = ['fullname', 'dateofbirth', 'gender', 'nationality'].map((name) => `profile.personal_details.${name}`);
const ACCOUNT = 'bank_statutory.bank_information.bankaccountno', HOLDER = 'bank_statutory.bank_information.customholdername', HOLDER_ON = 'bank_statutory.bank_information.enablecustomholdername';
const PREFERRED = 'profile.personal_details.preferredname', MARITAL = 'profile.personal_details.maritalstatus', PHONE = 'profile.contact_and_permanent_address.phone', RELATIONSHIP = `dependent:${DEPENDANT}:family.family_and_dependents.relationship`, SCHOOL = `dependent:${DEPENDANT}:family.family_and_dependents.schoolname`;
const ADDRESS = 'profile.contact_and_permanent_address.permanentaddressline1';
vi.mock('../core/profile-edit', () => ({ readOwnProfileWorkspace: async () => { const all = profileWorkspace(); return { ...all, editable: all.editable.filter((id) => !LOCKED.includes(id)), approvals: { [ACCOUNT]: { required: true, attachmentRequired: true } } }; } }));
vi.mock('../core/own-profile-edit-seed', () => ({ ownProfileEditSeed: async () => null }));
vi.mock('../core/profile-view', () => ({ readOwnProfileFacts: async () => profileFacts() }));
vi.mock('../app/me/record', () => ({ myProfileRecord: async () => profileRecord }));
vi.mock('../app/me/review-card', () => ({ MeReviewCard: () => null }));
vi.mock('../app/me/actions', () => ({ mySubmitResignation: vi.fn(), myWithdrawResignation: vi.fn() }));
vi.mock('../app/me/profile-edit-actions', () => ({ saveMyProfileEditAction: state.save, readMyProfileMovementAction: vi.fn() }));

const { default: MePage } = await import('../app/me/page');

type Catalogue = typeof en;
type Tab = keyof Catalogue['people']['detail']['tabs'];
const WORDS: Record<string, Catalogue> = { en: withAiCentre('en', en), ta: withAiCentre('ta', ta as unknown as Catalogue) };
const THEMES = ['atelier', 'classic', 'monolith'] as const;
// Light and dark are measured in the same mount: the page is drawn once and the ground changed under it.
const LOOKS: { theme: (typeof THEMES)[number]; width: number; locale: 'en' | 'ta' }[] = [
  ...THEMES.flatMap((theme) => [1366, 768, 390].map((width) => ({ theme, width, locale: 'en' as const }))),
  { theme: 'atelier', width: 1366, locale: 'ta' }, { theme: 'atelier', width: 390, locale: 'ta' },
];
const named = (look: (typeof LOOKS)[number]) => `${look.theme} at ${look.width} px in ${look.locale}`;
const inBoth = async (check: (ground: string) => void) => { for (const dark of [false, true]) { document.documentElement.classList.toggle('dark', dark); await settled(); check(dark ? 'dark' : 'light'); } document.documentElement.classList.remove('dark'); await settled(); };

async function open(look: Omit<Look, 'locale' | 'messages'> & { locale?: 'en' | 'ta' }, tab: Tab = 'profile') {
  const locale = look.locale ?? 'en', messages = WORDS[locale];
  Object.assign(state, { locale, messages });
  const body = await MePage({ searchParams: Promise.resolve({ tab }) });
  const main = await mountProfile(body, { ...look, locale, messages });
  await document.fonts.ready;
  return main;
}
const word = () => WORDS[state.locale].essProfile;
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const edit = () => press(word().requestEdit);
const go = (tab: Tab) => act(async () => { fireEvent.click(screen.getByRole('tab', { name: WORDS[state.locale].people.detail.tabs[tab] })); });
const box = (key: string) => document.querySelector<HTMLElement>(`[data-profile-field="${key}"]`)!;
const control = <T extends HTMLInputElement | HTMLSelectElement = HTMLInputElement>(key: string) => box(key).querySelector<T>('input, select')!;
const set = (key: string, value: string) => act(async () => { fireEvent.change(control(key), { target: { value } }); });
const shown = (el: Element) => el.getClientRects().length > 0;
const settled = () => act(async () => { await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); });

/** Where everything that can be seen of the page stands: every field with its name and value, every heading, card, tab and button. */
function places() {
  const found = new Map<string, string>(), round = (n: number) => Math.round(n * 2) / 2;
  [...document.querySelectorAll('main *')].filter((el) => shown(el) && el.matches('[data-profile-field], dt, dd, h2, h3, section, [role="tab"], [role="tabpanel"], [role="tabpanel"] > div > *, button, [data-held-text]')).forEach((el, index) => {
    const at = el.getBoundingClientRect(), key = el.closest('[data-profile-field]')?.getAttribute('data-profile-field') ?? el.closest('[data-held-text]')?.getAttribute('data-held-text')?.slice(0, 40) ?? el.textContent?.slice(0, 40);
    found.set(`${index} ${el.tagName} ${key}`, [at.left + window.scrollX, at.top + window.scrollY, at.width, at.height].map(round).join(' '));
  });
  found.set('the page', `${document.documentElement.scrollWidth} ${document.documentElement.scrollHeight}`);
  return found;
}
/** Does `step`, and says what stands somewhere else, or came or went, because of it. */
async function moved(before: Map<string, string>, step: () => Promise<unknown>) {
  await step(); await settled();
  const after = places();
  return [...new Set([...before.keys(), ...after.keys()])].filter((key) => before.get(key) !== after.get(key)).map((key) => `${key}: ${before.get(key)} → ${after.get(key)}`);
}

const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
const pixel = canvas.getContext('2d', { willReadFrequently: true })!;
/** Colours laid over each other, as the engine itself paints them, whatever notation they are written in. */
function brightness(colors: string[]) {
  pixel.fillStyle = '#fff'; pixel.fillRect(0, 0, 1, 1);
  for (const color of colors) { pixel.fillStyle = color; pixel.fillRect(0, 0, 1, 1); }
  return [...pixel.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
}
function contrast(el: Element, color = getComputedStyle(el).color, from: Element = el) {
  const ground: string[] = [];
  for (let up: Element | null = from; up; up = up.parentElement) ground.unshift(getComputedStyle(up).backgroundColor);
  const [a, b] = [brightness([...ground, color]), brightness(ground)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

beforeEach(() => { state.requests = [{ id: REQUEST, status: 'pending', createdAt: new Date('2026-12-20T02:00:00Z'), decisionReason: null, proposed: { v: 2, fields: [{ fieldId: MARITAL, before: 'proof', value: 'married' }], registers: [] } }]; state.send.mockReset(); state.save.mockReset(); });
afterEach(async () => { cleanup(); clearLook(); await page.viewport(1280, 720); });

describe('nothing moves', () => {
  it.each(LOOKS)('while typing, choosing, entering what does not apply, and putting it back: $theme, $width px, $locale', async (look) => {
    await open(look); await edit();
    let still = places(); expect(still.size).toBeGreaterThan(80);
    const same = async (what: string, step: () => Promise<unknown>) => expect(await moved(still, step), `${named(look)}: ${what}`).toEqual([]);
    await same('typing a name', () => set(PREFERRED, 'Aisyah binti Contoh, a much longer name than there is room for in the box'));
    await same('emptying it', () => set(PREFERRED, ''));
    await same('putting it back', () => set(PREFERRED, 'Aisyah'));
    await same('choosing from a list', () => set(MARITAL, 'married'));
    await same('putting the choice back', () => set(MARITAL, 'single'));
    await same('typing over a hidden number', () => set('profile.identity_and_passport.passportnumber', 'A12345678'));
    const chosen = new File(['fixture'], 'a-supporting-document-with-a-very-long-name-that-would-need-two-lines-on-a-telephone-screen.pdf', { type: 'application/pdf' });
    await same('choosing a document', () => act(async () => { fireEvent.change(document.querySelector('#profile-supporting-files')!, { target: { files: [chosen] } }); }));

    await go('bankStatutory'); await settled(); still = places();
    await same('typing an account number', () => set(ACCOUNT, '512233445521'));
    await same('typing a holder name', () => set(HOLDER, 'Somebody Else'));
    await same('switching its option off', () => set(HOLDER_ON, 'false'));
    // It is still there to be seen, marked, and the text that says what to do stands where room was kept for it.
    expect(box(HOLDER).textContent).toContain('Somebody Else'); expect(shown(screen.getByText(word().bankNotApplicable))).toBe(true); expect(box(HOLDER).querySelector('input')).toBeNull();
    await same('switching it on again', () => set(HOLDER_ON, 'true'));
    await same('putting the name back', () => set(HOLDER, 'Aisyah Contoh'));

    await go('family'); await settled(); still = places();
    await same('entering a school', () => set(SCHOOL, 'Contoh National School of a name that is far too long for one line of its box'));
    for (const relationship of ['spouse', 'sibling', 'child']) await same(`choosing ${relationship}`, () => set(RELATIONSHIP, relationship));
    await same('emptying the school', () => set(SCHOOL, ''));
    await same('dark instead of light', async () => { document.documentElement.classList.add('dark'); });
    expect(document.documentElement.scrollWidth, 'the page slides sideways').toBeLessThanOrEqual(look.width);
  });
});

describe('viewing and editing', () => {
  it.each(LOOKS)('a field keeps its height, a locked value can be read, a dot can be seen: $theme, $width px, $locale', async (look) => {
    const main = await open(look);
    const measure = (key: string) => { const [name, value] = [box(key).querySelector('dt')!, box(key).querySelector('dd')!]; return { name: name.getBoundingClientRect().height, value: value.getBoundingClientRect().height }; };
    const tabs = ['profile', 'family', 'bankStatutory', 'qualification'] as const, least = look.width <= 640 ? 44 : 36;
    for (const tab of tabs) {
      await go(tab); await settled();
      const keys = [...main.querySelectorAll('[data-profile-field]')].filter(shown).map((el) => el.getAttribute('data-profile-field')!), before = new Map(keys.map((key) => [key, measure(key)]));
      for (const key of keys) {
        const value = getComputedStyle(box(key).querySelector('dd')!);
        expect([value.borderTopWidth, value.paddingLeft, brightness([value.backgroundColor])], `${key} is drawn as a box in View`).toEqual(['0px', '0px', brightness([])]);
      }
      const right = (name: string) => Math.round(screen.getByRole('button', { name }).getBoundingClientRect().right), from = right(word().requestEdit);
      await edit(); await settled();
      // Beside the text there is room for the buttons: Save changes stands where Edit stood.
      if (look.width > 640) expect(Math.abs(right(word().save) - from), `${named(look)}: Save changes`).toBeLessThanOrEqual(1);
      const uneven = keys.filter((key) => { const [a, b] = [before.get(key)!, measure(key)]; return Math.abs(a.name - b.name) > 0.5 || Math.abs(a.value - b.value) > 0.5; });
      // The accepted exception: a value longer than one line is read whole in View, and is one line in its box.
      expect(uneven.filter((key) => before.get(key)!.value <= least + 0.5), `${named(look)}, ${tab}`).toEqual([]);
      expect(uneven.every((key) => key === ADDRESS || look.locale === 'ta'), uneven.join(', ')).toBe(true);
      const locked = keys.filter((key) => box(key).querySelector('input, select') === null);
      await inBoth((ground) => {
        for (const key of locked) {
          const value = box(key).querySelector('dd')!, style = getComputedStyle(value);
          expect([style.borderTopWidth, style.paddingLeft, style.cursor], key).toEqual(['0px', '12px', 'default']);
          expect(contrast(value), `${named(look)}, ${ground}: ${key} on its grey ground`).toBeGreaterThanOrEqual(4.5);
        }
      });
      await press(word().cancel);
    }
    await go('profile'); await edit(); await set(PREFERRED, 'Another name');
    const dot = box(PREFERRED).querySelector('[data-changed-dot]')!, at = dot.getBoundingClientRect(), label = box(PREFERRED).querySelector('label')!.getBoundingClientRect();
    expect([at.width, at.height]).toEqual([7, 7]); expect(at.left).toBeGreaterThanOrEqual(label.right);
    await inBoth((ground) => expect(contrast(dot, getComputedStyle(dot).backgroundColor, dot.parentElement!), ground).toBeGreaterThanOrEqual(3));
    expect(brightness([getComputedStyle(box(PHONE).querySelector('[data-changed-dot]')!).backgroundColor]), 'an unchanged field has no dot').toBe(brightness([]));
  });

  it('the pay cards, which the server draws, follow the same mode', async () => {
    await open({ width: 1366 }, 'payroll'); await settled();
    const card = document.querySelector('#section-compensation')!, value = () => card.querySelectorAll('dd')[1], height = value().getBoundingClientRect().height;
    expect(value().textContent).toBe('4200.00'); expect(card.querySelectorAll('input')).toHaveLength(0); expect(getComputedStyle(value()).paddingLeft).toBe('0px');
    await edit(); await settled();
    expect(getComputedStyle(value()).paddingLeft).toBe('12px'); expect(brightness([getComputedStyle(value()).backgroundColor])).not.toBe(brightness([])); expect(value().getBoundingClientRect().height).toBe(height);
  });
});

describe('a hidden number with real keys', () => {
  it('is selected by the click, replaced by typing, emptied by a deletion, and never leaves a bullet', async () => {
    await open({ width: 1366 }, 'bankStatutory'); await edit();
    const input = control(ACCOUNT), hidden = '•••• 5521';
    expect(input.value).toBe(hidden);
    await userEvent.click(input); expect([input.selectionStart, input.selectionEnd]).toEqual([0, hidden.length]);
    await userEvent.keyboard('512233445521'); expect(input.value).toBe('512233445521');
    await userEvent.keyboard('{Backspace}'); expect(input.value).toBe('51223344552');
    await press(word().cancel); await edit();
    // Backspace at the end of the hidden form takes nothing over from it.
    const again = control(ACCOUNT); await userEvent.click(again); await userEvent.keyboard('{ArrowRight}{Backspace}'); expect(again.value).toBe('');
    await userEvent.keyboard('88'); expect(again.value).toBe('88');
    state.save.mockResolvedValue({ ok: false, code: 'attachmentRequired', fieldIds: [] });
    await act(async () => { fireEvent.change(document.querySelector('#profile-supporting-files')!, { target: { files: [new File(['fixture'], 'statement.pdf', { type: 'application/pdf' })] } }); });
    await press(word().save); await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1));
    expect(state.save.mock.calls[0][0].proposal.fields).toEqual([{ fieldId: ACCOUNT, before: `proof of ${ACCOUNT}`, value: '88' }]);
  });
});

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const choose = (file: File) => act(async () => { fireEvent.change(document.querySelector('[data-photo-file]')!, { target: { files: [file] } }); });
describe('the photo', () => {
  it.each(THEMES)('%s: the camera appears for the keyboard and the pointer, and both open the file chooser', async (theme) => {
    await open({ width: 1366, theme });
    const button = screen.getByRole('button', { name: word().changePhoto }), camera = button.querySelector('[data-photo-camera]')!, picked = vi.spyOn(document.querySelector<HTMLInputElement>('[data-photo-file]')!, 'click').mockImplementation(() => {});
    const [round, badge] = [button.getBoundingClientRect(), camera.getBoundingClientRect()];
    expect([badge.width, badge.height]).toEqual([28, 28]); expect(badge.right).toBeGreaterThan(round.right - 4); expect(badge.bottom).toBeGreaterThan(round.bottom - 4);
    const resting = matchMedia('(hover: none), (pointer: coarse)').matches ? '1' : '0';
    await userEvent.unhover(button); await waitFor(() => expect(getComputedStyle(camera).opacity).toBe(resting));
    // A finger has no hover: there the camera is always shown.
    const always = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).map((rule) => rule.cssText).join('\n');
    expect(always).toMatch(/hover:\s*none/); expect(always).toMatch(/pointer:\s*coarse/);
    await userEvent.hover(button); await waitFor(() => expect(getComputedStyle(camera).opacity).toBe('1'));
    await userEvent.unhover(button);
    document.body.tabIndex = -1; document.body.focus();
    for (let i = 0; i < 20 && document.activeElement !== button; i++) await userEvent.keyboard('{Tab}');
    document.body.removeAttribute('tabindex');
    // WebKit may leave buttons out of the Tab order, as Safari does until its setting is changed; the ring is asked for all the same.
    if (document.activeElement !== button) button.focus();
    expect(document.activeElement).toBe(button); await waitFor(() => expect(getComputedStyle(camera).opacity).toBe('1'));
    expect(getComputedStyle(button).outlineStyle).toBe('solid'); expect(parseFloat(getComputedStyle(button).borderRadius)).toBeGreaterThanOrEqual(40);
    await userEvent.keyboard('{Enter}'); expect(picked).toHaveBeenCalledTimes(1); await userEvent.keyboard(' '); expect(picked).toHaveBeenCalledTimes(2);
    await userEvent.click(button); expect(picked).toHaveBeenCalledTimes(3);
  });

  it.each([1366, 390] as const)('at %i px a refusal is said below the buttons and moves nothing in the window', async (width) => {
    state.send.mockResolvedValue({ ok: false, message: word().photoRouteUnavailable });
    await open({ width }); await choose(new File([PNG], 'me.png', { type: 'image/png' }));
    const dialog = screen.getByRole('dialog'), parts = () => [dialog, ...dialog.querySelectorAll('h2, img, p:not([role="alert"]), button')].map((el) => { const at = el.getBoundingClientRect(); return [at.left, at.top, at.width, el === dialog ? 0 : at.height].map((n) => Math.round(n)).join(' '); });
    await settled(); const before = parts();
    await userEvent.click(within(dialog).getByRole('button', { name: word().submitPhoto }));
    await waitFor(() => expect(within(dialog).getByRole('alert')).toBeTruthy()); await settled();
    expect(parts()).toEqual(before);
    const [alert, frame] = [within(dialog).getByRole('alert').getBoundingClientRect(), dialog.getBoundingClientRect()];
    expect(alert.bottom).toBeLessThanOrEqual(frame.bottom); expect(frame.bottom).toBeLessThanOrEqual(window.innerHeight); expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  });

  it('is the plain picture while one waits for HR', async () => {
    state.requests = [{ id: REQUEST, status: 'pending', createdAt: new Date('2026-12-20T02:00:00Z'), decisionReason: null, proposed: { v: 3, kind: 'photo', fieldId: 'profile.personal_details.photo' } }];
    await open({ width: 1366 });
    expect(screen.queryByRole('button', { name: word().changePhoto })).toBeNull(); expect(document.querySelector('[data-photo-file]')).toBeNull(); expect(shown(screen.getByText(word().pendingPhoto))).toBe(true);
  });
});

// The reviewer cannot open the page, so it is printed: viewing and editing with changed fields, on a desktop, on a phone and in
// Tamil. The approved pictures are in the item's plan (revision 3).
describe('the pictures', () => {
  const looks = [['desktop', { width: 1366 }], ['desktop-dark', { width: 1366, dark: true }], ['desktop-tamil', { width: 1366, locale: 'ta' }], ['phone', { width: 375 }], ['phone-tamil', { width: 375, locale: 'ta' }]] as const;
  it.each(looks)('%s: viewing and editing', async (name, look) => {
    const main = await open(look); await settled();
    await printPicture('MY_PROFILE_VIEW_EDIT_PREVIEW', `view-${name}`, main);
    await page.viewport(look.width, 900); await edit(); await set(PREFERRED, 'Aisyah C.'); await set(PHONE, '+60 12-000 9999'); await set(MARITAL, 'married'); await settled();
    await printPicture('MY_PROFILE_VIEW_EDIT_PREVIEW', `edit-${name}`, main);
  });
  it.each([['desktop', 1366], ['phone', 375]] as const)('%s: a hidden number typed over, and a holder name that no longer applies', async (name, width) => {
    const main = await open({ width }, 'bankStatutory'); await edit(); await set(ACCOUNT, '512233445521'); await set(HOLDER, 'Somebody Else'); await set(HOLDER_ON, 'false'); await settled();
    await printPicture('MY_PROFILE_VIEW_EDIT_PREVIEW', `bank-${name}`, main);
  });
  it('the camera on the photo, while the pointer is on it', async () => {
    const main = await open({ width: 1366 }); await edit(); await page.viewport(1366, 768); await settled();
    const button = screen.getByRole('button', { name: word().changePhoto });
    await userEvent.hover(button); await waitFor(() => expect(getComputedStyle(button.querySelector('[data-photo-camera]')!).opacity).toBe('1'));
    await printPicture('MY_PROFILE_VIEW_EDIT_PREVIEW', 'camera-desktop', main, 1);
    await userEvent.unhover(button);
  });
  it.each([['desktop', 1366, 'en'], ['phone-tamil', 375, 'ta']] as const)('%s: the photo window', async (name, width, locale) => {
    await open({ width, locale }); await choose(new File([PNG], 'me.png', { type: 'image/png' })); await settled();
    await printPicture('MY_PROFILE_VIEW_EDIT_PREVIEW', `photo-${name}`, screen.getByRole('dialog'));
  });
});

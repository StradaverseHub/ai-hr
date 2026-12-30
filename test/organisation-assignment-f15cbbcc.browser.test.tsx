/**
 * Board f15cbbcc — "Hold still", measured in a real engine (jsdom computes no layout). Every field, caption, heading,
 * link and button of Organisation Assignment stays where it first stood:
 *   - on the Employment tab, from the first paint to three seconds later;
 *   - on the new employee form, when the Business Group answer arrives, after each choice, with a list open, and after the
 *     join date changes and the answer is read again;
 *   - in the company correction, after each choice and when a save is refused.
 * Cases: a published mapping, no mapping, a failed read. Widths 375, 768 and 1280. A watcher looks at every frame in
 * between, so a jump that goes back counts too.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/personnel/emp-fictional',
  useSearchParams: () => new URLSearchParams(),
}));
// A real browser links every name a module asks for, so each action the form and its photo import has to be here.
vi.mock('../app/admin/personnel/new/actions', () => ({
  createDraftAction: vi.fn(), saveDraftAction: vi.fn(), checkEmployeeCodeAction: vi.fn(), discardDraftAction: vi.fn(),
  createEmployeeAction: vi.fn(), uploadDraftPhotoAction: vi.fn(), removeDraftPhotoAction: vi.fn(),
  suggestWorkEmailAction: vi.fn(),
}));
/** Group structure as the browser asks for it: every answer waits until the test lets it through. */
const group = vi.hoisted(() => ({ waiting: [] as { asOf?: string; answer: (data: unknown) => void; fail: () => void }[] }));
vi.mock('../app/admin/personnel/derived-organisation-actions', () => ({
  derivedOrganisationAction: (input: { asOf?: string }) => new Promise((answer, reject) => { group.waiting.push({ asOf: input.asOf, answer, fail: () => reject(new Error('Fictional outage')) }); }),
}));
const saveMovement = vi.hoisted(() => vi.fn(async (_state: string | null, _data: FormData): Promise<string | null> => null));
vi.mock('../app/admin/personnel/[employmentId]/actions', () => ({ saveMovementPageAction: saveMovement }));

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import { CompanyCorrection } from '../app/admin/personnel/[employmentId]/company-correction';
import { OrganisationAssignment } from '../app/admin/personnel/[employmentId]/organisation-assignment';
import { EmployeeWizard } from '../app/admin/personnel/new/wizard';
import { Card, SectionHeader } from '../components/ui';
import type { BusinessGroupState } from '../lib/business-group-state';
import { ORGANISATION_ASSIGNMENT_FIELD_IDS } from '../lib/organisation-assignment-layout';
import { movementPointer } from '../lib/personnel-movement-navigation';
import { COMPANY, FORM_OPTIONS, GROUP_ANSWERS, HIRED, LISTS, draft } from './helpers/organisation-assignment';

const WIDTHS = [375, 768, 1280] as const;
type Width = (typeof WIDTHS)[number];
type Field = keyof typeof ORGANISATION_ASSIGNMENT_FIELD_IDS;
const still = document.createElement('style');
still.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; } body { margin: 0; }';
let watching = false;
beforeEach(() => { document.head.append(still); group.waiting = []; saveMovement.mockReset().mockResolvedValue(null); });
afterEach(async () => {
  watching = false;
  cleanup();
  still.remove();
  document.documentElement.removeAttribute('data-ui-theme');
  await page.viewport(1280, 720);
});

/** In the page column as the shell gives it: beside the 248 px sidebar from 1024 px on. */
async function mount(width: Width, node: ReactNode, locale: 'en' | 'ta' = 'en') {
  await page.viewport(width, 1600);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={(locale === 'en' ? en : ta) as never}>
      <main style={{ boxSizing: 'border-box', width: width >= 1024 ? width - 248 : width, padding: width === 375 ? '0 16px' : '0 32px' }}>{node}</main>
    </NextIntlClientProvider>,
  );
}
const frames = (count = 3) => act(async () => { for (let i = 0; i < count; i += 1) await new Promise((resolve) => requestAnimationFrame(() => resolve(null))); });

const at = (el: Element) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 2) / 2).join(' '); };
const GROUP_FIELD = `[data-personnel-field="${ORGANISATION_ASSIGNMENT_FIELD_IDS.businessUnit}"], [data-business-group]`;
/** Where every heading, caption, field, value, link and button stands. The Business Group is a list or text in one box:
 *  the box is measured, whichever is in it. */
const places = (root: Element) => [root, ...root.querySelectorAll('section, h3, h4, dt, dd, label, label > span:first-child, [data-personnel-field], a, p, button, [data-ui-section-header]')]
  .filter((el) => !el.matches(GROUP_FIELD)).concat(root.querySelector(GROUP_FIELD) ?? []).map((el) => `${el.tagName === 'SELECT' || el.matches(GROUP_FIELD) ? 'box' : el.tagName} ${at(el)}`);
/** Looks on every frame until `stop`, and keeps each arrangement of the parts it had not seen yet. */
function watch(look: () => string) {
  const seen = new Set<string>();
  watching = true;
  const next = () => { if (!watching) return; seen.add(look()); requestAnimationFrame(next); };
  requestAnimationFrame(next);
  return { seen, stop: () => { watching = false; } };
}

describe('the Employment tab', () => {
  const NOTHING = Object.fromEntries(Object.keys(HIRED.labels).map((field) => [field, null])) as never;
  const tab = (businessGroup: BusinessGroupState | null, over: Partial<Parameters<typeof OrganisationAssignment>[0]> = {}) => (
    <Card>
      <SectionHeader title="Employment Information" />
      <OrganisationAssignment {...HIRED} lists={LISTS as never} businessGroup={businessGroup} since={{ from: '2026-07-01', open: true }}
        pointer={movementPointer('emp-fictional', { canCorrectMovement: true, canRehire: false })} correctHireHref="/admin/personnel/emp-fictional/movement/correct-hire" {...over} />
      <p>What follows the section</p>
    </Card>
  );
  const CASES = { published: { kind: 'set', value: GROUP_ANSWERS.published.businessUnitName! }, none: { kind: 'choose' }, failed: { kind: 'unavailable' } } satisfies Record<string, BusinessGroupState>;

  it.each(WIDTHS)('%i px: from the first paint to three seconds later', async (width) => {
    await mount(width, Object.entries(CASES).map(([name, state]) => <div key={name} data-testid={name}>{tab(state)}</div>));
    const all = () => Object.keys(CASES).map((name) => places(screen.getByTestId(name)));
    const first = all();
    for (const one of first) expect(one.length).toBeGreaterThan(35);
    const look = watch(() => JSON.stringify(all()));
    await act(async () => { await document.fonts.ready; await new Promise((resolve) => setTimeout(resolve, 3000)); });
    look.stop();
    expect(all()).toEqual(first);
    expect(look.seen.size, 'arrangements seen, looking at every frame').toBe(1);
  }, 30_000);

  it.each(WIDTHS)('%i px: long values wrap inside the card, also in Tamil, with every field and with only the main ones', async (width) => {
    const long = 'Fictional Regional Warehousing, Distribution and Customer Fulfilment Services (Peninsular)';
    for (const locale of ['en', 'ta'] as const) for (const over of [{}, { labels: NOTHING, lists: null }, { values: { ...HIRED.values, department: long, position: long.replaceAll(' ', '') } }]) {
      await mount(width, <div data-testid="card">{tab(CASES.failed, over)}</div>, locale);
      const card = screen.getByTestId('card').getBoundingClientRect();
      const parts = screen.getByTestId('card').querySelectorAll('h3, h4, dt, dd, a, p');
      expect(parts.length).toBeGreaterThan(30);
      for (const el of parts) {
        const r = el.getBoundingClientRect();
        expect([r.left >= card.left, r.right <= card.right + 0.5, el.scrollWidth <= Math.ceil(r.width) + 1 || el.tagName === 'A'], `${locale}: ${el.tagName} ${el.textContent}`).toEqual([true, true, true]);
      }
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      cleanup();
    }
  });

  it('four fields beside each other on a desktop, two on a tablet and one on a phone', async () => {
    const columns: number[] = [];
    for (const width of [1280, 768, 375] as const) {
      await mount(width, tab(null));
      columns.push(new Set([...document.querySelectorAll('[data-organisation-group="job"] dt')].map((el) => Math.round(el.getBoundingClientRect().left))).size);
      cleanup();
    }
    expect(columns).toEqual([4, 2, 1]);
  });
});

describe('the new employee form', () => {
  const card = () => document.querySelector('[data-organisation-group]')!.parentElement!.parentElement!;
  const control = (field: Field) => card().querySelector<HTMLElement>(`[data-personnel-field="${ORGANISATION_ASSIGNMENT_FIELD_IDS[field]}"]`)!;
  /** The card, and where the next one begins: that moves as soon as this one grows. */
  const positions = () => {
    const next = [...document.querySelectorAll('[data-tabpanel="job"] [data-ui-section-header]')].find((el) => el.textContent === en.people.wizard.sections.employmentDates)!;
    return [...places(card()), `next ${next.getBoundingClientRect().top}`].join('|');
  };
  const choose = async (field: Field, label: string) => {
    const box = control(field);
    if (box instanceof HTMLSelectElement) return userEvent.selectOptions(box, label);
    await userEvent.click(box);
    await frames();
    await userEvent.click(page.getByRole('option', { name: label, exact: true }));
  };
  const joinDate = (value: string) => act(async () => { fireEvent.change(document.querySelector('[data-tabpanel="job"] input[data-personnel-field="employment.employment_dates_and_service.hiredon"]')!, { target: { value } }); });

  it.each(WIDTHS.flatMap((width) => (['none', 'published', 'failed'] as const).map((answer) => ({ width, answer }))))('$width px, $answer: the answer, every choice, an open list and a new join date', async ({ width, answer }) => {
    const reply = () => act(async () => { for (const one of group.waiting.splice(0)) if (answer === 'failed') one.fail(); else one.answer(GROUP_ANSWERS[answer]); });
    await mount(width, <EmployeeWizard today="2026-12-28" draftId="draft-1" reservedEmployeeCode="FIC00100" initialData={draft({ hiredOn: '2026-12-01', employmentType: 'full_time' })} initialStep={2} initialTab="job" {...FORM_OPTIONS} />);
    await act(async () => { await document.fonts.ready; });
    expect(document.querySelector('[data-business-group="waiting"]')).not.toBeNull();
    const before = positions();
    expect(before.split('|').length).toBeGreaterThan(45);
    const look = watch(positions);
    const holds = async (when: string) => { await frames(); expect(positions(), when).toBe(before); };

    await holds('after loading');
    await reply();
    await waitFor(() => expect(document.querySelector('[data-business-group="waiting"]')).toBeNull());
    expect(document.querySelector('[data-business-group]')?.getAttribute('data-business-group') ?? 'choose').toBe({ none: 'choose', published: 'set', failed: 'unavailable' }[answer]);
    await holds('the answer arrived');

    if (answer === 'none') { await choose('businessUnit', 'Fictional Group Two'); await holds('a Business Group'); }
    for (const field of ['department', 'orgDivision'] as const) {
      await userEvent.click(control(field));
      await waitFor(() => expect(card().querySelector('[role="listbox"]')).not.toBeNull());
      await holds(`the ${field} list open`);
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(card().querySelector('[role="listbox"]')).toBeNull());
    }
    for (const [field, label] of [['department', 'Fictional Department 4'], ['position', 'Fictional Lead'], ['grade', 'Grade Two'], ['employmentType', 'Part-time'], ['orgDivision', 'Fictional division 5'],
      ['orgBranch', 'Fictional branch 2'], ['orgRegion', 'Fictional region 2'], ['employmentCategory', 'Fictional category 2'], ['orgSection', 'Fictional section 2'], ['orgTeam', 'Fictional team 2'], ['orgLine', 'Fictional line 2'], ['orgBase', 'Fictional base 2']] as [Field, string][]) {
      await choose(field, label);
      await holds(field);
    }
    // Another join date is another question to Group structure; what stood there stays until the answer.
    await joinDate('2026-11-02');
    await waitFor(() => expect(group.waiting.at(-1)?.asOf).toBe('2026-11-02'));
    expect(document.querySelector('[data-business-group="waiting"]')).toBeNull();
    await holds('another join date');
    await reply();
    await holds('the second answer');
    look.stop();
    expect(look.seen.size, 'arrangements seen, looking at every frame').toBe(1);
  }, 60_000);
});

describe('the company correction', () => {
  const option = (value: string, label: string) => ({ value, label });
  it.each(WIDTHS)('%i px: every choice, a refused save and the next one', async (width) => {
    await mount(width, <div data-testid="block"><Card><SectionHeader title={en.people.detail.employmentInfo.companyCorrectionTitle} subtitle={en.people.detail.employmentInfo.companyCorrectionNote} />
      <CompanyCorrection employmentId="emp-fictional" context={{}} state={{ step: 'move', company: { id: 'co-2', name: COMPANY.label }, businessGroup: { kind: 'choose' },
        departments: [option('dp-9', 'Quay Sales')], businessUnits: [option('bg-1', 'Fictional Group One')], positions: [option('ps-9', 'Quay Clerk')], locations: [option('lo-9', 'Quay (Q1)')] }} />
    </Card></div>);
    await act(async () => { await document.fonts.ready; });
    const parts = () => [...screen.getByTestId('block').querySelectorAll('label, select, button, a, [data-ui-section-header], form')].map((el) => {
      const r = el.getBoundingClientRect();
      // The form may grow at its foot for a long message; nothing HR uses moves.
      return [r.left, r.top, r.width, el.tagName === 'FORM' ? 0 : r.height].map((n) => Math.round(n * 2) / 2).join(' ');
    }).join('|');
    const before = parts();
    const look = watch(parts);
    const holds = async (when: string) => { await frames(); expect(parts(), when).toBe(before); };
    for (const [name, value] of [['departmentId', 'dp-9'], ['businessUnitId', 'bg-1'], ['positionId', 'ps-9'], ['locationId', 'lo-9']]) {
      await userEvent.selectOptions(document.querySelector<HTMLSelectElement>(`select[name="${name}"]`)!, value);
      await holds(name);
    }
    saveMovement.mockResolvedValueOnce(en.people.detail.employmentInfo.companyLockedNote);
    const save = () => screen.getByRole('button', { name: en.people.detail.employmentInfo.companyChangeSave });
    await act(async () => { save().click(); });
    await screen.findByRole('alert');
    await holds('a refused save');
    expect(document.querySelector<HTMLSelectElement>('select[name="departmentId"]')!.value).toBe('dp-9');
    await act(async () => { save().click(); });
    await waitFor(() => expect(saveMovement).toHaveBeenCalledTimes(2));
    await holds('the next save');
    look.stop();
    expect(look.seen.size, 'arrangements seen, looking at every frame').toBe(1);
  }, 30_000);
});

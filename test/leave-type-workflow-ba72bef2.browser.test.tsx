/**
 * Board ba72bef2 — the Approval section of a leave type, MEASURED in a real engine (jsdom computes no layout), at 1280 and 375
 * pixels, in six languages:
 *   · the form holds still: opening the list, searching, choosing any workflow, clearing and choosing again move nothing below the
 *     field, and nothing in the field itself but the words;
 *   · nothing runs over the edge of the screen or out of the card, in any state, with sixty workflows and names as long as they come;
 *   · with many workflows the list scrolls inside itself, and the keyboard reaches the last one;
 *   · the confirmation fits the screen and its two buttons can be pressed;
 *   · the pictures of the approved mock-ups' states are printed once, for whoever reviews the run.
 * What is said and posted is test/leave-type-workflow-ba72bef2.dom.test.tsx. Fictional names only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/leave-config/types',
  useSearchParams: () => new URLSearchParams(),
}));

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { LeaveTypeTabs } from '../app/admin/leave-config/types/leave-type-tabs';
import type { ApprovalWorkflowFieldData, CheckLeaveTypeWorkflow } from '../app/admin/leave-config/types/approval-workflow-field';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { MANAGEMENT, STANDARD, THREE_STEP, nothingChanges, workflowField } from './helpers/approval-workflow-field';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const WIDTHS = [1280, 375] as const;
type Width = (typeof WIDTHS)[number];
const RETIRED = { id: '0ddddddd-0000-4000-8000-0000ba72bef9', name: MANAGEMENT.name };
const LONG = {
  id: '0ddddddd-0000-4000-8000-0000ba72bef8',
  name: 'Fictional Regional Operations and Maintenance Long Leave Approval for Shift Supervisors',
  steps: ['Direct Superior', 'Department Head, or Fictional Nurhidayah binti Mohd Kamaruzzaman', 'Business Unit Head', 'HR Manager', 'HR'],
};
const MANY = Array.from({ length: 57 }, (_, i) => ({ id: `0ddddddd-0000-4000-8000-0000ba72c${String(i).padStart(3, '0')}`, name: `Fictional Workflow ${i + 1}`, steps: ['HR'] }));
const chosen = ({ id, name }: { id: string; name: string }) => ({ id, name });

async function mount(width: Width, locale: Locale, over: Partial<ApprovalWorkflowFieldData> = {}, check: CheckLeaveTypeWorkflow = nothingChanges) {
  await page.viewport(width, 900);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      {/* The room the application's frame leaves: beside the side menu on a desktop, the whole width on a phone. */}
      <main data-testid="main" style={{ boxSizing: 'border-box', width: width === 375 ? 375 : 1016, padding: width === 375 ? '0 16px' : '0 32px' }}>
        <LeaveTypeTabs
          type={replacementLeaveType({ id: '0aaaaaaa-0000-4000-8000-0000ba72bef2', name: 'Fictional Study Leave', code: 'STUDY_FIC', role: null })}
          sweep={{ leaveTypeName: 'Fictional Study Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
          checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
          balanceSourceOptions={[]}
          approvalWorkflow={workflowField(over)}
          checkWorkflowAction={check}
          openTab="approvers"
          updateTypeAction={() => {}}
          setTypeRulesAction={() => {}}
          saveTabAction={async (input) => ({ ok: true, saved: input.cards.length })}
        />
      </main>
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
  await frames();
  const section = document.querySelector<HTMLElement>('[data-step-section="approvers"]')!;
  section.scrollIntoView({ block: 'start' });
  return { main: screen.getByTestId('main'), section, field: screen.getByTestId('approval-workflow-field') };
}
const frames = () => act(async () => { await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); });
const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await frames(); };
const words = (locale: Locale) => RAW[locale].admin.leaveTypeWorkflow;
const trigger = () => document.querySelector<HTMLButtonElement>('[data-testid="approval-workflow-field"] [aria-haspopup="listbox"]')!;
const option = (name: string) => screen.getAllByRole('option').find((el) => el.textContent === name)!;
/** An option commits when it is pressed, before anything outside can close the list. */
const choose = async (name: string) => {
  await click(trigger());
  await act(async () => { option(name).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); });
  await frames();
};
const half = (n: number) => Math.round(n * 2) / 2;
const nameOf = (el: Element) => `${el.tagName.toLowerCase()} ${el.getAttribute('name') ?? el.getAttribute('data-testid') ?? el.textContent?.trim().slice(0, 30) ?? ''}`;
/** Where the page stands that is not the answer under the field: the field, everything below it, and the height of all. */
function places(main: HTMLElement, section: HTMLElement) {
  const from = main.getBoundingClientRect();
  const at = (el: Element) => { const r = el.getBoundingClientRect(); return [r.left - from.left, r.top - from.top, r.width, r.height].map(half).join(' '); };
  const perDate = section.querySelector('input[name="perDateApproval"]')!;
  return {
    page: half(from.height), section: at(section), label: at(section.querySelector('label')!), field: at(trigger()), form: at(trigger().closest('form')!),
    perDate: at(perDate), perDateLabel: at(perDate.closest('label')!), bar: at(screen.getByTestId('tab-save-bar').querySelectorAll('button')[0]!),
  };
}
const overruns = (inside: HTMLElement) =>
  [...inside.querySelectorAll('*')].filter((el) => !el.closest('.sr-only, [aria-hidden="true"]') && el.getBoundingClientRect().right > inside.getBoundingClientRect().right + 0.5).map(nameOf);

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const cases = LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const));

describe('ba72bef2 · the form holds still', () => {
  it.each(cases)('%s at %i pixels: opening, searching, choosing and clearing move nothing', async (locale, width) => {
    const { main, section, field } = await mount(width, locale, { options: [STANDARD, MANAGEMENT, THREE_STEP, LONG] });
    const before = places(main, section);
    expect(trigger().getBoundingClientRect().width, 'the field is really drawn').toBeGreaterThan(200);
    await click(trigger());
    expect(places(main, section), 'the list is open').toEqual(before);
    // Opening the list puts the keyboard in its search box, so HR types at once.
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: words(locale).search }));
    await userEvent.keyboard('Manager and Fin');
    await frames();
    expect(within(screen.getByRole('listbox')).getByText(words(locale).noMatch)).toBeTruthy();
    expect(places(main, section), 'nothing matches').toEqual(before);
    await userEvent.keyboard('{Escape}');
    await frames();
    for (const workflow of [THREE_STEP, LONG, STANDARD, MANAGEMENT]) {
      await choose(workflow.name);
      expect(within(field).getAllByRole('listitem').map((li) => li.textContent)).toEqual(workflow.steps);
      expect(places(main, section), workflow.name).toEqual(before);
    }
    await click(within(field).getByRole('button', { name: words(locale).clear }));
    expect(within(field).queryAllByRole('listitem')).toHaveLength(0);
    expect(places(main, section), 'cleared').toEqual(before);
  });

  it.each(cases)('%s at %i pixels: every state fits the screen and the card', async (locale, width) => {
    const states: [string, Partial<ApprovalWorkflowFieldData>][] = [
      ['nothing chosen', {}],
      ['the longest', { options: [STANDARD, LONG], chosen: chosen(LONG) }],
      ['none exists', { options: [] }],
      ['no longer available', { chosen: RETIRED, options: [STANDARD, THREE_STEP] }],
      ['read only', { options: [STANDARD, LONG], chosen: chosen(LONG), mayChoose: false }],
      ['Emergency Leave', { recordsOtherTypes: true }],
    ];
    for (const [state, over] of states) {
      const { main, section, field } = await mount(width, locale, over);
      expect(field.getBoundingClientRect().height, state).toBeGreaterThan(60);
      expect(overruns(section), state).toEqual([]);
      expect(overruns(main), state).toEqual([]);
      const button = field.querySelector<HTMLElement>('[aria-haspopup="listbox"]');
      const clear = within(field).queryByRole('button', { name: words(locale).clear });
      if (button && clear) {
        const name = button.querySelector('span')!.getBoundingClientRect(), x = clear.getBoundingClientRect();
        expect(name.right, `${state}: the name never runs under the button that clears it`).toBeLessThanOrEqual(x.left + 0.5);
      }
      cleanup();
    }
  });
});

describe('ba72bef2 · many workflows', () => {
  it.each(WIDTHS)('at %i pixels sixty workflows scroll inside the list, and the keyboard reaches the last', async (width) => {
    const { field } = await mount(width, 'en', { options: [STANDARD, MANAGEMENT, THREE_STEP, ...MANY] });
    trigger().focus();
    await userEvent.keyboard('{Enter}');
    const list = await screen.findByRole('listbox');
    expect(within(list).getAllByRole('option')).toHaveLength(60);
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight + 100);
    expect(list.getBoundingClientRect().height, 'a list, not a page').toBeLessThanOrEqual(260);
    expect(overruns(field)).toEqual([]);
    await userEvent.keyboard('{End}');
    await frames();
    const reached = document.getElementById(screen.getByRole('combobox', { name: words('en').search }).getAttribute('aria-activedescendant')!)!;
    expect(reached.textContent).toBe('Fictional Workflow 57');
    const box = list.getBoundingClientRect(), row = reached.getBoundingClientRect();
    expect([row.top >= box.top - 1, row.bottom <= box.bottom + 1], 'and it is in sight').toEqual([true, true]);
    await userEvent.keyboard('{Enter}');
    await frames();
    expect(field.querySelector<HTMLInputElement>('input[name="approvalTemplateId"]')!.value).toBe(MANY.at(-1)!.id);
    expect(document.activeElement).toBe(trigger());
  });
});

const CHANGE: CheckLeaveTypeWorkflow = async () => ({
  ok: true,
  changed: [
    { companies: ['Fictional First Sdn Bhd', 'Fictional Second Sdn Bhd'],
      now: [{ workflow: STANDARD.name, steps: 'Direct Superior → HR', cc: null }],
      after: [{ workflow: THREE_STEP.name, steps: 'Direct Superior → Department Head → HR', cc: null }] },
    { companies: ['Fictional Third Sdn Bhd'],
      now: [{ workflow: null, steps: 'HR', cc: null }, { workflow: MANAGEMENT.name, steps: 'Direct Superior → Business Unit Head', cc: 'Fictional Aina' }],
      after: [{ workflow: THREE_STEP.name, steps: 'Direct Superior → Department Head → HR', cc: null }] },
  ],
  unchanged: 2,
});
async function openConfirmation(locale: Locale) {
  await choose(THREE_STEP.name);
  const save = [...screen.getByTestId('tab-save-bar').querySelectorAll('button')].at(-1)!;
  await waitFor(() => expect(save.disabled).toBe(false));
  await click(save);
  return screen.findByRole('alertdialog', { name: words(locale).confirm.title });
}

describe('ba72bef2 · the confirmation', () => {
  it.each(cases)('%s at %i pixels: it fits the screen and both buttons can be pressed', async (locale, width) => {
    const { main, section } = await mount(width, locale, {}, CHANGE);
    const before = places(main, section);
    const dialog = await openConfirmation(locale);
    await waitFor(() => {
      const r = dialog.getBoundingClientRect();
      expect([r.left >= 0, r.right <= width, r.top >= 0, r.bottom <= window.innerHeight]).toEqual([true, true, true, true]);
    });
    expect(overruns(dialog)).toEqual([]);
    const buttons = within(dialog).getAllByRole('button');
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      const r = button.getBoundingClientRect();
      expect(button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)), 'nothing covers it').toBe(true);
    }
    await click(buttons.find((b) => b.textContent !== words(locale).confirm.save)!);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await frames();
    expect(places(main, section), 'and the page is where it was').toEqual(before);
  });
});

/** The approved pictures, as the real engine draws them, and the states that have no mock-up. */
describe('the pictures', () => {
  const THREE = { options: [STANDARD, MANAGEMENT, THREE_STEP] };
  it.each([[1280, 'en'], [375, 'en'], [1280, 'ta'], [375, 'ta']] as const)('at %i px, %s', async (width, locale) => {
    const search = async (typed: string) => { await click(trigger()); if (typed) await userEvent.keyboard(typed); await frames(); };
    const pictures: [string, Partial<ApprovalWorkflowFieldData>, (() => Promise<unknown>) | null][] = [
      ['choosing', THREE, () => search('')],
      ['chosen', { ...THREE, chosen: chosen(THREE_STEP) }, null],
      ['no-match', THREE, () => search('Manager and Fin')],
      ['nothing-chosen', THREE, null],
      ['none-exists', { options: [] }, null],
      ['no-longer-available', { options: [STANDARD, THREE_STEP], chosen: RETIRED }, null],
      ['many-workflows', { options: [...THREE.options, ...MANY] }, () => search('')],
      ['read-only', { ...THREE, chosen: chosen(STANDARD), mayChoose: false }, null],
      ['emergency-leave', { ...THREE, recordsOtherTypes: true }, null],
      ['confirmation', THREE, () => openConfirmation(locale)],
    ];
    for (const [name, over, after] of pictures) {
      const { main, section } = await mount(width, locale, over, CHANGE);
      // The tab's Save bar stands at the foot of the window, which is on the card here, so it is left out of the picture.
      main.querySelector<HTMLElement>('[data-testid="tab-save-bar"]')!.style.visibility = name === 'confirmation' ? '' : 'hidden';
      await after?.();
      const element = name === 'confirmation' ? screen.getByRole('alertdialog') : section;
      const panel = section.querySelector('[role="listbox"]')?.getBoundingClientRect();
      if (panel) section.style.paddingBottom = `${Math.max(0, Math.ceil(panel.bottom - section.getBoundingClientRect().bottom) + 12)}px`;
      if (name !== 'confirmation') { await page.viewport(width, Math.max(500, Math.ceil(section.getBoundingClientRect().height) + 16)); section.scrollIntoView({ block: 'start' }); }
      await frames();
      const file = `ba72bef2-${name}-${width}-${locale}`;
      const image = await page.screenshot({ element, path: `../.vitest-attachments/${file}.png`, animations: 'disabled', scale: 'css', base64: true });
      console.info('LEAVE_TYPE_WORKFLOW ' + JSON.stringify({ name: file, png: image.base64 }));
      cleanup();
    }
  });
});

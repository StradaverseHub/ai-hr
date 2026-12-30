/**
 * Board bf9cab9e, revision 3 — WHO IT APPLIES TO AND THE TWO APPROVER SOURCES, DRAWN, in a real engine (jsdom computes no layout).
 *
 *  1. On a phone (390) and a desktop (1280), in six languages and in the three looks: choosing the first company, the first value of any
 *     field, All companies or another group moves nothing that stands on the form. A list stays where it opened while the values take
 *     another line, and then only what is under the field makes room.
 *  2. The approval levels the same way: the tick for HR, a superior level and a mode move nothing. What a saved workflow's older source
 *     says fits its card.
 *  3. In light and dark: the line that says whom a group matches, the label and note of an older source and the words of the tick can be read.
 *  4. The pictures: the three approved sketches, printed for whoever reviews the run.
 *
 * What is said and saved is test/leave-approval-sources-bf9cab9e.dom.test.tsx. The server's answers are stand-ins
 * (test/helpers/leave-workflow-form-view.tsx). All names are invented.
 */
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import '../app/globals.css';
import '../app/action-feedback.css';
// The theme file holds the shell's margins and field rules; without it this is not the layout people see.
import '../app/atelier.css';
import '../app/atelier-action-feedback.css';
import { FOODS_CO, KENARI_CO, NAMES, RETAIL_CO, VALUES, mountWorkflowForm } from './helpers/leave-workflow-form-view';
import { CATALOGUES, LOCALES, type Locale } from './helpers/leave-workflow-list-view';

const SCREENS = { phone: { width: 390, column: 390, side: 16 }, desktop: { width: 1280, column: 1032, side: 32 } } as const;
type Screen = keyof typeof SCREENS;
const SIZES = Object.keys(SCREENS) as Screen[];
type Look = 'atelier' | 'classic' | 'monolith';
const CASES = SIZES.flatMap((size) => [
  ...LOCALES.map((locale): [Screen, Look, Locale] => [size, 'atelier', locale]), [size, 'classic', 'en'], [size, 'monolith', 'en'],
] as [Screen, Look, Locale][]);
const ID = '0ccccccc-0000-4000-8000-0bf9cab9e002';

const frames = () => act(async () => { await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); });
async function form(size: Screen, o: Parameters<typeof mountWorkflowForm>[0] & { look?: Look; dark?: boolean } = {}) {
  const { width, column, side } = SCREENS[size];
  await page.viewport(width, 900);
  document.documentElement.setAttribute('data-ui-theme', o.look ?? 'atelier');
  document.documentElement.classList.toggle('dark', o.dark ?? false);
  document.body.style.margin = '0';
  const mounted = mountWorkflowForm({ ...o, frame: (content) => <main data-testid="main" style={{ boxSizing: 'border-box', width: column, padding: `16px ${side}px` }}>{content}</main> });
  await document.fonts.ready;
  await frames();
  return mounted;
}
afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.classList.remove('dark');
  document.body.style.margin = '';
  window.scrollTo(0, 0);
  await page.viewport(1280, 720);
});

const who = () => document.getElementById('template-who')!;
const levels = () => document.getElementById('template-levels')!;
const press = (element: HTMLElement) => act(async () => { element.click(); });
const set = (element: HTMLSelectElement, value: string) => act(async () => { fireEvent.change(element, { target: { value } }); });
type Place = readonly [left: number, top: number, width: number, height: number];
type Places = Record<string, Place>;
const place = (element: Element): Place => { const r = element.getBoundingClientRect(); return [r.left, r.top + window.scrollY, r.width, r.height]; };
/** What is not where it was, or not as large. `below`: may have made room, so it is left out. */
const moved = (before: Places, now: Places, below: (part: string) => boolean = () => false) =>
  Object.entries(before).filter(([part]) => !below(part)).flatMap(([part, was]) => {
    const is = now[part];
    return is && is.every((n, i) => Math.abs(n - was[i]!) <= 0.5) ? [] : [`${part}: ${was.map((n) => n.toFixed(1))} -> ${is?.map((n) => n.toFixed(1)) ?? 'gone'}`];
  });
const named = (element: Element) => `${element.tagName.toLowerCase()} ${element.getAttribute('aria-label') ?? element.id ?? ''} ${element.textContent?.slice(0, 40)}`;
/** What is drawn past the sides of its section. */
const outside = (section: HTMLElement) => {
  const edge = section.getBoundingClientRect();
  return [...section.querySelectorAll('*')].filter((element) => {
    const r = element.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && (r.right > edge.right + 1 || r.left < edge.left - 1);
  }).map(named);
};
/** What a finger has less than 44 pixels for. */
const small = (elements: Iterable<Element>) => [...elements].filter((element) => element.getBoundingClientRect().height < 43.5).map(named);

// ── Who it applies to ────────────────────────────────────────────────────────────────────────────────────────
/** The company, then the fourteen fields of the first group, then those of the next. */
const fields = () => [...who().querySelectorAll<HTMLElement>('[role="group"][aria-labelledby]')];
const COMPANY = 0, DEPARTMENT = 1, EMPLOYEES = 6, DIVISION = 7, NEXT_GROUP = 14;
const boxOf = (field: HTMLElement) => field.querySelector<HTMLElement>('button[aria-expanded]')!.parentElement!;
const opener = (field: number) => fields()[field]!.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
const chips = (field: number) => [...boxOf(fields()[field]!).querySelectorAll<HTMLButtonElement>('button[aria-label]')];
const allCompanies = () => who().querySelector<HTMLInputElement>('label input[type="checkbox"]')!;
const add = () => who().querySelector<HTMLButtonElement>('button[class~="border-dashed"]')!;
/** Everything of the section by name, but for the fields of a closed More conditions, and the section after it. */
const whoPlaces = (): Places => Object.fromEntries([
  ...fields().flatMap((field, i) => (field.closest('details:not([open])') ? [] : [[`field ${i}`, place(boxOf(field))] as const])),
  ['all companies', place(allCompanies().closest('label')!)],
  ...[...who().querySelectorAll('h3')].map((title, i) => [`group ${i + 1}`, place(title)] as const),
  ...[...who().querySelectorAll('summary')].map((more, i) => [`more of group ${i + 1}`, place(more)] as const),
  ...[...who().querySelectorAll('[data-matches]')].map((line, i) => [`matches of group ${i + 1}`, place(line)] as const),
  ['add', place(add())], ['next section', place(levels())],
]);
const rows = (field: number) => [...fields()[field]!.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')];
async function openList(field: number, count: number) {
  await press(opener(field));
  await waitFor(() => expect(rows(field)).toHaveLength(count), { timeout: 5000 });
  await frames();
}
async function closeList(field: number) {
  await act(async () => { fireEvent.keyDown(fields()[field]!, { key: 'Escape' }); });
  await waitFor(() => expect(opener(field).getAttribute('aria-expanded')).toBe('false'));
  await frames();
}
/** Opens the list, takes this row and closes it. */
async function choose(field: number, row: number, count: number) {
  await openList(field, count);
  await press(rows(field)[row]!);
  await closeList(field);
}
/** The words in a box that are taller or wider than their place in it. */
const cut = () => fields().flatMap((field, i) => {
  const button = field.querySelector<HTMLElement>('button[aria-expanded]')!;
  return button.scrollHeight > button.clientHeight + 1 || button.scrollWidth > button.clientWidth + 1 ? [`field ${i}: ${button.textContent}`] : [];
});

describe('1. who it applies to: nothing moves while it is filled in', () => {
  it.each(CASES)('%s, %s, %s', async (size, look, locale) => {
    const { errors } = await form(size, { look, locale, name: 'Retail Approval' });
    // The eight further fields are open, so all fifteen are measured.
    await press(who().querySelector('summary')!);
    await waitFor(() => expect(place(boxOf(fields()[14]!))[3]).toBeGreaterThan(40));
    await frames();
    const first = CATALOGUES[locale].leaveApprovalTemplates.workflows.who.companyFirst;
    expect(fields()).toHaveLength(15);
    expect(fields().slice(1).map((_, i) => opener(i + 1)).filter((one) => !one.disabled || one.textContent !== first), 'every filter waits for a company').toEqual([]);
    expect([cut(), outside(who())]).toEqual([[], []]);
    expect(small([...fields().map(boxOf), add(), who().querySelector('summary')!, allCompanies().closest('label')!]), 'a finger finds everything').toEqual([]);

    // The first company, All companies and back: the filters take their colour, and nothing takes another place.
    const empty = whoPlaces(), steps: Record<string, string[]> = {};
    await choose(COMPANY, 0, 3);
    expect([chips(COMPANY).length, opener(DEPARTMENT).disabled]).toEqual([1, false]);
    steps['the first company'] = moved(empty, whoPlaces());
    await press(allCompanies());
    steps['All companies'] = moved(empty, whoPlaces());
    await press(allCompanies());
    steps['and not all'] = moved(empty, whoPlaces());

    // The first value of a field: a short one, a person with an employee number, and one of the further fields.
    await choose(DEPARTMENT, 0, 1);
    steps['a department'] = moved(empty, whoPlaces());
    expect(who().querySelector('[data-matches]')!.textContent).toContain(VALUES.departmentIds[0].label);
    await press(chips(DEPARTMENT)[0]!);
    await choose(EMPLOYEES, 0, 1);
    steps['an employee'] = moved(empty, whoPlaces());
    await press(chips(EMPLOYEES)[0]!);
    await choose(DIVISION, 0, 1);
    steps['a division'] = moved(empty, whoPlaces());
    expect([cut(), outside(who())], 'filled in').toEqual([[], []]);

    // Another group stands under the first, asks for something, and gets it.
    const under = (part: string) => ['add', 'next section'].includes(part);
    await press(add());
    await frames();
    steps['a second group'] = moved(empty, whoPlaces(), under);
    const two = whoPlaces();
    await choose(DEPARTMENT + NEXT_GROUP, 0, 1);
    steps['a department of the second group'] = moved(two, whoPlaces());
    expect([small([...who().querySelectorAll('h3 ~ button')]), outside(who())]).toEqual([[], []]);
    await press(who().querySelector<HTMLButtonElement>('h3 ~ button')!);
    steps['the second group removed'] = moved(empty, whoPlaces());

    // No company again: greyed, and in place.
    await press(chips(COMPANY)[0]!);
    expect(opener(DEPARTMENT).disabled).toBe(true);
    steps['no company'] = moved(empty, whoPlaces());
    expect(steps).toEqual(Object.fromEntries(Object.keys(steps).map((step) => [step, []])));
    expect(document.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(SCREENS[size].width);
    expect(errors, errors.join('\n')).toEqual([]);
  }, 60_000);

  it.each(SIZES)('%s: values that need another line leave the open list, and everything above and beside the field, where it was', async (size) => {
    const { errors } = await form(size, { name: 'Retail Approval', reach: { allCompanies: true } });
    opener(EMPLOYEES).scrollIntoView({ block: 'center' });
    await openList(EMPLOYEES, 2);
    const list = () => place(document.getElementById(opener(EMPLOYEES).getAttribute('aria-controls')!)!);
    const opened = list(), before = whoPlaces(), under = (part: string) => /^(more|matches|add|next)/.test(part) || part === `field ${EMPLOYEES}`;
    for (const row of [0, 1]) {
      await press(rows(EMPLOYEES)[row]!);
      await frames();
      expect(moved({ list: opened, ...before }, { list: list(), ...whoPlaces() }, under), `after ${row + 1}`).toEqual([]);
    }
    const [was, is] = [before[`field ${EMPLOYEES}`]!, place(boxOf(fields()[EMPLOYEES]!))];
    expect([is[0], is[1], is[2]], 'the field grows downwards').toEqual([was[0], was[1], was[2]]);
    expect(is[3], 'the second name stands under the first').toBeGreaterThan(was[3] + 20);
    // The open list may be wider than its field and end beside the section, inside the window (test/leave-workflow-list-86f2a191.browser.test.tsx).
    await closeList(EMPLOYEES);
    expect(outside(who())).toEqual([]);
    expect(errors, errors.join('\n')).toEqual([]);
  }, 60_000);
});

// ── The approval levels ──────────────────────────────────────────────────────────────────────────────────────
const hrTick = (level = 0) => levels().querySelectorAll<HTMLInputElement>('input[type="checkbox"][aria-describedby$="-hr-help"]')[level]!;
const mode = (which: 0 | 1) => levels().querySelectorAll<HTMLInputElement>('input[type="radio"]')[which]!;
const cards = () => [...levels().querySelectorAll<HTMLElement>('ol[aria-label] > li[tabindex="-1"]')];
const edit = (card: HTMLElement) => card.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
const typeSelect = () => levels().querySelector<HTMLSelectElement>('select[id$="-type"]')!;
const superiorSelect = () => levels().querySelector<HTMLSelectElement>('select[id$="-superior"]')!;
const older = () => levels().querySelector<HTMLElement>('[id$="-older"]')!;
const levelPlaces = (): Places => Object.fromEntries([...levels().querySelectorAll('h3, h4, li, input, select, button, label')].map((element, i) => [`${i} ${element.tagName.toLowerCase()}`, place(element)]));
const HR_LEVEL = { kind: 'hr_admin', employmentId: null, alternates: [] };

describe('2. the approval levels: nothing moves, everything fits', () => {
  it.each(CASES)('%s, %s, %s', async (size, look, locale) => {
    const { errors } = await form(size, { look, locale, id: ID, name: 'Retail Approval', reach: { allCompanies: true }, levels: ['direct_manager', HR_LEVEL] });
    expect(cards()).toHaveLength(2);
    expect(small([...levels().querySelectorAll('button, select, label:has(input)')]), 'a finger finds everything').toEqual([]);
    expect(outside(levels()), 'closed').toEqual([]);

    const closed = levelPlaces(), steps: Record<string, string[]> = {};
    await press(hrTick());
    expect(hrTick().checked).toBe(true);
    steps['HR can approve'] = moved(closed, levelPlaces());
    await press(mode(1));
    expect([hrTick().checked, hrTick().disabled]).toEqual([false, true]);
    steps['Everyone Needs to Approve greys the box'] = moved(closed, levelPlaces());
    await press(mode(0));
    expect([hrTick().checked, hrTick().disabled]).toEqual([true, false]);
    steps['Any One Approver'] = moved(closed, levelPlaces());

    await press(edit(cards()[0]!));
    const open = levelPlaces();
    for (const kind of ['fifth_level_manager', 'manager_manager', 'direct_manager']) {
      await set(superiorSelect(), kind);
      steps[kind] = moved(open, levelPlaces());
    }
    await press(hrTick());
    steps['HR cannot approve'] = moved(open, levelPlaces());
    expect(steps).toEqual(Object.fromEntries(Object.keys(steps).map((step) => [step, []])));
    expect(outside(levels()), 'Direct Superior open').toEqual([]);

    // The older source: its label, its note, and its list with one source more than the two.
    await press(edit(cards()[1]!));
    const card = cards()[1]!, note = older().getBoundingClientRect(), edge = card.getBoundingClientRect();
    expect([typeSelect().options.length, typeSelect().value]).toEqual([3, 'hr_admin']);
    expect([note.left >= edge.left, note.right <= edge.right, note.bottom <= edge.bottom, older().scrollWidth <= older().clientWidth + 1]).toEqual([true, true, true, true]);
    expect(outside(levels()), 'the older source open').toEqual([]);
    expect(document.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(SCREENS[size].width);
    expect(errors, errors.join('\n')).toEqual([]);
  }, 60_000);
});

// ── What can be read ─────────────────────────────────────────────────────────────────────────────────────────
const canvas = document.createElement('canvas');
canvas.width = canvas.height = 1;
const pixel = canvas.getContext('2d', { willReadFrequently: true })!;
/** Colours laid over each other as the engine paints them, whatever notation they are written in: how bright the result is. */
function brightness(colors: string[]): number {
  pixel.fillStyle = '#fff';
  pixel.fillRect(0, 0, 1, 1);
  for (const color of colors) { pixel.fillStyle = color; pixel.fillRect(0, 0, 1, 1); }
  return [...pixel.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
}
function contrast(element: Element): number {
  const ground: string[] = [];
  for (let up: Element | null = element; up; up = up.parentElement) ground.unshift(getComputedStyle(up).backgroundColor);
  const [ink, paper] = [brightness([...ground, getComputedStyle(element).color]), brightness(ground)];
  return (Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05);
}

describe('3. what is new can be read', () => {
  it.each([['atelier', false], ['atelier', true], ['classic', false], ['classic', true], ['monolith', false]] as const)('%s, dark: %s', async (look, dark) => {
    await form('desktop', { look, dark, id: ID, name: 'Retail Approval', levels: ['direct_manager', HR_LEVEL],
      reach: { companyIds: [RETAIL_CO], eligibility: { groups: [{ departmentIds: [VALUES.departmentIds[0].value] }] } } });
    await press(add());
    const lines = [...who().querySelectorAll('[data-matches]')], badge = cards()[1]!.querySelector('p + *')!;
    expect(lines).toHaveLength(2);
    expect(badge.textContent).toBe('Older source');
    const seen = { matches: lines[0]!, 'asks for something': lines[1]!, chip: chips(DEPARTMENT)[0]!.previousElementSibling!, badge, note: older(),
      'the tick': hrTick().nextElementSibling!.firstElementChild!, 'its hint': hrTick().nextElementSibling!.lastElementChild!, 'its hint, greyed': hrTick(1).nextElementSibling!.lastElementChild! };
    expect(hrTick(1).disabled).toBe(true);
    const poor = Object.entries(seen).map(([part, element]) => [part, Math.round(contrast(element) * 10) / 10] as const).filter(([, ratio]) => ratio < 4.5);
    expect(poor).toEqual([]);
  }, 60_000);
});

/** THE PICTURES, as the real engine draws them: one line of JSON each, to be laid beside the approved sketches. */
describe('4. the pictures', () => {
  /** The window as tall as the page, so the save bar stands under everything; and the runner's own shrinking of the page off. */
  const shot = async (name: string, element: HTMLElement, more: Record<string, unknown> = {}) => {
    await page.viewport(window.innerWidth, document.documentElement.scrollHeight + 8);
    window.scrollTo(0, 0);
    await frames();
    const frame = window.frameElement!.parentElement!, style = frame.getAttribute('style'), scale = frame.getAttribute('data-scale');
    const put = (attribute: string, value: string | null) => (value === null ? frame.removeAttribute(attribute) : frame.setAttribute(attribute, value));
    frame.style.setProperty('transform', 'none', 'important');
    frame.setAttribute('data-scale', '1');
    try {
      const image = await page.screenshot({ element, path: `../.vitest-attachments/bf9cab9e-r3-${name}.png`, animations: 'disabled', scale: 'css', base64: true,
        style: '#vitest-tester [data-scale], #tester-ui [data-scale] { transform: none !important; }' });
      const header = new DataView(Uint8Array.from(atob(image.base64), (char) => char.charCodeAt(0)).buffer), box = element.getBoundingClientRect();
      expect(Math.abs(header.getUint32(16) - box.width), 'the picture is as wide as the section').toBeLessThanOrEqual(2);
      expect(Math.abs(header.getUint32(20) - box.height), 'and as tall').toBeLessThanOrEqual(2);
      console.info('LEAVE_SOURCES_PREVIEW ' + JSON.stringify({ name: `bf9cab9e-r3-${name}`, ...more, png: image.base64 }));
    } finally {
      put('style', style);
      put('data-scale', scale);
    }
  };
  const person = (n: number) => `0eeeeeee-0000-4000-8000-00000000000${n}`;
  const DEPARTMENTS = ['Finance', 'Operations'].map((label, i) => ({ value: `0fffffff-0000-4000-8000-00000000000${i + 1}`, label, code: null }));
  const TWO = [{ value: person(1), label: 'Aina Rahman', code: 'CO-0067' }, { value: person(2), label: 'Daniel Tan', code: 'CO-0102' }];
  const SKETCH_1 = {
    id: ID, code: 'WF-003', name: 'Finance and Operations', reach: { companyIds: [RETAIL_CO, FOODS_CO, KENARI_CO],
      eligibility: { groups: [{ departmentIds: DEPARTMENTS.map((one) => one.value), employmentTypes: ['full_time'] }, { employeeIds: TWO.map((one) => one.value) }] } },
    names: { ...NAMES, ...Object.fromEntries([...DEPARTMENTS.map((one) => [`departmentIds:${one.value}`, one]), ...TWO.map((one) => [`employeeIds:${one.value}`, one])]) },
  };
  const STAFF = ['Farah Contoh', 'Grace Contoh', 'Hafiz Contoh', 'Jason Contoh'].map((name, i) => ({ id: person(i + 3), name, employeeCode: `CO-00${21 + i}`, position: 'Operations Lead' }));
  const SKETCH_2 = [{ kind: 'direct_manager', alternates: ['hr_admin'] },
    { kind: 'manager_manager', source: 1, mode: 'all_required', sequentialSources: true,
      alternates: [{ kind: 'specific_employee', employmentId: person(3), source: 2 }, { kind: 'specific_employee', employmentId: person(4), source: 2 }] }];

  it.each([['desktop', 'en'], ['phone', 'en'], ['desktop', 'ta']] as const)('sketch 1, who it applies to: %s, %s', async (size, locale) => {
    await form(size, { ...SKETCH_1, locale });
    expect([...who().querySelectorAll('[data-stray]')]).toEqual([]);
    expect([chips(COMPANY).length, chips(DEPARTMENT).length, chips(EMPLOYEES + NEXT_GROUP).length]).toEqual([3, 2, 2]);
    await shot(`1-who-it-applies-to-${SCREENS[size].width}-${locale}`, who());
  }, 60_000);

  /** A browser draws the open list of a `select` in a window of its own, outside the page: the line says what the list offers instead. */
  it.each(SIZES)('sketch 2, the two approver sources and the tick for HR: %s', async (size) => {
    await form(size, { id: ID, name: 'Retail Approval', reach: { allCompanies: true }, levels: SKETCH_2, employees: STAFF });
    expect([hrTick().checked, hrTick(1).checked, hrTick(1).disabled]).toEqual([true, false, true]);
    await press(edit(cards()[0]!));
    act(() => { typeSelect().focus(); });
    const list = [...typeSelect().options].map((option) => option.textContent);
    expect(list).toEqual(['Direct Superior', 'Selected Employees']);
    await shot(`2-two-approver-sources-${SCREENS[size].width}-en`, levels(), { list });
  }, 60_000);

  it.each([['desktop', 'light'], ['phone', 'light'], ['desktop', 'dark'], ['phone', 'dark']] as const)('sketch 3, a workflow saved with HR: %s, %s', async (size, theme) => {
    await form(size, { dark: theme === 'dark', id: ID, name: 'Retail Approval', reach: { allCompanies: true }, levels: ['direct_manager', HR_LEVEL] });
    expect(screen.getByText('Any HR administrator.')).toBeVisible();
    await shot(`3-workflow-saved-with-hr-${SCREENS[size].width}-en${theme === 'dark' ? '-dark' : ''}`, levels());
  }, 60_000);
});

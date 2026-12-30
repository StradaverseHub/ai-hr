import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import en from '../messages/en.json';
import '../app/globals.css';

vi.mock('../app/admin/personnel/[employmentId]/actions', () => ({
  correctHireDetailsAction: vi.fn(async () => {}), createMovementEventAction: vi.fn(async () => {}),
  editMovementEventAction: vi.fn(async () => {}), saveMovementPageAction: vi.fn(async () => null),
}));
vi.mock('../app/admin/personnel/[employmentId]/rehire-actions', () => ({
  rehireEmploymentAction: vi.fn(async () => null),
}));
vi.mock('../components/derived-organisation-fields', () => ({
  useDerivedOrganisation: () => ({ data: { status: 'legacy', managed: false }, loading: false }),
  DerivedOrganisationFields: () => null,
}));

import { MovementNewEvent, type MovementCurrentValues } from '../app/admin/personnel/[employmentId]/movement-new-event';
import { HistoryMovementEditForm } from '../app/admin/personnel/[employmentId]/history-movement-edit-form';
import { HireCorrectionForm } from '../app/admin/personnel/[employmentId]/hire-correction-form';
import type { ReactNode } from 'react';

afterEach(cleanup);
const companies = [{ id: 'north', name: 'Fictional North' }, { id: 'south', name: 'Fictional South' }];
const organisation = { departments: [], positions: [], businessUnits: [], locations: [] };
const current: MovementCurrentValues = {
  companyId: 'north', companyName: 'Fictional North', departmentId: null, positionId: null,
  businessUnitId: null, locationId: null, employmentType: 'full_time', gradeId: null,
  managerEmploymentId: null, basicSalary: null, currency: null, payMode: null, paymentTerm: null,
  orgDivision: null, employmentCategory: null, orgRegion: null, orgBranch: null, orgTeam: null,
  orgSection: null, orgLine: null, orgBase: null,
};

function mount(ui: ReactNode) {
  return render(<NextIntlClientProvider locale="en" messages={en}>
    <main className="mx-auto max-w-4xl p-4">{ui}</main>
  </NextIntlClientProvider>).container.querySelector('form')!;
}

async function capture(form: HTMLFormElement, name: string, width: number) {
  await page.viewport(width, Math.max(760, form.scrollHeight + 32));
  expect(form.scrollWidth).toBeLessThanOrEqual(form.clientWidth + 1);
  const evidence = await page.screenshot({element:form,animations:'disabled',scale:'css',base64:true,
    path:`../.vitest-attachments/movement-${name}.png`});
  console.info('MOVEMENT_FORM_PREVIEW '+JSON.stringify({name,png:evidence.base64}));
}

it('offers historical Employment Dates for a lifecycle type without its forward controls', async () => {
  await page.viewport(390, 800);
  const form = mount(<MovementNewEvent {...organisation} employmentId="example" today="2026-11-19"
    isBlacklisted={false} current={current} companies={companies} grades={[]} managers={[]} employmentTypes={[]}
    profileOptions={{division:[],category:[],region:[],branch:[],team:[],section:[],line:[],base:[]}} terminationReasons={[]} cancelHref="/history"
    types={[{code:'termination',label:'Termination',behaviourKind:'termination'}]} />);
  const mode = form.querySelector<HTMLInputElement>('input[name="recordHistory"]')!;
  fireEvent.click(mode);
  expect(new FormData(form).get('recordHistory')).toBe('1');
  expect(form.querySelector('[name="terminationReasonCode"]')).toBeNull();
  expect(form.querySelector('[name="historyDate.before.tenderResignationDate"]')).toBeTruthy();
  expect(form.querySelector('[name="historyPay.before.basicSalary"]')).toBeNull();
  await capture(form, 'new-history-mobile', 390);
});

it('prefills the original Entity Transfer record and submits its stable revision', async () => {
  await page.viewport(1200, 850);
  const form = mount(<HistoryMovementEditForm employmentId="example" movementId="movement-original"
    revisionId="current-revision" before={{companyId:'south'}} effectiveDate="2026-06-01" companies={companies}
    selectedCompanyId="north" orgByCompany={{north:organisation,south:organisation}} fallbackOrganisation={organisation}
    historyPayAllowed dates={{confirmationDate:{before:'2026-02-01'}}}
    pay={{paymentMethod:{before:'cash'}}} cancelHref="/history" context={{}} />);
  const submitted = new FormData(form);
  expect(submitted.get('movementId')).toBe('movement-original');
  expect(submitted.get('revisionId')).toBe('current-revision');
  expect(submitted.get('history.companyId')).toBe('south');
  expect(submitted.get('historyDate.before.confirmationDate')).toBe('2026-02-01');
  expect(submitted.get('historyPay.before.paymentMethod')).toBe('cash');
  await capture(form, 'edit-entity-desktop', 1200);
});

it('offers the original company and effective date in the same Hire Correction form', async () => {
  await page.viewport(1200, 850);
  const form = mount(<HireCorrectionForm employmentId="example" heading="Hired · 1 January 2026" fields={[]}
    cancelHref="/history" information={[
      {field:'companyId', label:'Company', value:'north', display:'Fictional North', type:'select', options:companies},
      {field:'hiredOn', label:'Group Join Date', value:'2026-01-01', display:'1 January 2026', type:'date'},
      {field:'employmentType', label:'Employment Type', value:'full_time', display:'Full time', type:'select',
        options:[{id:'full_time',name:'Full time'},{id:'contract',name:'Contract'}]},
    ]} />);
  fireEvent.change(form.querySelector('#hire-information-companyId')!, {target:{value:'south'}});
  fireEvent.change(form.querySelector<HTMLInputElement>('#hire-information-hiredOn')!, {target:{value:'2026-01-08'}});
  const submitted = new FormData(form);
  expect(submitted.get('hireInformation_companyId')).toBe('south');
  expect(submitted.get('hireInformation_hiredOn')).toBe('2026-01-08');
  await capture(form, 'correct-hire-desktop', 1200);
});

// ── de4294b2: the long pickers are searchable and A to Z, in a real browser ───────────────────────────────
// Over 100 fictional rows per list, supplied in a scrambled order. The expected order is written independently
// (zero-padded numbers), never recomputed with the code's own sort. Real pointer clicks, so a pick inside the
// wrapping <label> must leave the list closed rather than reopen it.
const pad = (n: number) => String(n).padStart(3, '0');
const scrambled = (prefix: string, label: string, count: number) =>
  Array.from({ length: count }, (_, i) => (i * 37) % count).map(i => ({ id: `${prefix}-${pad(i + 1)}`, name: `${label} ${pad(i + 1)}` }));
const inOrder = (label: string, count: number) => Array.from({ length: count }, (_, i) => `${label} ${pad(i + 1)}`);
const northLists = { departments: scrambled('north-dept', 'Fictional Department', 120), positions: scrambled('north-pos', 'Fictional Position', 110), businessUnits: [], locations: [] };
const southLists = { departments: scrambled('south-dept', 'Southern Department', 105), positions: [], businessUnits: [], locations: [] };
const listRows = () => Array.from(document.querySelectorAll('[role="listbox"] [role="option"]')).map(option => option.textContent);
const hiddenValue = (form: HTMLFormElement, name: string) => form.querySelector<HTMLInputElement>(`input[type="hidden"][name="${name}"]`)?.value;
const searchFor = async (text: string) => {
  const box = document.querySelector<HTMLInputElement>('[role="listbox"]')!.parentElement!.querySelector<HTMLInputElement>('input[type="search"]')!;
  await userEvent.fill(box, text);
};
const optionNamed = (name: string) => Array.from(document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')).find(option => option.textContent === name)!;

it('de4294b2: New Event Department and Position read A to Z, filter, say No results found, post the id and re-scope on Entity Transfer', async () => {
  await page.viewport(1200, 900);
  const form = mount(<MovementNewEvent {...northLists} employmentId="example" today="2026-11-19" isBlacklisted={false}
    current={{ ...current, departmentId: 'north-dept-007' }} companies={companies} grades={[]} managers={[]}
    employmentTypes={[{ value: 'full_time', label: 'Full time' }]} profileOptions={{ division: [], category: [], region: [], branch: [], team: [], section: [], line: [], base: [] }}
    terminationReasons={[]} cancelHref="/history" orgByCompany={{ north: northLists, south: southLists }}
    types={[{ code: 'entityTransfer', label: 'Entity Transfer', behaviourKind: 'entityTransfer' }]} />);
  const department = () => form.querySelector<HTMLButtonElement>('[data-field="departmentId"] button[aria-haspopup="listbox"]')!;
  expect(hiddenValue(form, 'departmentId')).toBe('north-dept-007');
  await userEvent.click(department());
  expect(listRows()).toEqual([en.people.detail.movement.form.selectPlaceholder, ...inOrder('Fictional Department', 120)]);
  await searchFor('010');
  expect(listRows()).toEqual(['Fictional Department 010']);
  await searchFor('zzz');
  expect(listRows()).toEqual([]);
  expect(document.querySelector('[role="listbox"]')!.textContent).toBe(en.people.detail.movement.form.noResults);
  await capture(form, 'searchable-department-no-results-desktop', 1200);
  await searchFor('042');
  await userEvent.click(optionNamed('Fictional Department 042'));
  expect(hiddenValue(form, 'departmentId'), 'the id is posted, never the label').toBe('north-dept-042');
  expect(new FormData(form).get('departmentId')).toBe('north-dept-042');
  expect(document.querySelector('[role="listbox"]'), 'the pick closes the list').toBeNull();

  await userEvent.click(form.querySelector<HTMLButtonElement>('[data-field="positionId"] button[aria-haspopup="listbox"]')!);
  expect(listRows()).toEqual([en.people.detail.movement.form.none, ...inOrder('Fictional Position', 110)]);
  await userEvent.click(optionNamed('Fictional Position 101'));
  expect(hiddenValue(form, 'positionId')).toBe('north-pos-101');

  await userEvent.selectOptions(form.querySelector<HTMLSelectElement>('select[name="companyId"]')!, 'south');
  expect(new FormData(form).get('departmentId'), 'the leaving company department is never submitted').toBe('');
  expect(new FormData(form).get('positionId')).toBe('');
  await userEvent.click(department());
  expect(listRows()).toEqual([en.people.detail.movement.form.selectPlaceholder, ...inOrder('Southern Department', 105)]);
  await capture(form, 'searchable-department-rescoped-mobile', 390);
});

it('de4294b2: Edit Event keeps Leave unchanged, None first and an off-catalog value selected (dark)', async () => {
  await page.viewport(1200, 900);
  document.documentElement.classList.add('dark');
  try {
    const form = mount(<HistoryMovementEditForm employmentId="example" movementId="movement-original"
      revisionId="current-revision" before={{ companyId: 'north', positionId: 'retired-position' }} effectiveDate="2026-06-01" companies={companies}
      selectedCompanyId="north" orgByCompany={{ north: northLists, south: southLists }} fallbackOrganisation={northLists}
      historyPayAllowed={false} cancelHref="/history" context={{}} />);
    expect(new FormData(form).get('history.positionId')).toBe('retired-position');
    const position = form.querySelector<HTMLInputElement>('input[name="history.positionId"]')!.parentElement!.querySelector('button')!;
    const legacy = `retired-position ${en.people.detail.optionLegacySuffix}`;
    expect(position.textContent).toBe(legacy);
    await userEvent.click(position);
    expect(listRows()).toEqual([en.people.detail.movement.form.historyUnchanged, legacy, en.people.detail.movement.form.none, ...inOrder('Fictional Position', 110)]);
    await capture(form, 'searchable-edit-position-dark-desktop', 1200);
    await userEvent.click(optionNamed(en.people.detail.movement.form.none));
    expect(new FormData(form).get('history.positionId')).toBe('__clear__');
    expect(document.querySelector('[role="listbox"]'), 'the pick inside the field label closes the list').toBeNull();
  } finally {
    document.documentElement.classList.remove('dark');
  }
});

// ── New Movement: a press on either tick stays, and the record-only choice keeps its place ─────────────────
// Real presses in a real browser. A form that draws itself again between the two halves of a press puts the tick back, and
// the press is lost; jsdom sends both halves as one and does not show it.
const F = en.people.detail.movement.form;
const newMovement = (over: { rateAmount?: string } = {}) => mount(<MovementNewEvent {...northLists} employmentId="example" today="2026-11-19" isBlacklisted={false}
  current={{ ...current, departmentId: 'north-dept-007', basicSalary: '4200.00', currency: 'MYR', payMode: 'monthly', paymentTerm: 'monthly', ...over }}
  companies={companies} grades={[]} managers={[]} employmentTypes={[{ value: 'full_time', label: 'Full time' }]}
  profileOptions={{ division: [], category: [], region: [], branch: [], team: [], section: [], line: [], base: [] }}
  terminationReasons={[]} cancelHref="/history" types={[{ code: 'transfer', label: 'Transfer', behaviourKind: 'transfer' }]} />);
const tickOf = (form: HTMLFormElement, name: string) => form.querySelector<HTMLInputElement>(`input[type="checkbox"][name="${name}"]`)!;
const saveOf = (form: HTMLFormElement) => within(form).getByRole('button', { name: F.save });
/** The form reads its own values a moment after a choice. Offered: it found no change, so the record-only choice can be used. */
const offered = (form: HTMLFormElement, can = true) => expect.poll(() => tickOf(form, 'recordOnly')?.matches(':enabled')).toBe(can);
const choose = async (form: HTMLFormElement, field: string, find: string) => {
  await userEvent.click(form.querySelector<HTMLButtonElement>(`[data-field="${field}"] button[aria-haspopup="listbox"]`)!);
  await searchFor(find);
  await userEvent.click(document.querySelector<HTMLElement>('[role="listbox"] [role="option"]')!);
};

for (const width of [1200, 390]) {
  it(`New Movement: a press on the box, a press on its words and the space bar each turn a tick on and off (${width} wide)`, async () => {
    await page.viewport(width, 900);
    const form = newMovement();
    await offered(form);
    const lost: string[] = [];
    for (const name of ['recordOnly', 'recordHistory']) {
      const presses: [string, () => Promise<unknown>][] = [
        ['the box', () => userEvent.click(tickOf(form, name))],
        ['its words', () => userEvent.click(tickOf(form, name).closest('label')!.querySelector('span')!)],
        ['the space bar', () => { tickOf(form, name).focus(); return userEvent.keyboard(' '); }],
      ];
      for (const [how, press] of [...presses, ...presses]) {
        const before = tickOf(form, name).checked;
        await press();
        if (tickOf(form, name).checked === before) lost.push(`${name}: ${how}, ${before ? 'off' : 'on'}`);
      }
    }
    expect(lost, 'presses that changed nothing').toEqual([]);

    // What the ticks are for: Save waits for the first, the second opens the fields of Record history.
    await offered(form);
    expect(saveOf(form)).toHaveProperty('disabled', true);
    await userEvent.click(tickOf(form, 'recordOnly'));
    expect(saveOf(form)).toHaveProperty('disabled', false);
    expect(new FormData(form).get('recordOnly')).toBe('1');
    await userEvent.click(tickOf(form, 'recordHistory'));
    expect(new FormData(form).get('recordHistory')).toBe('1');
    expect(new FormData(form).has('recordOnly'), 'Record history is not a record only').toBe(false);
    expect(form.querySelector('[name="history.departmentId"]')).toBeTruthy();
  });

  it(`New Movement: nothing moves when a choice takes the record-only tick away and gives it back (${width} wide)`, async () => {
    await page.viewport(width, 900);
    const form = newMovement(), size = width === 390 ? 'mobile' : 'desktop';
    await offered(form);
    /** Where every caption, field and button stands in the form. */
    const places = () => new Map([...form.querySelectorAll<HTMLElement>('label, a, button, summary, input:not([type="hidden"]), select, p, [data-field]')]
      .filter((el) => el.offsetWidth > 0)
      .map((el) => { const at = el.getBoundingClientRect(), top = form.getBoundingClientRect(); return [el, [at.x - top.x, at.y - top.y, at.width, at.height].map(Math.round).join(' ')] as const; }));
    const movedSince = (before: Map<HTMLElement, string>) => {
      const now = places();
      return [...before].filter(([el, at]) => now.get(el) !== at).map(([el, at]) => `${el.tagName.toLowerCase()} ${el.textContent?.trim().slice(0, 30)}: ${at} -> ${now.get(el) ?? 'gone'}`);
    };
    const before = places();
    expect(before.size).toBeGreaterThan(30);

    await userEvent.click(tickOf(form, 'recordOnly'));
    await choose(form, 'departmentId', 'Fictional Department 042');
    expect(new FormData(form).get('departmentId')).toBe('north-dept-042');
    expect(movedSince(before), 'a value differs').toEqual([]);
    // In its place, but nothing to tick: an ordinary change is saved.
    await offered(form, false);
    expect(tickOf(form, 'recordOnly').checked).toBe(false);
    expect(movedSince(before), 'and once the form has read it').toEqual([]);
    expect(new FormData(form).has('recordOnly')).toBe(false);
    expect(saveOf(form)).toHaveProperty('disabled', false);
    await capture(form, `record-only-not-offered-${size}`, width);

    await page.viewport(width, 900);
    await choose(form, 'departmentId', 'Fictional Department 007');
    await offered(form);
    expect(movedSince(before), 'the same value again').toEqual([]);
    await capture(form, `record-only-offered-${size}`, width);

    // This measurement sees a row that is pushed down.
    const row = document.createElement('p');
    row.style.height = '10px';
    form.prepend(row);
    expect(movedSince(before).length).toBeGreaterThan(20);
  });
}

it('New Movement: another Currency is a change, so the record-only tick is no longer offered', async () => {
  await page.viewport(1200, 900);
  const form = newMovement();
  await offered(form);
  await choose(form, 'currency', 'SGD');
  expect(new FormData(form).get('currency')).toBe('SGD');
  await expect.poll(() => saveOf(form).matches(':enabled'), { message: 'Save does not wait for a tick' }).toBe(true);
  expect(new FormData(form).has('recordOnly')).toBe(false);
  await choose(form, 'currency', 'MYR');
  await offered(form);
  expect(saveOf(form)).toHaveProperty('disabled', true);
});

for (const width of [1200, 390]) {
  it(`New Movement: another Rate is a change, and Save keeps its place (${width} wide)`, async () => {
    await page.viewport(width, 900);
    const form = newMovement({ rateAmount: '150.00' });
    await offered(form);
    const saveAt = () => Math.round(saveOf(form).getBoundingClientRect().top - form.getBoundingClientRect().top);
    const rate = form.querySelector<HTMLInputElement>('input[name="rateAmount"]')!, stood = saveAt();
    const type = async (value: string) => { await userEvent.clear(rate); await userEvent.type(rate, value); };
    await type('160');
    expect(new FormData(form).get('rateAmount')).toBe('160');
    await expect.poll(() => saveOf(form).matches(':enabled'), { message: 'Save does not wait for a tick' }).toBe(true);
    await offered(form, false);
    expect(new FormData(form).has('recordOnly')).toBe(false);
    expect(saveAt()).toBe(stood);
    // The same amount written another way is no change.
    await type('150');
    await offered(form);
    expect(saveOf(form)).toHaveProperty('disabled', true);
    expect(saveAt()).toBe(stood);
  });
}

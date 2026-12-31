/**
 * 93249794, 9e2b2778, ae9af453, 470dbc9d: the Generate Entitlement flow, RENDERED: its three steps, how HR moves between them, what
 * each one says, and what a browser remembers of it.
 *
 * UPDATED FOR 470dbc9d revision 2, on purpose. The step "Validation & Preview" is withdrawn at the reporter's request, with the
 * figures, the list of reasons and the button that was off until the preview had answered: three steps, who is selected in step 2,
 * what was chosen in step 3, and who failed in the result. The button is off only when nobody is selected or a pasted Employee ID is
 * not known. What did not change: one form with every step mounted, the same field names, the read-only panel on joiners and leavers,
 * no control for an option the product does not have, and the remembered step.
 *
 * What the form POSTS is in test/9e2b2778-generate-payload.dom.test.tsx, the list of step 2 in test/30c294cc-generate-live-count.
 * dom.test.tsx, and the result in test/470dbc9d-generate-result.dom.test.tsx. jsdom applies no CSS, so nothing here is about
 * positions: test/ae9af453-generate-rendered.test.ts and test/470dbc9d-generate.browser.test.tsx measure those.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import {
  G, L, METHOD, STEPS, backButton, beside, box, choices, choose, currentStep, form, generateButton, generateElement, hidden, mountGenerate, nextButton,
  openStep, pasteBox, people, pickMethod, section, selectedCount, settled, staff, stepButton, stubServer, type StubServer,
} from './helpers/generate-form';

let server: StubServer;
beforeEach(() => {
  window.localStorage.clear();
  server = stubServer();
});

const states = () => STEPS.map((key) => stepButton(key).closest<HTMLElement>('[data-step]')!.dataset.state);
const heading = () => screen.getByRole('heading', { level: 2 });
const visible = () => STEPS.filter((key) => !section(key).hidden);
const facts = (block: HTMLElement) => [...block.querySelectorAll('dl > div')].map((d) => [d.querySelector('dt')?.textContent, d.querySelector('dd')?.textContent]);

describe('470dbc9d · the three steps', () => {
  it('shows three numbered steps and starts on the first; every step can be opened at any time', async () => {
    const { user } = mountGenerate(server);
    const bar = screen.getByRole('navigation', { name: L.generateFlowAria });
    expect(within(bar).getAllByRole('listitem').map((li) => li.querySelector('[title]')?.textContent)).toEqual([
      'Leave Selection', 'Employee Selection', 'Process',
    ]);
    expect(states()).toEqual(['current', 'upcoming', 'upcoming']);
    expect(within(bar).getAllByRole('button').map((b) => b.getAttribute('aria-current'))).toEqual(['step', null, null]);
    for (const key of ['process', 'employees', 'types'] as const) {
      expect(stepButton(key).disabled, key).toBe(false);
      await openStep(user, key);
      expect(currentStep()).toBe(key);
      expect(visible()).toEqual([key]);
    }
  });

  it('EVERY step stays mounted: a hidden step still posts its values', () => {
    mountGenerate(server);
    expect(visible()).toEqual(['types']);
    for (const key of STEPS) expect(section(key).isConnected).toBe(true);
    expect(form().querySelector('select[name="year"]')).toBeTruthy();
    expect(form().querySelector('input[name="targetMode"]')).toBeTruthy();
  });

  it('each step has a heading and an instruction, Back on every step but the first, Next on every step but the last', async () => {
    const { user } = mountGenerate(server);
    await settled();
    const said: string[] = [];
    for (const key of STEPS) {
      await openStep(user, key);
      said.push(heading().textContent!);
      expect(heading().nextElementSibling?.textContent?.length, `${key}: one instruction`).toBeGreaterThan(20);
      expect(Boolean(backButton()), `Back on ${key}`).toBe(key !== 'types');
      expect(Boolean(nextButton()), `Next on ${key}`).toBe(key !== 'process');
      expect(Boolean(generateButton()), `Generate Entitlement on ${key}`).toBe(key === 'process');
    }
    expect(said).toEqual([G.types.title, G.who.title, G.confirm.title].map((title, i) => `Step ${i + 1} of 3: ${title}`));
  });

  it('a step has its tick once HR has been through it; Process never has one', async () => {
    const { user } = mountGenerate(server);
    await settled();
    await user.click(nextButton()!);
    expect(states()).toEqual(['finished', 'current', 'upcoming']);
    await user.click(nextButton()!);
    expect(states()).toEqual(['finished', 'finished', 'current']);
    await openStep(user, 'types');
    expect(states()).toEqual(['current', 'finished', 'upcoming']);
  });

  it('a jump past a step gives that step no tick, and Employee Selection has none while nobody is picked', async () => {
    const { user } = mountGenerate(server);
    await settled();
    await openStep(user, 'process');
    expect(states()).toEqual(['finished', 'upcoming', 'current']);
    await openStep(user, 'employees');
    await pickMethod(user, 'individual');
    await openStep(user, 'process');
    expect(states()).toEqual(['finished', 'upcoming', 'current']);
    expect(beside()).toBe(L.generateEmployeeNonePicked);
    expect(generateButton()!.disabled).toBe(true);
  });

  it('nothing of the preview is left on any step', async () => {
    const { user } = mountGenerate(server);
    await openStep(user, 'employees');
    await settled();
    await openStep(user, 'process');
    expect(form().querySelectorAll('[data-testid="generate-figures"], [data-testid="generate-people"], [data-filter], [data-status]')).toHaveLength(0);
    expect(form().textContent).not.toMatch(/Validation|Preview|Ready to Generate|Needs Review|will receive/i);
  });
});

describe('9e2b2778 · step 1', () => {
  it('has the year and the leave types beside a READ-ONLY panel on joiners and leavers', () => {
    mountGenerate(server);
    const first = section('types');
    expect(within(first).getByRole('combobox')).toHaveAccessibleName(G.year);
    expect(within(first).getByRole('button', { name: G.types.label })).toBeTruthy();
    expect(within(first).getByText(L.generateAllTypesNote)).toBeTruthy();

    const panel = within(first).getByRole('group', { name: 'How this run treats joiners and leavers' });
    // Written out, not read from the catalogue: this is the wording the reporter approved, with the leaver line in its
    // conditional form (the engine caps a leaver only where the leave type's rules prorate).
    expect(facts(panel)).toEqual([
      ['New employees', 'Automatic: anyone who joins during the year earns from their join date, on the leave type’s own earning method. This run does not decide it.'],
      ['Employees who leave', 'Handled by the existing leave rules, where the leave type’s rules prorate on leaving. This run does not decide it.'],
      ['Not available yet', 'Recalculate previous year.'],
    ]);
    expect(panel.querySelectorAll('input, select, textarea, button, [role="switch"], [role="checkbox"]')).toHaveLength(0);
  });

  it('what is chosen shows as tags with a count; a tag and Clear remove; a search finds nothing in words', async () => {
    const { user } = mountGenerate(server);
    const tags = () => within(screen.getByRole('list', { name: G.types.tags })).queryAllByRole('listitem').map((li) => li.textContent);
    expect(screen.getByText('No leave type selected')).toBeTruthy();
    await choose(user, G.types.label, 'Annual Leave', 'Sick Leave');
    expect(tags()).toEqual(['Annual Leave', 'Sick Leave']);
    expect(screen.getByText('2 leave types selected')).toBeTruthy();
    expect(hidden('leaveTypeIds')).toEqual(['lt-annual', 'lt-sick']);

    await user.click(screen.getByRole('button', { name: 'Remove Annual Leave' }));
    expect(tags()).toEqual(['Sick Leave']);
    await user.click(screen.getByRole('button', { name: L.generateClearPicked }));
    expect(tags()).toEqual([]);
    expect(hidden('leaveTypeIds')).toEqual([]);

    await user.click(screen.getByRole('button', { name: G.types.label }));
    await user.type(screen.getByRole('searchbox', { name: L.adjustmentsSearchPlaceholder }), 'maternity');
    expect(screen.getByText('No matches')).toBeTruthy();
  });

  it('no option the product does not have is offered as a control, on any step, in any selection method', async () => {
    const { user } = mountGenerate(server);
    await settled();
    // Words that would name one of the options deliberately NOT built, or a joiner or leaver switch.
    const UNBUILT = /until|month|recalculat|previous year|prorat|resign|leaver|who leave|joiner/i;
    const ROLES = ['button', 'checkbox', 'switch', 'combobox', 'textbox', 'radio', 'spinbutton', 'listbox', 'slider'] as const;
    const scan = (names: string[]) => {
      for (const role of ROLES) expect(screen.queryAllByRole(role, { name: UNBUILT, hidden: true }).map((el) => el.textContent), role).toEqual([]);
      // Every control the form holds and posts, by its name: a new option would be a new name.
      const held = [...form().querySelectorAll('input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')]
        .map((el) => el.getAttribute('name'))
        .filter((name): name is string => name !== null);
      expect([...new Set(held)].sort()).toEqual([...names].sort());
    };
    scan(['year', 'targetMode', 'targetModeRadio']);
    await openStep(user, 'employees');
    await pickMethod(user, 'criteria');
    scan(['year', 'targetMode', 'targetModeRadio', 'hiredFrom', 'minYearsOfService']);
    await pickMethod(user, 'individual');
    await screen.findByRole('checkbox', { name: /Irwin Tan/ });
    scan(['year', 'targetMode', 'targetModeRadio', 'employmentIdsRaw']);
  });
});

describe('9e2b2778 · Next and Back walk the steps and keep every choice', () => {
  it('1, 2, 3 and back home, with the year, the leave type, the method and the employee all kept', async () => {
    const { user } = mountGenerate(server);
    expect(currentStep()).toBe('types');
    await user.selectOptions(screen.getByRole('combobox'), '2025');
    await choose(user, G.types.label, 'Sick Leave');

    await user.click(nextButton()!);
    expect(currentStep()).toBe('employees');
    await pickMethod(user, 'individual');
    await user.click(await screen.findByRole('checkbox', { name: /Nadia Rahim/ }));
    await user.click(nextButton()!);
    expect(currentStep()).toBe('process');

    await user.click(backButton()!);
    expect(currentStep()).toBe('employees');
    expect(screen.getByRole<HTMLInputElement>('radio', { name: METHOD.individual }).checked).toBe(true);
    expect(hidden('employmentIds')).toEqual([people[2].id]);
    await user.click(backButton()!);
    expect(currentStep()).toBe('types');
    expect(screen.getByRole<HTMLSelectElement>('combobox').value).toBe('2025');
    expect(hidden('leaveTypeIds')).toEqual(['lt-sick']);
  });
});

describe('470dbc9d · step 3 says what the run will be for', () => {
  it('ALL EMPLOYEES IN THE TABLES, every leave type: the year, the leave types and how many', async () => {
    const { user } = mountGenerate(server);
    await openStep(user, 'process');
    await settled();
    expect(choices()).toEqual({
      year: '2026', types: L.generateReviewAllTypes, employees: '10 employees in the entitlement tables of these leave types Change',
    });
    expect(screen.getByTestId('generate-choices').querySelectorAll('strong')).toHaveLength(3);
    expect(section('process').textContent).toContain(G.confirm.note);
  });

  it('BY FILTERS: each filter with its values, and the way back to change them', async () => {
    const { user } = mountGenerate(server);
    await user.selectOptions(screen.getByRole('combobox'), '2027');
    await choose(user, G.types.label, 'Annual Leave', 'Sick Leave');
    await openStep(user, 'employees');
    await pickMethod(user, 'criteria');
    await choose(user, 'Department', 'Finance', 'Warehouse');
    fireEvent.change(box('hiredFrom'), { target: { value: '2020-03-01' } });
    await openStep(user, 'process');
    await settled();
    expect(choices()).toEqual({
      year: '2027', types: 'Annual Leave, Sick Leave', employees: '10 employees Department: Finance, Warehouse. Hired on or after: 01-Mar-2020. Change',
    });
    await user.click(within(screen.getByTestId('generate-choices')).getByRole('button', { name: G.confirm.change }));
    expect(currentStep()).toBe('employees');
    expect(hidden('departmentIds')).toEqual(['d1', 'd2']);
  });

  it('no filter keeps the warning that the run covers every employee', async () => {
    const { user } = mountGenerate(server);
    await openStep(user, 'employees');
    await pickMethod(user, 'criteria');
    await openStep(user, 'process');
    await settled();
    expect(choices().employees).toBe(`10 employees ${L.generateEveryoneWarning} Change`);
  });

  it('PICKED ONE BY ONE: the people by name, past five of them five and the number of the rest', async () => {
    const seven = Array.from({ length: 7 }, (_, i) => ({ id: `${i}0000000-0000-4000-8000-000000000000`, name: `Picked ${i + 1}`, employeeCode: null, position: null }));
    server.search.mockResolvedValue({ ok: true, value: { rows: seven, next: null, total: { count: 7, capped: false } } });
    server.answerWith((question) => ({ all: staff(question.employmentIds.length) }));
    const { user } = mountGenerate(server);
    await openStep(user, 'employees');
    await pickMethod(user, 'individual');
    for (const name of ['Picked 1', 'Picked 2']) await user.click(await screen.findByRole('checkbox', { name: new RegExp(name) }));
    await openStep(user, 'process');
    await settled();
    expect(choices().employees).toBe('2 employees Picked 1, Picked 2 Change');
    await openStep(user, 'employees');
    for (let i = 3; i <= 7; i += 1) await user.click(screen.getByRole('checkbox', { name: new RegExp(`Picked ${i}`) }));
    await openStep(user, 'process');
    await settled();
    expect(choices().employees).toBe('7 employees Picked 1, Picked 2, Picked 3, Picked 4, Picked 5 +2 more Change');
  });

  it('the choices are not repeated under the step bar', async () => {
    const { user } = mountGenerate(server);
    await choose(user, G.types.label, 'Annual Leave');
    await openStep(user, 'process');
    expect(screen.getByRole('navigation', { name: L.generateFlowAria }).textContent).not.toContain('Annual Leave');
  });
});

describe('470dbc9d · when the run can be started', () => {
  it('nobody selected: the button is off and the reason is beside it, for the tables and for the filters', async () => {
    server.answerWith({ all: [] });
    const { user } = mountGenerate(server);
    await openStep(user, 'process');
    await settled();
    expect([beside(), generateButton()!.disabled]).toEqual([G.selected.nobodyTables, true]);
    await openStep(user, 'employees');
    await pickMethod(user, 'criteria');
    await openStep(user, 'process');
    await settled();
    expect([beside(), generateButton()!.disabled]).toEqual([G.selected.nobodyFilters, true]);
    await user.click(generateButton()!);
    expect(server.action).not.toHaveBeenCalled();
  });

  it('a pasted Employee ID nobody has: off, with how many to correct; correcting it turns the button on', async () => {
    const { user } = mountGenerate(server);
    await openStep(user, 'employees');
    await pickMethod(user, 'individual');
    await user.click(pasteBox());
    await user.paste('EMP-0008, ghost-ref');
    const said = '1 pasted Employee ID is not recognised. Correct or remove it in step 2 to go on.';
    await openStep(user, 'process');
    await waitFor(() => expect(beside()).toBe(said));
    expect(choices().employees).toContain(said);
    expect(generateButton()!.disabled).toBe(true);
    await openStep(user, 'employees');
    await user.clear(pasteBox());
    await user.click(pasteBox());
    await user.paste('EMP-0008');
    await openStep(user, 'process');
    await waitFor(() => expect(generateButton()!.disabled).toBe(false), { timeout: 5000 });
    expect(beside()).toBeNull();
  });

  it('while a pasted list is being read, or cannot be read, the run cannot be started', async () => {
    const { user } = mountGenerate(server);
    await openStep(user, 'employees');
    await pickMethod(user, 'individual');
    await user.click(await screen.findByRole('checkbox', { name: /Nadia Rahim/ }));
    await openStep(user, 'process');
    expect(generateButton()!.disabled).toBe(false);
    server.readPasted.mockImplementation(async () => ({ ok: false, error: 'not read' }));
    await openStep(user, 'employees');
    await user.click(pasteBox());
    await user.paste('EMP-0008');
    await openStep(user, 'process');
    expect([beside(), generateButton()!.disabled]).toEqual([G.who.pasteUnread, true]);
  });

  it('the button does not wait for the number, nor for one that could not be read', async () => {
    server.select.mockImplementation(async () => ({ ok: false, error: 'not read' }));
    const { user } = mountGenerate(server);
    await openStep(user, 'process');
    expect(generateButton()!.disabled).toBe(false);
    await settled();
    expect(section('process').textContent).toContain(L.generateMatchedUnknown);
    expect(generateButton()!.disabled).toBe(false);
  });

  it('after a run the choices stay, and nothing is asked again', async () => {
    const { user, rerender } = mountGenerate(server);
    await choose(user, G.types.label, 'Annual Leave');
    await openStep(user, 'process');
    await settled();
    const before = server.select.mock.calls.length;
    rerender(generateElement({ ...server, select: stubServer().select } as StubServer));
    await new Promise((r) => setTimeout(r, 350));
    expect(server.select.mock.calls.length).toBe(before);
    expect(currentStep()).toBe('process');
    expect(hidden('leaveTypeIds')).toEqual(['lt-annual']);
  });
});

describe('470dbc9d · Generate Again for Failed Employees', () => {
  const again = {
    runId: '7f4a1c2e-0000-4000-8000-000000000001', year: 2025, untilMonth: null, leaveTypeIds: ['lt-sick'],
    employees: [people[1], people[2]],
  };

  it('opens step 2 with the choices of the run and its failed employees picked, and HR can take one out', async () => {
    const { user } = mountGenerate(server, { again });
    expect(currentStep()).toBe('employees');
    expect(screen.getByRole<HTMLInputElement>('radio', { name: METHOD.individual }).checked).toBe(true);
    expect(hidden('employmentIds')).toEqual([people[1].id, people[2].id]);
    expect(hidden('leaveTypeIds')).toEqual(['lt-sick']);
    expect(form().querySelector<HTMLSelectElement>('select[name="year"]')!.value).toBe('2025');
    await settled();
    expect(server.last()).toEqual({ year: 2025, leaveTypeIds: ['lt-sick'], targetMode: 'individual', criteria: {}, employmentIds: [people[1].id, people[2].id] });
    await user.click(screen.getByRole('button', { name: `Remove ${people[1].name}` }));
    expect(hidden('employmentIds')).toEqual([people[2].id]);
    await waitFor(() => expect(selectedCount()).toBe('1'));
  });

  it('the step a browser remembers does not take its place', async () => {
    window.localStorage.setItem('leaveGenerateFlow', JSON.stringify({ step: 'types' }));
    mountGenerate(server, { again });
    await settled();
    expect(currentStep()).toBe('employees');
  });

  it('a run of leave types that are not in use any more opens step 1: none chosen would be every one', async () => {
    mountGenerate(server, { again: { ...again, leaveTypeIds: ['lt-gone'] } });
    expect(currentStep()).toBe('types');
    expect(hidden('leaveTypeIds')).toEqual([]);
    expect(hidden('employmentIds')).toEqual([people[1].id, people[2].id]);
  });

  it('pressed on the page that is open already, it takes the place of what was chosen', async () => {
    const { user, rerender } = mountGenerate(server);
    await choose(user, G.types.label, 'Annual Leave');
    rerender(generateElement(server, { again }));
    expect(currentStep()).toBe('employees');
    expect(hidden('leaveTypeIds')).toEqual(['lt-sick']);
    expect(hidden('employmentIds')).toEqual([people[1].id, people[2].id]);
  });
});

describe('93249794 · the remembered step cannot strand a browser', () => {
  const remember = (step: string) => window.localStorage.setItem('leaveGenerateFlow', JSON.stringify({ step }));

  it('step 3, and the removed Generation Settings and Validation & Preview, open on step 1 rather than on a summary of nothing', async () => {
    for (const stored of ['validate', 'process', 'settings']) {
      remember(stored);
      const { unmount } = mountGenerate(server);
      await settled();
      expect(visible(), stored).toEqual(['types']);
      expect(states(), 'a fresh page has been through nothing').toEqual(['current', 'upcoming', 'upcoming']);
      unmount();
    }
  });

  it('an unknown or broken value opens step 1', async () => {
    for (const stored of ['{"step":"a-step-that-was-retired"}', '{"step":"toString"}', '{"step":7}', 'null', '{']) {
      window.localStorage.setItem('leaveGenerateFlow', stored);
      const { unmount } = mountGenerate(server);
      await settled();
      expect(visible(), stored).toEqual(['types']);
      unmount();
    }
  });

  it('step 2 is opened again', async () => {
    remember('employees');
    mountGenerate(server);
    await waitFor(() => expect(visible()).toEqual(['employees']));
    expect(stepButton('employees').getAttribute('aria-current')).toBe('step');
  });
});

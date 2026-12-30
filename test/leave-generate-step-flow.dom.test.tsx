/**
 * 93249794, 9e2b2778, ae9af453 — the Generate Entitlement flow, RENDERED: its four steps, how HR moves between them, what each
 * one says, and what a browser remembers of it.
 *
 * REWRITTEN FOR ae9af453, which rebuilt the page as a full-page flow. What changed on purpose: the step bar shows finished,
 * current and coming steps; each step has a heading and one instruction; Next and Back have one place, and the Generate button
 * takes the place of Next on the last step; a hidden step is hidden to everybody, so this file opens a step before using it;
 * the leave types are tags; step 3 is the four statuses and one line for each employee; the choices name the people the
 * rehearsal found. What did not: one form with every step mounted, the same field names, the read-only panel on joiners and leavers, no
 * control for an option the product does not have, and the remembered step.
 *
 * THE COMPUTED MESSAGE KEYS (`generateOutcome_…`) are forced through a real render here: test/i18n-coverage.test.ts matches
 * literal keys only, and a missing one paints its own path on the screen behind a green suite.
 *
 * fed8129b: the choices are in full in step 4 only, and the button is off only when nobody chosen can be processed.
 *
 * What the form POSTS is in test/9e2b2778-generate-payload.dom.test.tsx. jsdom applies no CSS, so nothing here is about
 * positions: test/ae9af453-generate-rendered.test.ts measures those.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { LeaveGenerationResult, LeaveYearGrantFigures } from '../core/leave-generation';
import {
  G, L, answerOf, backButton, beside, box, choose, currentStep, form, generateButton, generateElement, hidden, line, mixed, mountGenerate, nextButton,
  openStep, pasteBox, people, peopleList, person, personRows, pickMethod, section, settled, stepButton, stubServer, type StepKey, type StubServer, type User,
} from './helpers/generate-form';

const STEPS: StepKey[] = ['types', 'employees', 'validate', 'process'];
let server: StubServer;
beforeEach(() => {
  window.localStorage.clear();
  server = stubServer();
});

const states = () => STEPS.map((key) => stepButton(key).closest<HTMLElement>('[data-step]')!.dataset.state);
const heading = () => screen.getByRole('heading', { level: 2 });
const visible = () => STEPS.filter((key) => !section(key).hidden);
const facts = (block: HTMLElement) => [...block.querySelectorAll('dl > div')].map((d) => [d.querySelector('dt')?.textContent, d.querySelector('dd')?.textContent]);

describe('ae9af453 · the four steps', () => {
  it('shows four numbered steps and starts on the first; every step can be opened at any time', async () => {
    const { user } = mountGenerate(server);
    const bar = screen.getByRole('navigation', { name: L.generateFlowAria });
    expect(within(bar).getAllByRole('listitem').map((li) => li.querySelector('[title]')?.textContent)).toEqual([
      'Leave Selection', 'Employee Selection', 'Validation & Preview', 'Process',
    ]);
    expect(states()).toEqual(['current', 'upcoming', 'upcoming', 'upcoming']);
    expect(within(bar).getAllByRole('button').map((b) => b.getAttribute('aria-current'))).toEqual(['step', null, null, null]);
    for (const key of ['process', 'employees', 'validate', 'types'] as const) {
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
    expect(said).toEqual([G.types.title, G.who.title, L.generateStepValidate, G.confirm.title].map((title, i) => `Step ${i + 1} of 4: ${title}`));
  });

  it('a step has its tick once HR has been through it; step 3 loses it when step 1 or step 2 changes; Process never has one', async () => {
    const { user } = mountGenerate(server);
    await settled();
    await user.click(nextButton()!);
    expect(states()).toEqual(['finished', 'current', 'upcoming', 'upcoming']);
    await user.click(nextButton()!);
    await user.click(nextButton()!);
    expect(states()).toEqual(['finished', 'finished', 'finished', 'current']);

    await openStep(user, 'types');
    expect(states()).toEqual(['current', 'finished', 'finished', 'upcoming']);
    await user.selectOptions(screen.getByRole('combobox'), '2025');
    expect(states(), 'another year has not been checked').toEqual(['current', 'finished', 'upcoming', 'upcoming']);

    await settled();
    await openStep(user, 'validate');
    await openStep(user, 'employees');
    expect(states()).toEqual(['finished', 'current', 'finished', 'upcoming']);
    await choose(user, 'Department', 'Finance');
    expect(states(), 'another filter has not been checked').toEqual(['finished', 'current', 'upcoming', 'upcoming']);
  });

  it('a jump past a step gives that step no tick', async () => {
    const { user } = mountGenerate(server);
    await settled();
    await openStep(user, 'validate');
    expect(states()).toEqual(['finished', 'upcoming', 'current', 'upcoming']);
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

  it('no option the product does not have is offered as a control, on any step, in either selection method', async () => {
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
    scan(['year', 'targetMode', 'targetModeRadio', 'hiredFrom', 'minYearsOfService']);
    await openStep(user, 'employees');
    await pickMethod(user, 'individual');
    await screen.findByRole('checkbox', { name: /Irwin Tan/ });
    scan(['year', 'targetMode', 'targetModeRadio', 'employmentIdsRaw']);
  });
});

describe('9e2b2778 · Next and Back walk the four steps and keep every choice', () => {
  it('1, 2, 3, 4 and back home, with the year, the leave type, the method and the employee all kept', async () => {
    const { user } = mountGenerate(server);
    expect(currentStep()).toBe('types');
    await user.selectOptions(screen.getByRole('combobox'), '2025');
    await choose(user, G.types.label, 'Sick Leave');

    await user.click(nextButton()!);
    expect(currentStep()).toBe('employees');
    await pickMethod(user, 'individual');
    await user.click(await screen.findByRole('checkbox', { name: /Nadia Rahim/ }));
    await user.click(nextButton()!);
    expect(currentStep()).toBe('validate');
    await user.click(nextButton()!);
    expect(currentStep()).toBe('process');

    await user.click(backButton()!);
    expect(currentStep()).toBe('validate');
    await user.click(backButton()!);
    expect(currentStep()).toBe('employees');
    expect(screen.getByRole<HTMLInputElement>('radio', { name: L.adjustmentsByIndividual }).checked).toBe(true);
    expect(hidden('employmentIds')).toEqual([people[2].id]);
    await user.click(backButton()!);
    expect(currentStep()).toBe('types');
    expect(screen.getByRole<HTMLSelectElement>('combobox').value).toBe('2025');
    expect(hidden('leaveTypeIds')).toEqual(['lt-sick']);
  });
});

describe('9e2b2778 · the choices the run makes', () => {
  // fed8129b — UPDATED ON PURPOSE: named in two short lines beside the heading of step 3, and in full in step 4 only.
  const inShort = () => [...screen.getByTestId('generate-choices').querySelectorAll('p')].map((p) => p.textContent);
  const inFull = () => facts(screen.getByTestId('generate-confirm-what'));

  it('BY CRITERIA: year, leave types, method and each filter with its values', async () => {
    const { user } = mountGenerate(server);
    await user.selectOptions(screen.getByRole('combobox'), '2027');
    await choose(user, G.types.label, 'Annual Leave', 'Sick Leave');
    await openStep(user, 'employees');
    await choose(user, 'Department', 'Finance', 'Warehouse');
    fireEvent.change(box('hiredFrom'), { target: { value: '2020-03-01' } });
    await openStep(user, 'validate');
    await settled();
    expect(inShort()).toEqual(['Leave year 2027, Annual Leave, Sick Leave', 'Department: Finance, Warehouse; Hired on or after: 01-Mar-2020']);
    await openStep(user, 'process');
    expect(screen.queryByTestId('generate-choices'), 'the short lines belong to step 3').toBeNull();
    expect(inFull()).toEqual([
      ['Leave year', '2027'],
      ['Leave types', 'Annual Leave, Sick Leave'],
      ['Selection method', 'By criteria'],
      ['Filters', 'Department: Finance, WarehouseHired on or after: 01-Mar-2020'],
    ]);
  });

  it('nothing narrowed says so: every leave type, no filter, every employee', async () => {
    const { user } = mountGenerate(server);
    await openStep(user, 'validate');
    await settled();
    expect(inShort()).toEqual(['Leave year 2026, Every configured leave type', 'All employees, no filters']);
    await openStep(user, 'process');
    expect(inFull()).toEqual([
      ['Leave year', '2026'], ['Leave types', 'Every configured leave type'], ['Selection method', 'By criteria'], ['Filters', 'None chosen — every employee'],
    ]);
  });

  it('they are not repeated under the step bar', async () => {
    const { user } = mountGenerate(server);
    await choose(user, G.types.label, 'Annual Leave');
    await openStep(user, 'validate');
    await settled();
    expect(screen.getByRole('navigation', { name: L.generateFlowAria }).textContent).not.toContain('Annual Leave');
  });

  it('PICK INDIVIDUALLY: the people by name, and a pasted reference nobody matches named as such', async () => {
    server.answerWith((question) =>
      answerOf(people.filter((p) => question.employmentIds.includes(p.id)).map((p, i) => person(i, 'granted', { employmentId: p.id, name: p.name, employeeCode: p.employeeCode }))),
    );
    const { user } = mountGenerate(server);
    await openStep(user, 'employees');
    await pickMethod(user, 'individual');
    await user.click(await screen.findByRole('checkbox', { name: /Nadia Rahim/ }));
    await user.type(pasteBox(), 'EMP-0008, ghost-ref');
    await settled();
    await openStep(user, 'validate');
    expect(inShort()[1]).toBe('Pick individually');
    await openStep(user, 'process');
    expect(inFull()[2]).toEqual(['Selection method', 'Pick individually']);
    // The reference nobody matches is still part of the run (it resolves to nobody), so it is named rather than dropped.
    expect(inFull()[3]).toEqual([
      'Employees chosen',
      'Irwin Tan · EMP-0008, Nadia RahimNot recognised, so these will match nobody: ghost-ref',
    ]);
  });

  it('past ten people it names ten and counts the rest', async () => {
    // The one ticked is among them: a chosen person the rehearsal does not name is called not recognised, which is another line.
    const twelve = Array.from({ length: 12 }, (_, i) => person(i, 'granted', {
      ...(i === 0 ? { employmentId: people.find((p) => p.name === 'Nadia Rahim')!.id } : {}), name: `Fictional Employee ${String(i + 1).padStart(2, '0')}`, employeeCode: null,
    }));
    server.answerWith(answerOf(twelve));
    const { user } = mountGenerate(server);
    await openStep(user, 'employees');
    await pickMethod(user, 'individual');
    await user.click(await screen.findByRole('checkbox', { name: /Nadia Rahim/ }));
    await settled();
    await openStep(user, 'process');
    expect(inFull()[3]).toEqual(['Employees chosen', `${twelve.slice(0, 10).map((e) => e.name).join(', ')} +2 more`]);
  });
});

describe('93249794 · every COMPUTED message key resolves', () => {
  /** Every outcome the engine can report, one employee each. */
  const OUTCOMES = ['granted', 'unconfigured_method', 'already_open', 'frozen', 'earned_method', 'no_entitlement', 'pack_blocked'] as const;
  const EXPECTED = {
    granted: ['ready', 'No Annual Leave entitlement yet for 2026'],
    unconfigured_method: ['needs_review', 'No earning method is chosen for Annual Leave. Choose one on the leave type, then generate again.'],
    already_open: ['granted', 'Already up to date for 2026'],
    frozen: ['not_eligible', 'The Annual Leave balance is frozen for encashment'],
    earned_method: ['not_eligible', 'Annual Leave is earned over the year, and nothing is due yet'],
    no_entitlement: ['not_eligible', 'No Annual Leave entitlement table covers this employee'],
    pack_blocked: ['needs_review', 'has no active country rules'],
  } as const;
  const worked: LeaveYearGrantFigures = {
    entitlementTable: null, serviceYears: 1, tier: null, annualEntitlement: 0, eligibleServiceDays: 365, earnedToDate: null, carryForwardDays: 0, carryForwardPercent: null,
    actualCarryForward: null, maximumBalance: null, existingBalance: null, calculatedEntitlement: null, finalBalance: null, warnings: [],
  };
  const seven: LeaveGenerationResult = answerOf(
    OUTCOMES.map((outcome, i) => person(i, outcome === 'granted' ? 'granted' : outcome === 'already_open' ? 'already_granted' : 'not_granted', { person: EXPECTED[outcome][0] })),
    {
      lines: OUTCOMES.map((outcome, i) => line({ employmentId: `e-${i}`, employeeName: `Employee ${i}`, outcome, days: outcome === 'granted' ? 12 : 0, figures: worked })),
      decidedBy: [{ employmentId: 'e-0', ruleName: 'Executives, Peninsular', templateName: 'Executive', alsoMatched: 2 }],
    },
  );
  const open = (user: User, n: number) => user.click(within(peopleList()).getByRole('button', { name: `Show details: Employee ${n}` }));
  const details = (n: number) => peopleList().querySelector<HTMLElement>(`tr[data-details="e-${n}"]`)!;

  it('renders a real label, never a raw key path, for all seven engine outcomes', async () => {
    server.answerWith(seven);
    const { user } = mountGenerate(server);
    await openStep(user, 'validate');
    await settled();
    for (const [i, outcome] of OUTCOMES.entries()) {
      const row = personRows()[i];
      expect([row.dataset.status, outcome], outcome).toEqual([EXPECTED[outcome][0], outcome]);
      expect(row.textContent, outcome).toContain(EXPECTED[outcome][1]);
      // Beside the figures of the calculation: the engine's own verdict, in words.
      await open(user, i);
      if (outcome === 'granted' || outcome === 'already_open') continue;
      expect(L[`generateOutcome_${outcome}`]?.length, `generateOutcome_${outcome} must exist`).toBeGreaterThan(0);
      expect(details(i).textContent, `the details must show the ${outcome} label`).toContain(L[`generateOutcome_${outcome}`]);
    }
    expect(peopleList().textContent).not.toMatch(/generateOutcome_|generateReason_|admin\.leave/);
  });

  it('6e9a126e: which rule decided the employee, with its three values filled in', async () => {
    server.answerWith(seven);
    const { user } = mountGenerate(server);
    await openStep(user, 'validate');
    await settled();
    await open(user, 0);
    expect(screen.getByTestId('generate-decided-by').textContent).toContain('Executives, Peninsular → Executive (2 other rule(s) also matched)');
    await open(user, 1);
    expect(within(details(1)).queryByTestId('generate-decided-by'), 'no rule decided for this one').toBeNull();
  });

  /**
   * r299 (3de1453a): the engine skips an earned method on a year-open for EVERY type, so the stored outcome is
   * `earned_method` either way. Where the stored method is not in use (54667f1a) nothing adds the days, and the label says
   * so. BOTH ARMS, one table.
   */
  it('a STRANDED earned method reads as stranded; Annual Leave on the same method keeps its label', async () => {
    server.answerWith(answerOf([person(0, 'not_granted'), person(1, 'not_granted', { person: 'needs_review' })], {
      lines: [
        line({ employmentId: 'e-0', outcome: 'earned_method', days: 0 }),
        line({ employmentId: 'e-1', outcome: 'earned_method', days: 0, leaveTypeId: 'lt-sick', leaveTypeName: 'Sick Leave', earnedMethodNotAnnualLeave: true }),
      ],
    }));
    const { user } = mountGenerate(server);
    await openStep(user, 'validate');
    await settled();
    expect(personRows()[0].textContent).toContain('Annual Leave is earned over the year, and nothing is due yet');
    expect(personRows()[1].textContent).toContain('No earning method is chosen for Sick Leave.');
    expect(personRows()[1].textContent).not.toContain('earned over the year');
  });
});

describe('ae9af453 · step 4 says what will be generated and for whom', () => {
  it('the choices by name and the same figures as step 3; the employees to review are one click away', async () => {
    const { user } = mountGenerate(server);
    await choose(user, G.types.label, 'Annual Leave');
    await openStep(user, 'process');
    await settled();
    expect(facts(screen.getByTestId('generate-confirm-what'))).toEqual([
      ['Leave year', '2026'], ['Leave types', 'Annual Leave'], ['Selection method', 'By criteria'], ['Filters', 'None chosen — every employee'],
    ]);
    const who = screen.getByTestId('generate-confirm-who');
    expect(screen.getByTestId('generate-will-receive').textContent).toBe('4 employees will receive entitlement');
    expect(facts(who)).toEqual([
      ['Already Granted', '3'],
      ['Not Eligible', '2'],
      ['Needs Review', `1 ${G.confirm.showThem}`],
      ['Total Employees', '10'],
    ]);

    await user.click(within(who).getByRole('button', { name: G.confirm.showThem }));
    expect(currentStep()).toBe('validate');
    await waitFor(() => expect(personRows().map((r) => r.dataset.status)).toEqual(['needs_review']));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: L.generateResultsTitle })));
  });

  it('fed8129b: when everybody has it already the run can still be made, and nothing is called an error', async () => {
    server.answerWith(answerOf([person(1, 'already_granted'), person(2, 'already_granted')]));
    const { user } = mountGenerate(server);
    await openStep(user, 'validate');
    await settled();
    expect(beside()).toBe('No employee will receive new entitlement');
    await openStep(user, 'process');
    expect(within(section('process')).getByText(G.people.nothingNew)).toBeTruthy();
    expect(beside()).toBeNull();
    expect(generateButton()!.disabled).toBe(false);
    await user.click(generateButton()!);
    await waitFor(() => expect(server.action).toHaveBeenCalledTimes(1));
  });

  it('with nobody who can be processed the button is off, and the reason is beside it', async () => {
    server.answerWith(answerOf([person(1, 'not_included')]));
    const { user } = mountGenerate(server);
    await openStep(user, 'process');
    await settled();
    expect(beside()).toBe(G.people.nobody);
    expect(generateButton()!.disabled).toBe(true);
    server.answerWith(answerOf([]));
    await openStep(user, 'types');
    await user.selectOptions(screen.getByRole('combobox'), '2025');
    await openStep(user, 'process');
    await settled();
    expect(beside()).toBe(L.generateNothingToProcess);
    expect(generateButton()!.disabled).toBe(true);
  });

  it('fed8129b: after a run the choices stay and are checked again', async () => {
    const { user, rerender } = mountGenerate(server);
    await choose(user, G.types.label, 'Annual Leave');
    await openStep(user, 'process');
    await settled();
    const before = server.preview.mock.calls.length;
    server.answerWith(answerOf(mixed.employees.map((e) => (e.person === 'ready' ? person(Number(e.employmentId.slice(2)), 'already_granted') : e))));
    rerender(generateElement(server, { lastRun: 'run-1' }));
    await waitFor(() => expect(server.preview.mock.calls.length).toBe(before + 1));
    await settled();
    expect(server.last()).toMatchObject({ leaveTypeIds: ['lt-annual'], targetMode: 'criteria' });
    expect(hidden('leaveTypeIds')).toEqual(['lt-annual']);
    expect(screen.getByTestId('generate-will-receive').textContent).toBe('No employee will receive new entitlement');
  });

  it('the button waits for the answer to what the form holds now', async () => {
    const { user } = mountGenerate(server);
    await openStep(user, 'process');
    await settled();
    expect(generateButton()!.disabled).toBe(false);
    let release: (result: LeaveGenerationResult) => void = () => {};
    server.answerWith(() => new Promise<LeaveGenerationResult>((resolve) => { release = resolve; }));
    await openStep(user, 'types');
    await user.selectOptions(screen.getByRole('combobox'), '2025');
    await openStep(user, 'process');
    expect(generateButton()!.disabled, 'the answer on hand is about another year').toBe(true);
    await waitFor(() => expect(server.last().year).toBe(2025));
    expect(generateButton()!.disabled).toBe(true);
    release({ ...mixed, year: 2025 });
    await waitFor(() => expect(generateButton()!.disabled).toBe(false));
  });
});

describe('93249794 · the remembered step cannot strand a browser', () => {
  const remember = (step: string) => window.localStorage.setItem('leaveGenerateFlow', JSON.stringify({ step }));

  it('steps 3 and 4, and the removed Generation Settings, open on step 1 rather than on a summary of nothing', async () => {
    for (const stored of ['validate', 'process', 'settings']) {
      remember(stored);
      const { unmount } = mountGenerate(server);
      await settled();
      expect(visible(), stored).toEqual(['types']);
      expect(states(), 'a fresh page has been through nothing').toEqual(['current', 'upcoming', 'upcoming', 'upcoming']);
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

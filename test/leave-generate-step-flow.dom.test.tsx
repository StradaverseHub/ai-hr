/**
 * 93249794 — the Generate Entitlement flow, RENDERED. Four steps since 9e2b2778, which removed the
 * Generation Settings step (it held no control) and put its content on step ① as a read-only panel.
 *
 * A 200 IS NOT A RENDER CHECK, and for THIS screen a server render is not one either. The three things
 * most likely to go wrong here are invisible to tsc, to the suite, to `next build` and to curl:
 *
 * 1. THE COMPUTED MESSAGE KEYS. The validation table renders `t(`generateOutcome_${outcome}`)`, which
 *    `test/i18n-coverage.test.ts` check C cannot see (it matches LITERAL keys only). A missing one paints
 *    the raw key path on screen behind a green suite — and a curl of this page never reaches it, because
 *    the table only exists once the preview SERVER ACTION has answered. This file drives that path with a
 *    stubbed preview and reads the actual rendered text. r127 shipped a sibling screen with two entire
 *    label sets missing exactly this way.
 *
 * 2. EVERY STEP STAYS MOUNTED. The flow is ONE form with ONE submit, so a step that unmounts is a step
 *    whose values do not post — here that means a leave year or a criteria set silently lost between
 *    picking it and pressing Generate.
 *
 * 3. THE PERSISTED STEP KEY. `leaveGenerateFlow` lives in localStorage, which is PER-BROWSER state that no
 *    grep and no server render can see. Steps ③ and ④ are DERIVED from a preview a fresh page load has not
 *    asked for yet, so a browser restored straight onto either would show a summary of nothing — the
 *    blank-screen failure `STEP_REMAP` exists to prevent. 9e2b2778 added the first RETIRED key to it:
 *    'settings', the removed Generation Settings step, lands on step ①.
 *
 * 9e2b2778 adds the walk itself (four numbered indicators, Next and Back with every choice kept), step ③'s
 * summary of every choice, and the promise that no option the product does not have is offered as a control.
 * What the form POSTS is pinned separately, against a hand-written list, in
 * test/9e2b2778-generate-payload.dom.test.tsx.
 *
 * Scope note (inherited from client-pager.dom.test.tsx): jsdom applies no CSS and computes no layout, so
 * "hidden" is asserted as the class the component sets, not as computed visibility.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { GenerateForm } from '../components/leave/generate-form';
import type { CriteriaSection } from '../core/org-criteria-form';
import type { LeaveGenerationResult } from '../core/leave-generation';

const leaveTypes = [
  { value: 'lt-annual', label: 'Annual Leave' },
  { value: 'lt-sick', label: 'Sick Leave' },
];

/**
 * r287 (ff1c935f) — step ③'s employee picker needs a list. Two rows is enough for THIS file, whose
 * subject is the five-step walk; the picker's own three terminal states are pinned next door in
 * test/r287-generate-employee-picker.dom.test.tsx.
 */
const employees = [
  { id: 'emp-1', name: 'Irwin Tan', employeeCode: 'EMP-0008' },
  { id: 'emp-2', name: 'Nadia Rahim', employeeCode: 'EMP-0011' },
];

const criteriaSections: CriteriaSection[] = [
  {
    key: 'company',
    title: 'Company Information',
    fields: [
      { name: 'companyIds', label: 'Company', kind: 'multi', options: [{ value: 'c1', label: 'Acme Sdn Bhd' }] },
      { name: 'departmentIds', label: 'Department', kind: 'multi', options: [{ value: 'd1', label: 'Finance' }] },
    ],
  },
  {
    key: 'service',
    title: 'Service Information',
    fields: [
      { name: 'hiredFrom', label: 'Hired on or after', kind: 'date' },
      { name: 'minYearsOfService', label: 'Years of service — at least', kind: 'number' },
    ],
    note: 'Job Title, Employee Group and Employee Class are not held…',
  },
];

/** Every outcome the engine can report, so each computed label is forced through a real render. */
const OUTCOMES = [
  'granted',
  'unconfigured_method',
  'already_open',
  'frozen',
  'earned_method',
  'no_entitlement',
  'pack_blocked',
] as const;

const line = (i: number, outcome: (typeof OUTCOMES)[number]): LeaveGenerationResult['lines'][number] => ({
  employmentId: `e${i}`,
  employeeName: `Employee ${i}`,
  leaveTypeId: 'lt-annual',
  leaveTypeName: 'Annual Leave',
  outcome,
  days: outcome === 'granted' ? 12 : 0,
  carry: 0,
  forfeit: 0,
  belowStatutoryFloor: false,
  earnedMethodNotAnnualLeave: false,
  // r301 (e5018593) — the accrual reached none of these lines; the reached arm is pinned below.
  earnedAccrual: null,
});

/**
 * 9e2b2778 (revision 2) — the per-employee result the SERVICE would build for these seven lines (one employee
 * each): e0 granted, e2 already granted, the other five not granted. The counts are the service's for the same
 * lines, so the tiles add up: 7 selected = 2 passed + 5 not granted + 0 not included.
 */
const employeesFor = (lines: LeaveGenerationResult['lines']): LeaveGenerationResult['employees'] =>
  lines.map((l) => ({
    employmentId: l.employmentId,
    name: l.employeeName,
    employeeCode: null,
    status: l.outcome === 'granted' ? 'granted' : l.outcome === 'already_open' ? 'already_granted' : 'not_granted',
    days: l.days,
    notIncluded: null,
  }));

const result: LeaveGenerationResult = {
  year: 2026,
  employeesSelected: 7,
  employeesReached: 7,
  employeesPassed: 2,
  employeesFailed: 5,
  granted: 4,
  skipped: 1,
  forfeits: 0,
  lines: OUTCOMES.map((o, i) => line(i, o)),
  decidedBy: [{ employmentId: 'e0', ruleName: 'Executives, Peninsular', templateName: 'Executive', alsoMatched: 2 }],
  accrual: null,
  employees: employeesFor(OUTCOMES.map((o, i) => line(i, o))),
  employeesNotIncluded: 0,
};

const preview = vi.fn(async () => result);
const L = messages.admin.leave;

function mount() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <GenerateForm
        action={() => {}}
        previewAction={preview}
        years={[2025, 2026, 2027]}
        defaultYear={2026}
        leaveTypes={leaveTypes}
        criteriaSections={criteriaSections}
        employees={employees}
      />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  preview.mockClear();
});

describe('9e2b2778 · the four-step flow renders', () => {
  it('shows exactly four numbered steps in the reporter’s order and starts on step ①', () => {
    mount();
    const bar = screen.getByRole('list', { name: L.generateFlowAria });
    const items = within(bar).getAllByRole('listitem');
    // The number badge and the label, as drawn: 1 to 4 with no gap where Generation Settings stood.
    expect(items.map((li) => li.textContent)).toEqual([
      '1Leave Selection',
      '2Employee Selection',
      '3Validation & Preview',
      '4Process',
    ]);
    expect(within(bar).getAllByRole('button').map((b) => b.getAttribute('aria-current'))).toEqual(['step', null, null, null]);
    expect(screen.queryByRole('button', { name: 'Generation Settings' })).toBeNull();
    // Step ① is the year + leave types. The step BAR button and the leave-type PICKER must not share an
    // accessible name — they did, and this assertion is why that was found rather than shipped.
    expect(screen.getByRole('combobox')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Leave Selection' })).toHaveLength(1);
  });

  it('EVERY step stays mounted — a hidden step still posts its values', () => {
    const { container } = mount();
    const sections = container.querySelectorAll('form > section');
    expect(sections).toHaveLength(4);
    // Exactly one visible; the other three carry the hidden class rather than being unmounted.
    expect([...sections].filter((s) => !s.className.includes('hidden'))).toHaveLength(1);
    // The year select — on step ① — is in the DOM whatever step is showing, or it could not post.
    expect(container.querySelector('select[name="year"]')).toBeTruthy();
    expect(container.querySelector('input[name="targetMode"]')).toBeTruthy();
  });

  it('step ① groups what to generate, beside a READ-ONLY panel on joiners and leavers', () => {
    const { container } = mount();
    const first = container.querySelector('form > section')!;
    const what = screen.getByRole('group', { name: 'What to generate' });
    expect(first.contains(what)).toBe(true);
    expect(within(what).getByRole('combobox')).toBeTruthy(); // the year
    expect(within(what).getByRole('button', { name: L.adjustmentsStepTypes })).toBeTruthy(); // the leave types

    const panel = screen.getByRole('group', { name: 'How this run treats joiners and leavers' });
    expect(first.contains(panel)).toBe(true);
    const lines = [...panel.querySelectorAll('dl > div')].map((d) => [
      d.querySelector('dt')?.textContent,
      d.querySelector('dd')?.textContent,
    ]);
    // Written out, not read from the catalogue: this is the wording the reporter approved, with the leaver
    // line in its conditional form (the engine caps a leaver only where the leave type's rules prorate).
    expect(lines).toEqual([
      [
        'New employees',
        'Automatic: anyone who joins during the year earns from their join date, on the leave type’s own earning method. This run does not decide it.',
      ],
      [
        'Employees who leave',
        'Handled by the existing leave rules, where the leave type’s rules prorate on leaving. This run does not decide it.',
      ],
      ['Not available yet', 'Generate leave until a chosen month, and Recalculate previous year.'],
    ]);
    // READ-ONLY: not one control of any kind inside it.
    expect(panel.querySelectorAll('input, select, textarea, button, [role="switch"], [role="checkbox"]')).toHaveLength(0);
  });

  it('no option the product does not have is offered as a control, on any step, in either selection mode', async () => {
    const user = userEvent.setup();
    const { container } = mount();
    // Words that would name one of the three options this item deliberately does NOT build, or a joiner /
    // leaver switch. Every step stays mounted, so one scan per selection mode covers all four steps.
    const UNBUILT = /until|month|recalculat|previous year|prorat|resign|leaver|who leave|joiner/i;
    const CONTROL_ROLES = ['button', 'checkbox', 'switch', 'combobox', 'textbox', 'radio', 'spinbutton', 'listbox', 'slider'] as const;
    const scan = (posted: string[], employeeTickBoxes: number) => {
      for (const role of CONTROL_ROLES) {
        expect(screen.queryAllByRole(role, { name: UNBUILT }).map((el) => el.textContent), role).toEqual([]);
      }
      // 9e2b2778 revision 2: the only tick boxes are Pick individually's employee rows — one per employee,
      // each named for an employee and posting nothing itself (the hidden `employmentIds` inputs do).
      const boxes = [...container.querySelectorAll('[role="switch"], [role="checkbox"], input[type="checkbox"]')];
      expect(boxes).toHaveLength(employeeTickBoxes);
      for (const box of boxes) expect(box.getAttribute('name')).toBeNull();
      // Every control the form holds, by the name it posts under: a new option would be a new name. Unnamed
      // controls (the two search boxes and the tick boxes) post nothing.
      const names = [...container.querySelectorAll('form input, form select, form textarea')]
        .map((el) => el.getAttribute('name'))
        .filter((n): n is string => n !== null);
      expect([...new Set(names)].sort()).toEqual([...posted].sort());
    };

    // ae9af453: the Generate button is in the page only on the last step, so the scans below wait for the answer instead.
    await screen.findByRole('list', { name: L.generateResultsTitle });
    scan(['year', 'targetMode', 'targetModeRadio', 'hiredFrom', 'minYearsOfService'], 0);
    await user.click(screen.getByRole('radio', { name: L.adjustmentsByIndividual }));
    scan(['year', 'targetMode', 'targetModeRadio', 'employmentIdsRaw'], employees.length);
  });
});

describe('9e2b2778 · Next and Back walk the four steps and keep every choice', () => {
  it('① → ② → ③ → ④ and back home, with the year, the leave type, the mode and the employee all kept', async () => {
    const user = userEvent.setup();
    const { container } = mount();
    const current = () =>
      screen.getByRole('list', { name: L.generateFlowAria }).querySelector('[aria-current="step"]')?.textContent;
    const next = () => screen.queryByRole('button', { name: L.adjustmentsNext });
    const back = () => screen.queryByRole('button', { name: L.adjustmentsBack });
    const hidden = (name: string) =>
      [...container.querySelectorAll(`input[type="hidden"][name="${name}"]`)].map((el) => (el as HTMLInputElement).value);

    expect(current()).toBe('1Leave Selection');
    expect(back()).toBeNull();
    await user.selectOptions(screen.getByRole('combobox'), '2025');
    const typePicker = screen.getByRole('button', { name: L.adjustmentsStepTypes });
    await user.click(typePicker);
    await user.click(screen.getByRole('checkbox', { name: 'Sick Leave' }));
    await user.click(typePicker);

    await user.click(next()!);
    expect(current()).toBe('2Employee Selection');
    await user.click(screen.getByRole('radio', { name: L.adjustmentsByIndividual }));
    await user.click(screen.getByRole('checkbox', { name: 'Nadia Rahim · EMP-0011' }));

    await user.click(next()!);
    expect(current()).toBe('3Validation & Preview');
    await user.click(next()!);
    expect(current()).toBe('4Process');
    expect(next(), 'Process is the last step').toBeNull();

    await user.click(back()!);
    expect(current()).toBe('3Validation & Preview');
    await user.click(back()!);
    expect(current()).toBe('2Employee Selection');
    expect((screen.getByRole('radio', { name: L.adjustmentsByIndividual }) as HTMLInputElement).checked).toBe(true);
    expect(hidden('employmentIds')).toEqual(['emp-2']);
    await user.click(back()!);
    expect(current()).toBe('1Leave Selection');
    expect(back()).toBeNull();
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('2025');
    expect(hidden('leaveTypeIds')).toEqual(['lt-sick']);
  });
});

describe('9e2b2778 · step ③ lists every choice the run makes, above the rehearsal', () => {
  const rows = (group: HTMLElement) =>
    [...group.querySelectorAll('dl > div')].map((d) => [d.querySelector('dt')?.textContent, d.querySelector('dd')?.textContent]);

  it('BY CRITERIA: year, leave types, joiners, leavers, method, each criterion and the reach', async () => {
    const user = userEvent.setup();
    const { container } = mount();
    await user.selectOptions(screen.getByRole('combobox'), '2027');
    const typePicker = screen.getByRole('button', { name: L.adjustmentsStepTypes });
    await user.click(typePicker);
    await user.click(screen.getByRole('checkbox', { name: 'Annual Leave' }));
    await user.click(screen.getByRole('checkbox', { name: 'Sick Leave' }));
    await user.click(typePicker);
    const departmentPicker = screen.getByRole('button', { name: 'Department' });
    await user.click(departmentPicker);
    await user.click(screen.getByRole('checkbox', { name: 'Finance' }));
    await user.click(departmentPicker);
    fireEvent.change(container.querySelector('input[name="hiredFrom"]')!, { target: { value: '2020-03-01' } });
    await user.click(screen.getByRole('button', { name: 'Validation & Preview' }));

    const group = screen.getByRole('group', { name: 'Your choices' });
    expect(container.querySelector('form > section:nth-of-type(3)')!.contains(group)).toBe(true);
    await waitFor(() =>
      expect(rows(group)).toEqual([
        ['Year', '2027'],
        ['Leave Selection', 'Annual Leave, Sick Leave'],
        ['New employees', 'Automatic, from their join date'],
        ['Employees who leave', 'By the leave type’s own rules'],
        ['Selection method', 'By criteria'],
        ['Criteria', 'Department: FinanceHired on or after: 01-Mar-2020'],
        ['Employees this run will reach', '7'],
      ]),
    );
    // One line per criterion, labelled, with names rather than ids and the date as the house format.
    expect([...group.querySelectorAll('dd li')].map((li) => li.textContent)).toEqual([
      'Department: Finance',
      'Hired on or after: 01-Mar-2020',
    ]);
    // The rehearsal's own results still follow the summary.
    expect(screen.getByRole('list', { name: L.generateResultsTitle })).toBeTruthy();
  });

  it('nothing narrowed says so: every leave type, no criteria, every employee', async () => {
    const user = userEvent.setup();
    mount();
    await waitFor(() => expect(preview).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Validation & Preview' }));
    const group = screen.getByRole('group', { name: 'Your choices' });
    expect(rows(group).slice(0, 2)).toEqual([
      ['Year', '2026'],
      ['Leave Selection', 'Every configured leave type'],
    ]);
    expect(rows(group)[5]).toEqual(['Criteria', 'None chosen — every employee']);
  });

  it('PICK INDIVIDUALLY: the people by name, and a pasted reference nobody matches named as such', async () => {
    const user = userEvent.setup();
    const { container } = mount();
    await user.click(screen.getByRole('radio', { name: L.adjustmentsByIndividual }));
    await user.click(screen.getByRole('checkbox', { name: 'Nadia Rahim · EMP-0011' }));
    await user.type(container.querySelector('textarea[name="employmentIdsRaw"]')!, 'EMP-0008, ghost-ref');
    await user.click(screen.getByRole('button', { name: 'Validation & Preview' }));

    const group = screen.getByRole('group', { name: 'Your choices' });
    expect(rows(group)[4]).toEqual(['Selection method', 'Pick individually']);
    // Picked first, then pasted, in the order the merge hands them to the rehearsal; the reference nobody
    // matches is still part of the run (it resolves to nobody), so it is named rather than dropped.
    await waitFor(() => {
      const chosen = [...group.querySelectorAll('dl > div')][5];
      expect(chosen.querySelector('dt')?.textContent).toBe('Employees chosen');
      expect([...chosen.querySelectorAll('dd > span')].map((el) => el.textContent)).toEqual([
        'Nadia Rahim · EMP-0011, Irwin Tan · EMP-0008',
        'Not recognised, so these will match nobody: ghost-ref',
      ]);
    });
  });

  it('past ten people it names ten and counts the rest', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 12 }, (_, i) => ({
      id: `emp-${i + 1}`,
      name: `Fictional Employee ${String(i + 1).padStart(2, '0')}`,
      employeeCode: null,
    }));
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <GenerateForm
          action={() => {}}
          previewAction={preview}
          years={[2026]}
          defaultYear={2026}
          leaveTypes={leaveTypes}
          criteriaSections={criteriaSections}
          employees={many}
        />
      </NextIntlClientProvider>,
    );
    await user.click(screen.getByRole('radio', { name: L.adjustmentsByIndividual }));
    await user.click(screen.getByRole('button', { name: L.generateSelectAllShown }));
    await user.click(screen.getByRole('button', { name: 'Validation & Preview' }));

    const group = screen.getByRole('group', { name: 'Your choices' });
    const ten = many.slice(0, 10).map((e) => e.name).join(', ');
    await waitFor(() => expect(rows(group)[5]).toEqual(['Employees chosen', `${ten} +2 more`]));
  });
});

describe('93249794 · the validation table resolves every COMPUTED message key', () => {
  it('renders a real label — never a raw key path — for all seven engine outcomes', async () => {
    const user = userEvent.setup();
    mount();
    await waitFor(() => expect(preview).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Validation & Preview' }));

    // 9e2b2778 (revision 2) — the per-(employee, type) issues table became RESULTS BY EMPLOYEE: one row per
    // employee, each non-passing line explained under them. Found by its own accessible name.
    const list = await screen.findByRole('list', { name: messages.admin.leave.generateResultsTitle });
    const rows = [...list.querySelectorAll(':scope > li')];
    expect(rows).toHaveLength(OUTCOMES.length);
    // Not granted first, then the rest: the five not granted, then Employee 0 (granted) and 2 (already).
    expect(rows.map((r) => r.getAttribute('data-status'))).toEqual([
      'not_granted', 'not_granted', 'not_granted', 'not_granted', 'not_granted', 'granted', 'already_granted',
    ]);

    const text = list.textContent ?? '';
    // THE ACTUAL DEFECT THIS CATCHES: next-intl renders a missing key as the key PATH.
    expect(text).not.toContain('generateOutcome_');
    expect(text).not.toContain('generateReason_');
    expect(text).not.toContain('admin.leave');
    for (const outcome of OUTCOMES) {
      if (outcome === 'granted' || outcome === 'already_open') continue;
      const label = (messages.admin.leave as unknown as Record<string, string>)[`generateOutcome_${outcome}`];
      expect(typeof label, `generateOutcome_${outcome} must exist`).toBe('string');
      expect(text, `the list must show the ${outcome} label`).toContain(label);
    }
    // The two that passed carry no reason line.
    for (const r of rows.slice(5)) expect(r.querySelectorAll('ul > li')).toHaveLength(0);
  });

  it('the summary tiles and the ICU count lines format rather than throw', async () => {
    const user = userEvent.setup();
    const { container } = mount();
    await waitFor(() => expect(preview).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Validation & Preview' }));

    // ⚠️ SCOPED TO STEP ③'s OWN TILES. Every step stays mounted (that is the whole design), so a global
    // getByText for a bare figure is ambiguous by construction — step ④ shows a count too, and since
    // 9e2b2778 step ③ also holds the summary <dl> above the tiles. Asserting globally is how a test starts
    // passing for the wrong element.
    const tiles = container.querySelector('form > section:nth-of-type(3) [data-testid="generate-validation-tiles"]')!;
    expect(tiles).toBeTruthy();
    // 9e2b2778 (revision 2) — four tiles that add up: Selected = Passed + Not granted + Not included. Read
    // tile by tile, so each label is paired with its own figure (the service's, not a recount).
    const pairs = [...tiles.querySelectorAll(':scope > div')].map((d) => [d.querySelector('dt')?.textContent, d.querySelector('dd')?.textContent]);
    expect(pairs).toEqual([
      ['Employees selected', '7'],
      ['Passed', '2'],
      ['Not granted', '5'],
      ['Not included', '0'],
    ]);

    // 6e9a126e's "which rule won" line — an ICU message with three placeholders. A t() with no arguments
    // would throw FORMATTING_ERROR at render; the r140 hole. Asserted on the SUBSTITUTED text.
    expect(container.textContent).toContain('Executives, Peninsular');
    expect(container.textContent).toContain('Executive');
    expect(container.textContent).not.toContain('{rule}');
    expect(container.textContent).not.toContain('{template}');
  });

  it('step ② shows the matched count through its plural rule', async () => {
    const user = userEvent.setup();
    mount();
    await waitFor(() => expect(preview).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Employee Selection' }));
    expect(screen.getByText('7 employees selected')).toBeTruthy();
  });
});

describe('r299 (3de1453a) · an earned_method line says whether anything will ever add the days', () => {
  /**
   * The engine skips an earned method on a year-open for EVERY type, so the stored outcome is `earned_method`
   * either way. But Earned Accrual covers Annual Leave only: on Annual Leave the days come from Run Earned
   * Accrual, and on any other type nothing adds them. The server marks the second (`earnedMethodNotAnnualLeave`,
   * decided beside `isEarnedAccrualType` in openLeaveYear) and the label follows it. BOTH ARMS, one table.
   */
  it('a STRANDED earned method reads as stranded; Annual Leave on the same method keeps its label exactly', async () => {
    const L = messages.admin.leave;
    const mixedLines = [
      line(0, 'earned_method'), // Annual Leave, unflagged
      { ...line(1, 'earned_method'), leaveTypeId: 'lt-sick', leaveTypeName: 'Sick Leave', earnedMethodNotAnnualLeave: true },
    ];
    const mixed: LeaveGenerationResult = { ...result, lines: mixedLines, employees: employeesFor(mixedLines) };
    preview.mockImplementation(async () => mixed);
    try {
      const user = userEvent.setup();
      mount();
      await waitFor(() => expect(preview).toHaveBeenCalled());
      await user.click(screen.getByRole('button', { name: 'Validation & Preview' }));
      // 9e2b2778 (revision 2) — results by employee: the reason is the text after "<leave type>: " on the
      // employee's reason line.
      const table = await screen.findByRole('list', { name: L.generateResultsTitle });
      const reason = (employee: string) => {
        const row = [...table.querySelectorAll(':scope > li')].find((r) => r.textContent?.includes(employee));
        const li = row?.querySelector('ul > li');
        const typeName = li?.querySelector('span')?.textContent ?? '';
        return li?.textContent?.slice(typeName.length + 2).replace(/ Fix this$/, '');
      };
      // ANNUAL LEAVE — byte-identical to the label it has always had.
      expect(reason('Employee 0')).toBe(L.generateOutcome_earned_method);
      // THE STRANDED TYPE — never "accrues through the year".
      expect(reason('Employee 1')).toBe(L.generateOutcomeEarnedMethodNotAnnualLeave);
      expect(reason('Employee 1')).not.toBe(L.generateOutcome_earned_method);
      expect(table.textContent).not.toContain('generateOutcome');
    } finally {
      preview.mockImplementation(async () => result);
    }
  });
});

describe('93249794 · the persisted step key cannot strand a browser', () => {
  it('a stored derived step lands on step ① rather than on a summary of nothing', async () => {
    for (const stored of ['validate', 'process']) {
      window.localStorage.setItem('leaveGenerateFlow', JSON.stringify({ step: stored }));
      const { container, unmount } = mount();
      await waitFor(() => {
        const first = container.querySelector('form > section');
        expect(first?.className.includes('hidden')).toBe(false);
      });
      unmount();
    }
  });

  it('9e2b2778 — a browser that had Generation Settings open lands on step ①, where its content went', async () => {
    window.localStorage.setItem('leaveGenerateFlow', JSON.stringify({ step: 'settings' }));
    const { container } = mount();
    await waitFor(() => {
      const sections = [...container.querySelectorAll('form > section')];
      expect(sections.filter((s) => !s.className.includes('hidden'))).toEqual([sections[0]]);
    });
    expect(screen.getByRole('button', { name: 'Leave Selection' }).getAttribute('aria-current')).toBe('step');
    // …and step ① is where the retired step's three statements now are.
    const panel = screen.getByRole('group', { name: 'How this run treats joiners and leavers' });
    expect(container.querySelector('form > section')!.contains(panel)).toBe(true);
  });

  it('an unknown stored key falls back to step ① rather than rendering nothing', async () => {
    window.localStorage.setItem('leaveGenerateFlow', JSON.stringify({ step: 'a-step-that-was-retired' }));
    const { container } = mount();
    const sections = container.querySelectorAll('form > section');
    expect([...sections].filter((s) => !s.className.includes('hidden'))).toHaveLength(1);
    expect(sections[0].className.includes('hidden')).toBe(false);
  });

  it('a KNOWN stored key is restored', async () => {
    window.localStorage.setItem('leaveGenerateFlow', JSON.stringify({ step: 'employees' }));
    const { container } = mount();
    await waitFor(() => {
      const sections = container.querySelectorAll('form > section');
      // Employee Selection is step ② since 9e2b2778 (it was the third section of five).
      expect(sections[1].className.includes('hidden')).toBe(false);
    });
    expect(screen.getByRole('button', { name: 'Employee Selection' }).getAttribute('aria-current')).toBe('step');
  });
});

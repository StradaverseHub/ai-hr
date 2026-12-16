vi.mock('../app/admin/personnel/import/cost-allocation-actions',()=>({allocationWorkbookReferencesAction:async()=>({ok:true,references:{companies:[],costCenters:[]}})}));
/**
 * The Import Employees screen, PROVED BY RENDERING (item 2983802f).
 *
 * WHY THIS EXISTS ALONGSIDE the engine tests. Those prove what the SERVER decided. They cannot prove
 * what a person SEES — and everything this item added to the screen is rendered from CLIENT state after
 * a server action returns: the six numbered steps, the family sheet's own result list, the whole-file
 * refusal, and the "imported but their superior could not be linked" line. A `t('…')` that is missing, or
 * that carries a `{placeholder}` the caller does not supply, throws in the BROWSER and paints the raw key
 * path on screen while tsc, the suite and `next build` all stay green and the route still returns 200. So
 * these panels are rendered here against the REAL en.json and read back.
 *
 * WHAT IS ASSERTED beyond "it renders":
 *   · all six step names appear, in order, with their numbers — the labelling the plan asked for;
 *   · a preview carrying family rows shows them as their own checked list, with their own reasons;
 *   · a WHOLE-FILE refusal shows why AND disables Import even though rows are individually valid — the
 *     one place where a green-looking preview must not offer the button;
 *   · the result names the family members created and reports an unlinked superior WITHOUT counting
 *     those people as failures.
 *
 * Scope note (inherited from the other dom tests): jsdom applies no CSS and computes no layout, so this
 * catches rendering and interaction logic, not a visual regression.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import * as XLSX from 'xlsx';
import { File as NodeFile } from 'node:buffer';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import messages from '../messages/en.json';
import { EmployeeImport } from '../app/admin/personnel/import/employee-import';
import type { ImportPreview, ImportResult } from '../lib/import-schema';
import { isSearchableChoice, pickOption } from './helpers/choice-select';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
}));

const validateMock = vi.fn();
const commitMock = vi.fn();
vi.mock('../app/admin/personnel/import/actions', () => ({
  validateImportAction: (...a: unknown[]) => validateMock(...a),
  commitImportAction: (...a: unknown[]) => commitMock(...a),
}));

const wrap = (ui: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );

const screenUnderTest = () =>
  wrap(
    <EmployeeImport
      companies={[{ id: 'c1', name: 'Acme Sdn Bhd' }]}
      defaultCompanyId="c1"
      reference={{
        departments: ['Finance'],
        positions: ['Executive'],
        costCenters: ['CC1'],
        states: ['Selangor'],
        countries: ['Malaysia'],
        nationalities: ['Malaysian'],
        relationships: ['Spouse'],
        familyRelationships: ['spouse', 'child'],
      }}
    />,
  );

describe('allocation companion upload stays separate from Family rows', () => {
  it.each([
    { allocation: true, family: false },
    { allocation: true, family: true },
    { allocation: false, family: true },
  ])('routes real workbook sheets independently: %j', async ({ allocation, family }) => {
    validateMock.mockClear();
    validateMock.mockResolvedValue({ ...basePreview, fileErrors: [] });
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
      ['full_name', 'email', 'department', 'hired_on', 'employee_code'],
      ['Fictional Hire', 'hire@example.invalid', 'Finance', '2026-01-01', '00017'],
    ]), 'Employee Import');
    // Allocation is physically before Family, as in the generated full template.
    if (allocation) XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
      ['company_id', 'employee_code', 'effective_date', 'operation', 'cost_center_code', 'percentage'],
      ['c1', '00017', '2026-01-01', 'replace', 'CC1', '50.00'],
    ]), 'Cost Center Allocations');
    if (family) XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
      ['employee_code', 'relationship', 'name'],
      ['00017', 'child', 'Fictional Child'],
    ]), 'Family');
    const bytes = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });
    const file = new NodeFile([bytes], 'companion.xlsx');
    const { container } = screenUnderTest();
    const input = container.querySelector('input[type="file"]');
    expect(input).not.toBeNull();
    fireEvent.change(input!, { target: { files: [file] } });
    await waitFor(() => expect(validateMock).toHaveBeenCalledTimes(1));
    const [employeeCsv, companyId, familyCsv, , allocationCsv] = validateMock.mock.calls[0];
    expect(employeeCsv).toContain('00017');
    expect(companyId).toBe('c1');
    if (family) expect(familyCsv).toContain('Fictional Child');
    else expect(familyCsv).toBe('');
    expect(familyCsv).not.toContain('cost_center_code');
    if (allocation) expect(allocationCsv).toContain('CC1,50.00');
    else expect(allocationCsv).toBe('');
    expect(allocationCsv).not.toContain('Fictional Child');
  });
});

/** 9d152a92 — five target companies open the picker with a search box; the picked company is the one the file
 *  is validated against, exactly as the plain select's choice was. */
describe('9d152a92 · the target company picker follows the 5-choice rule', () => {
  it('validates the uploaded file against a company picked from the searchable list', async () => {
    validateMock.mockClear();
    validateMock.mockResolvedValue({ ...basePreview, fileErrors: [] });
    const companies = ['A', 'B', 'C', 'D', 'E'].map((x, i) => ({ id: `c${i + 1}`, name: `Fictional Company ${x}` }));
    const { container } = wrap(
      <EmployeeImport
        companies={companies}
        defaultCompanyId="c1"
        reference={{ departments: ['Finance'], positions: ['Executive'], costCenters: ['CC1'], states: ['Selangor'], countries: ['Malaysia'], nationalities: ['Malaysian'], relationships: ['Spouse'], familyRelationships: ['spouse', 'child'] }}
      />,
    );
    // The closed picker shows the default company; its trigger is the control a person presses.
    const picker = screen.getByText('Fictional Company A', { selector: 'button[aria-haspopup="listbox"] span' }).closest('button')!;
    expect(isSearchableChoice(picker)).toBe(true);
    pickOption(picker, 'Fictional Company E');
    expect(picker).toHaveTextContent('Fictional Company E');
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
      ['full_name', 'email', 'department', 'hired_on', 'employee_code'],
      ['Fictional Hire', 'hire@example.invalid', 'Finance', '2026-01-01', '00017'],
    ]), 'Employee Import');
    const file = new NodeFile([XLSX.write(workbook, { type: 'array', bookType: 'xlsx' })], 'picked-company.xlsx');
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
    await waitFor(() => expect(validateMock).toHaveBeenCalledTimes(1));
    expect(validateMock.mock.calls[0][1]).toBe('c5');
  });
});

describe('2983802f · the import screen names its six steps', () => {
  it('renders every step label with its number', () => {
    screenUnderTest();
    const rail = screen.getByRole('list', { name: 'Import steps' });
    const items = within(rail).getAllByRole('listitem').map((li) => li.textContent ?? '');
    expect(items).toHaveLength(6);
    // In order, and each one carrying its own number — the sequence is the point.
    expect(items[0]).toMatch(/1.*Download the template/);
    expect(items[1]).toMatch(/2.*Prepare your employee data/);
    expect(items[2]).toMatch(/3.*Upload the file/);
    expect(items[3]).toMatch(/4.*Check and preview/);
    expect(items[4]).toMatch(/5.*Confirm the import/);
    expect(items[5]).toMatch(/6.*Import result/);
  });

  it('marks step 1 as current before anything has been provided', () => {
    screenUnderTest();
    const rail = screen.getByRole('list', { name: 'Import steps' });
    expect(within(rail).getByText('1')).toHaveAttribute('aria-current', 'step');
  });

  it('repeats the numbering over the controls that perform each step', () => {
    screenUnderTest();
    // Step 1 sits with the download buttons, step 3 with the upload box, step 4 with Validate.
    for (const n of [1, 2, 3, 4]) expect(screen.getByText(`Step ${n}`)).toBeInTheDocument();
    expect(screen.getByText('Download Excel template')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Validate' })).toBeInTheDocument();
  });
});

describe('2983802f · the rail reports only the steps the screen has evidence for', () => {
  /**
   * The first cut derived the current step from three signals — a result, a preview, and any text in the
   * box — so it could never show step 2 or step 3 at all: it sat on "Download the template" while the
   * admin was filling the template in, then jumped straight to step 4 the instant a character appeared.
   * Two of the six labels were dead, and the two live ones were reached by guessing. The download and the
   * upload are both observable, so they are now observed.
   *
   * Being ON step 4 with the Validate button unpressed is not a claim that validation has happened —
   * that is what "current" means — and the rail only leaves step 4 when a preview actually comes back.
   * Both halves are asserted below.
   */
  let download: Promise<Blob>;
  let captureDownload: (blob: Blob) => void;
  beforeEach(() => {
    // jsdom implements no object URLs at all, so the download path has nowhere to put its Blob.
    // Stubbing createObjectURL is also how the workbook is captured — this IS the interception point.
    download = new Promise<Blob>(resolve => { captureDownload = resolve; });
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: (blob: Blob) => {
        captureDownload(blob);
        return 'blob:employee-template';
      },
    });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => {} });
  });

  /** The rail's marker for step `n`. `aria-current="step"` is the accessible statement of where we are. */
  const railStep = (n: number) =>
    within(screen.getByRole('list', { name: 'Import steps' })).getByText(String(n));
  const currentStep = () =>
    [1, 2, 3, 4, 5, 6].filter((n) => railStep(n).getAttribute('aria-current') === 'step');

  it('reaches step 2 only once a template has really been taken', async () => {
    const userEvent = (await import('@testing-library/user-event')).default;
    const user = userEvent.setup();
    screenUnderTest();
    expect(currentStep(), 'nothing done yet').toEqual([1]);
    await user.click(screen.getByRole('button', { name: 'Download CSV template' }));
    // Filling the template in happens in Excel, off this screen — step 2 is where the admin now is.
    expect(currentStep()).toEqual([2]);
  });

  it('shows step 3 while a file is actually being dropped on the upload box', () => {
    screenUnderTest();
    const dropZone = screen.getByRole('button', { name: /Drop a file here or click to browse/ });
    fireEvent.dragOver(dropZone);
    expect(currentStep(), 'the upload is the step in progress').toEqual([3]);
    fireEvent.dragLeave(dropZone);
    expect(currentStep()).toEqual([1]);
  });

  it('sits ON step 4 while pasted data is unvalidated, and moves to 5 only when a preview returns', async () => {
    const userEvent = (await import('@testing-library/user-event')).default;
    const user = userEvent.setup();
    validateMock.mockResolvedValue({ ...basePreview, fileErrors: [] });
    screenUnderTest();
    await user.type(screen.getByPlaceholderText(/Paste CSV with a header row/), 'full_name\n');
    // Data is in hand; checking it is what happens next. Step 5 is NOT claimed, and neither is 6.
    expect(currentStep()).toEqual([4]);
    await user.click(screen.getByRole('button', { name: 'Validate' }));
    await screen.findByText(/Preview/);
    expect(currentStep(), 'a preview came back — now the decision is Confirm').toEqual([5]);
  });

  it('the Excel template lists the passport issuing country, from the nationality catalog', async () => {
    // The Reference sheet is the only place HR can discover an accepted spelling, and this column had no
    // list on it at all while the importer was refusing values by name. The values are DEMONYMS because
    // `analyze()` checks this column against the nationality catalog — the same list the Personnel
    // Passport card's picker offers. A `country` list here would print spellings the importer refuses.
    screenUnderTest();
    screen.getByRole('button', { name: 'Download Excel template' }).click();
    // Workbook generation is asynchronous. Await its real browser handoff under the test timeout,
    // rather than applying waitFor's unrelated one-second DOM polling deadline to serialization.
    const blob = await download;
    expect(blob.size, 'the button must hand a nonempty workbook Blob to the browser').toBeGreaterThan(0);
    const wb = XLSX.read(await blob.arrayBuffer(), { type: 'array' });
    const reference = XLSX.utils
      .sheet_to_json<string[]>(wb.Sheets.Reference, { header: 1, blankrows: true })
      .map((r) => (r[0] ?? '').toString());
    const at = reference.indexOf('Issuing country');
    expect(at, 'the Reference sheet must carry this column').toBeGreaterThan(-1);
    expect(reference[at + 1], 'Reference distinguishes code from its readable label').toBe('Code');
    expect(reference[at + 2], 'the nationality catalog this screen was handed').toBe('Malaysian');
    // …and not the country catalog, whose value the importer refuses for this column.
    expect(reference.slice(at + 1, at + 3)).not.toContain('Malaysia');
  });
});

// A preview with two valid employees and three family members.
const basePreview: ImportPreview = {
  companyId: 'c1',
  total: 2,
  validCount: 2,
  missingColumns: [],
  fileErrors: [],
  rows: [
    { rowNum: 1, fullName: 'Parent One', email: 'parent@acme.test', ok: true, errors: [], warnings: [], company: 'Acme Sdn Bhd' },
    { rowNum: 2, fullName: 'Other Staff', email: 'other@acme.test', ok: true, errors: [], warnings: [], company: 'Acme Sdn Bhd' },
  ],
  dependents: {
    total: 3,
    validCount: 2,
    missingColumns: [],
    rows: [
      { rowNum: 1, employeeCode: 'F0001', fullName: 'Nurul Huda', relationship: 'spouse', ok: true, errors: [] },
      { rowNum: 2, employeeCode: 'F0001', fullName: 'Aiman', relationship: 'child', ok: true, errors: [] },
      {
        rowNum: 3,
        employeeCode: 'F9999',
        fullName: 'Ghost Child',
        relationship: 'child',
        ok: false,
        errors: ['Employee ID "F9999" is not on the employee sheet'],
      },
    ],
  },
};

/** Paste text, press Validate, and let the mocked action resolve into the preview panel. */
/**
 * ⚠️ WAITS FOR THE PREVIEW TEXT ONLY, SO THE IMPORT BUTTON MAY NOT HAVE COMMITTED YET.
 * `findByText(/Preview/)` resolves on the preview heading; the Import button's accessible name carries
 * the valid-row count and can land in a later render. Callers must therefore use `findByRole`, never a
 * synchronous `getByRole`, for that button — r375 saw exactly that race fail one chunk of a 16-chunk
 * gate ("Unable to find an accessible element with the role button and name /Import 2 valid/") while the
 * identically-shaped disabled-case assertion two lines above it passed. Nothing about the screen
 * changed; three vitest workers were enough to lose the margin.
 */
async function previewWith(preview: ImportPreview) {
  const userEvent = (await import('@testing-library/user-event')).default;
  const user = userEvent.setup();
  validateMock.mockResolvedValue(preview);
  screenUnderTest();
  await user.type(screen.getByPlaceholderText(/Paste CSV with a header row/), 'full_name\n');
  await user.click(screen.getByRole('button', { name: 'Validate' }));
  await screen.findByText(/Preview/);
  return user;
}

describe('2983802f · the family sheet is shown as its own checked list', () => {
  it('lists every family row with its Employee ID, relationship and reason', async () => {
    await previewWith({ ...basePreview, fileErrors: [] });
    // The caption appears once as the section heading and once inside it; either is proof it rendered.
    expect(screen.getAllByText(/Family sheet/).length).toBeGreaterThan(0);
    expect(screen.getByText('Nurul Huda')).toBeInTheDocument();
    expect(screen.getByText('Ghost Child')).toBeInTheDocument();
    // The failing family row prints its own reason, exactly as an employee row does.
    expect(screen.getByText(/is not on the employee sheet/)).toBeInTheDocument();
    // And the count is stated in the preview header AND over the family list itself.
    expect(screen.getAllByText(/3 family members/).length).toBe(2);
  });
});

describe('2983802f · a whole-file refusal is visible and blocks the button', () => {
  const refused: ImportPreview = {
    ...basePreview,
    fileErrors: [
      'The Family sheet names Employee ID "F9999", which is not on the employee sheet. Nothing was imported — add the employee, or correct the ID, and upload again.',
    ],
  };

  it('says the file was not imported, and why', async () => {
    await previewWith(refused);
    expect(screen.getByText('This file was not imported')).toBeInTheDocument();
    expect(screen.getByText(/names Employee ID "F9999"/)).toBeInTheDocument();
  });

  it('DISABLES Import even though both employee rows are individually valid', async () => {
    // This is the case a per-row-only screen gets wrong: two green rows and an offered button that
    // would import half a file. The server refuses independently; the button is the courtesy.
    await previewWith(refused);
    expect(await screen.findByRole('button', { name: /Import 2 valid/ })).toBeDisabled();
  });

  it('offers Import when the same preview carries no file-level refusal', async () => {
    // The counterpart, so the case above is proving the refusal and not merely that a button exists.
    await previewWith({ ...basePreview, fileErrors: [] });
    expect(await screen.findByRole('button', { name: /Import 2 valid/ })).toBeEnabled();
  });
});

describe('2983802f · the result names what happened to family and to superiors', () => {
  const result: ImportResult = {
    companyId: 'c1',
    imported: 2,
    failed: [],
    skipped: 0,
    dependentsImported: 3,
    superiorFailed: [{ rowNum: 2, email: 'other@acme.test', message: 'Reporting cycle detected' }],
    fileErrors: [],
    runId: null,
  };

  // This complete user-event journey exceeded the default 5s budget under load (7.4s), while the
  // isolated normal-budget run passed in 840ms. Keep every assertion and a bounded journey budget.
  it('reports the family members created and the superior that could not be linked', async () => {
    const user = await previewWith({ ...basePreview, fileErrors: [] });
    commitMock.mockResolvedValue(result);
    await user.click(await screen.findByRole('button', { name: /Import 2 valid/ }));
    await screen.findByText(/Imported 2 employees/);
    expect(screen.getByText(/3 family members added/)).toBeInTheDocument();
    // Reported as its own line — NOT as a failure, because these people are in the system.
    expect(
      screen.getByText(/1 employee was imported, but their direct superior could not be linked/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Reporting cycle detected/)).toBeInTheDocument();
    expect(screen.queryByText(/failed/)).toBeNull();
  }, 30_000);
});

describe('d3ba1e9f · the check screen shows the Error Log lines and rows as Excel numbers them', () => {
  const withProblems: ImportPreview = {
    ...basePreview,
    validCount: 1,
    rows: [
      basePreview.rows[0],
      { rowNum: 2, excelRow: 4, employeeCode: 'E002', fullName: 'Other Staff', email: 'other@acme.test', ok: false, warnings: [], company: 'Acme Sdn Bhd',
        errors: ['Unknown department "Finanse"'], issues: [{ column: 'department', code: 'unknown_reference', value: 'Finanse', message: 'Unknown department "Finanse"' }] },
    ],
    dependents: { total: 0, validCount: 0, missingColumns: [], rows: [] },
  };
  it('lists the problem once with its Excel row, field, value and fix, and offers the Error Log instead of the CSV', async () => {
    await previewWith(withProblems);
    const problem = (await screen.findAllByText('Unknown department "Finanse"'));
    expect(problem).toHaveLength(1);
    const line = problem[0].closest('tr')!;
    expect(line).toHaveAttribute('data-problem-row', '4');
    expect(line).toHaveTextContent('E002');
    expect(line).toHaveTextContent('Finanse');
    expect(line).toHaveTextContent(messages.importErrorLogEmployee.correction.reference.replace('{field}', 'Department'));
    expect(screen.getByRole('button', { name: messages.importProblems.downloadLog })).toBeEnabled();
    expect(screen.queryByRole('button', { name: messages.people.import.downloadErrors })).toBeNull();
    // The preview's own row list numbers the row as Excel does, and says only that it is not imported.
    expect(screen.getAllByText(messages.importProblems.result.refused).length).toBeGreaterThan(0);
  });
});

describe('d3ba1e9f · a workbook with blank rows sends its Excel rows with the check', () => {
  it('passes each sheet’s Excel rows (labels only) to the check', async () => {
    validateMock.mockClear();
    validateMock.mockResolvedValue({ ...basePreview, fileErrors: [] });
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
      ['full_name', 'email', 'department', 'hired_on', 'employee_code'],
      ['Fictional Hire', 'hire@example.invalid', 'Finance', '2026-01-01', '00017'],
      [],
      ['Fictional Second', 'second@example.invalid', 'Finance', '2026-01-01', '00018'],
    ]), 'Employee Import');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['employee_code', 'relationship', 'name'], [], [], ['00017', 'child', 'Fictional Child']]), 'Family');
    const file = new NodeFile([XLSX.write(workbook, { type: 'array', bookType: 'xlsx' })], 'blank-rows.xlsx');
    const { container } = screenUnderTest();
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
    await waitFor(() => expect(validateMock).toHaveBeenCalledTimes(1));
    const sourceRows = validateMock.mock.calls[0][5];
    expect(sourceRows.employee).toEqual([2, 4]);
    expect(sourceRows.family).toEqual([4]);
  });
});

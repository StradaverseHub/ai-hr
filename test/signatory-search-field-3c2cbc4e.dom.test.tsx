/**
 * Board 3c2cbc4e — THE AUTHORISED SIGNATORY SEARCH FIELD, driven through real events.
 *
 * components/signatory-search-field.tsx asks the server as the administrator types (one request per pause, and an
 * older answer never overwrites a newer one), groups the answer under the edited company and then "Other
 * companies you manage", and shows each person's Employee ID, name, Employee Status, position, department and
 * company, with an "Other company" tag on anyone employed elsewhere. The committed person travels in a hidden
 * input the consolidated save reads (lib/tab-save-dom.ts), exactly like the shared EmployeeSearchField.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import messages from '../messages/en.json';
import {
  SignatorySearchField,
  selectionFromSaved,
  type SignatorySearchLabels,
  type SignatorySelection,
} from '../components/signatory-search-field';
import { controlDisplay, fieldLabel, hiddenInputIsUserFacing } from '../lib/tab-save-dom';
import type { SignatoryCandidate } from '../lib/signatory-candidate';

const org = messages.admin.organization;
const status = messages.people.employeeStatus;

const LABELS: SignatorySearchLabels = {
  placeholder: org.signatorySearchPlaceholder,
  ariaLabel: org.signatorySearchLabel,
  resultsLabel: org.signatorySearchResults,
  noMatches: org.signatoryNoMatches,
  searching: org.signatorySearching,
  clear: org.signatoryClear,
  otherCompanies: org.signatoryGroupOtherCompanies,
  otherCompany: org.signatoryOtherCompany,
  last: (details) => org.signatoryLast.replace('{details}', details),
  inactive: status.resigned,
  notEmployee: org.signatoryNotEmployee,
  status,
};

const candidate = (over: Partial<SignatoryCandidate>): SignatoryCandidate => ({
  personId: 'p0',
  employmentId: 'e0',
  name: 'Nobody',
  employeeCode: null,
  position: null,
  department: null,
  company: 'Demo Sdn Bhd',
  companyId: 'c1',
  sameCompany: true,
  status: 'active',
  ...over,
});

const AMINAH = candidate({
  personId: 'p1',
  employmentId: 'e1',
  name: 'Aminah binti Ali',
  employeeCode: 'EMP-0001',
  position: 'Finance Manager',
  department: 'Finance',
});
const ALI = candidate({
  personId: 'p3',
  employmentId: 'e3',
  name: 'Ali bin Abu',
  employeeCode: 'EMP-0003',
  position: 'Clerk',
  department: 'Finance',
  status: 'probation',
});
const BALA = candidate({
  personId: 'p2',
  employmentId: 'e2',
  name: 'Bala a/l Muthu',
  employeeCode: 'GRP-0002',
  position: 'Director',
  department: 'Board',
  company: 'Sister Sdn Bhd',
  companyId: 'c2',
  sameCompany: false,
});

function mount(p: {
  search: (companyId: string, query: string) => Promise<SignatoryCandidate[]>;
  initial?: SignatorySelection | null;
  onSelectionChange?: (s: SignatorySelection | null) => void;
}) {
  return render(
    <form>
      <SignatorySearchField
        id="sig-epf"
        name="signatoryPersonId"
        fieldLabel={org.authoritySignatory}
        companyId="c1"
        companyName="Demo Sdn Bhd"
        initial={p.initial ?? null}
        search={p.search}
        labels={LABELS}
        onSelectionChange={p.onSelectionChange}
      />
    </form>,
  );
}

const combo = () => screen.getByRole('combobox') as HTMLInputElement;
const hidden = () => document.querySelector<HTMLInputElement>('input[name="signatoryPersonId"]')!;

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('board 3c2cbc4e — the signatory search asks the server as the administrator types', () => {
  it('asks once per pause in typing, for THIS company, never once per keystroke', async () => {
    const u = userEvent.setup();
    const search = vi.fn(async () => [AMINAH]);
    mount({ search });
    await u.type(combo(), 'Amin');
    await screen.findByText('EMP-0001 · Aminah binti Ali');
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith('c1', 'Amin');
  });

  it('asks nothing for an empty box', async () => {
    const u = userEvent.setup();
    const search = vi.fn(async () => [AMINAH]);
    mount({ search });
    await u.click(combo());
    await new Promise((r) => setTimeout(r, 400));
    expect(search).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('groups this company’s employees first, then the other companies’, each fully described', async () => {
    const u = userEvent.setup();
    mount({ search: async () => [AMINAH, ALI, BALA] });
    await u.type(combo(), 'a');
    await screen.findAllByRole('option');
    const text = screen.getByRole('listbox').textContent ?? '';
    // The two headings, in that order, around the rows they head.
    const own = text.indexOf('Demo Sdn Bhd');
    const others = text.indexOf(org.signatoryGroupOtherCompanies);
    expect(own).toBeGreaterThanOrEqual(0);
    expect(others).toBeGreaterThan(text.indexOf('Ali bin Abu'));
    expect(text.indexOf('Bala a/l Muthu')).toBeGreaterThan(others);

    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.getAttribute('data-signatory-option'))).toEqual(['p1', 'p3', 'p2']);
    expect(options[0].textContent).toContain('EMP-0001 · Aminah binti Ali');
    expect(options[0].textContent).toContain(status.active);
    expect(options[0].textContent).toContain('Finance Manager · Finance · Demo Sdn Bhd');
    expect(options[0].textContent, 'no tag on this company’s own employee').not.toContain(org.signatoryOtherCompany);
    expect(options[1].textContent).toContain(status.probation);
    expect(options[2].textContent).toContain(org.signatoryOtherCompany);
    expect(options[2].textContent).toContain('Director · Board · Sister Sdn Bhd');
  });

  it('says it is searching while the answer is on its way, then that nothing matched', async () => {
    const u = userEvent.setup();
    let answer!: (rows: SignatoryCandidate[]) => void;
    mount({ search: () => new Promise((r) => (answer = r)) });
    await u.type(combo(), 'zz');
    expect((await screen.findByRole('listbox')).textContent).toContain(org.signatorySearching);
    await waitFor(() => expect(answer).toBeTypeOf('function'));
    answer([]);
    await waitFor(() => expect(screen.getByRole('listbox').textContent).toContain(org.signatoryNoMatches));
  });

  it('never lets an older answer overwrite a newer one', async () => {
    const u = userEvent.setup();
    const pending: { q: string; resolve: (rows: SignatoryCandidate[]) => void }[] = [];
    mount({ search: (_c, q) => new Promise((resolve) => pending.push({ q, resolve })) });
    await u.type(combo(), 'A');
    await waitFor(() => expect(pending).toHaveLength(1));
    await u.type(combo(), 'l');
    await waitFor(() => expect(pending).toHaveLength(2));
    expect(pending.map((p) => p.q)).toEqual(['A', 'Al']);
    pending[1].resolve([ALI]);
    await screen.findByText('EMP-0003 · Ali bin Abu');
    pending[0].resolve([AMINAH, BALA]);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('data-signatory-option'))).toEqual(['p3']);
  });
});

describe('board 3c2cbc4e — the pick, and what the save reads off it', () => {
  it('a pick posts the PERSON id and shows who was chosen, with the Other company tag', async () => {
    const u = userEvent.setup();
    const onSelectionChange = vi.fn();
    mount({ search: async () => [AMINAH, BALA], onSelectionChange });
    await u.type(combo(), 'Bala');
    await u.click(await screen.findByText('GRP-0002 · Bala a/l Muthu'));
    expect(hidden().value).toBe('p2');
    expect(combo().value).toBe('GRP-0002 · Bala a/l Muthu');
    expect(screen.queryByRole('listbox')).toBeNull();
    const detail = document.querySelector('[data-signatory-selection]')!.textContent ?? '';
    expect(detail).toContain('Director · Sister Sdn Bhd');
    expect(detail).toContain(org.signatoryOtherCompany);
    expect(onSelectionChange).toHaveBeenLastCalledWith(expect.objectContaining({ personId: 'p2', active: true }));
  });

  it('Enter picks the highlighted row; arrow keys move the highlight', async () => {
    const u = userEvent.setup();
    mount({ search: async () => [AMINAH, ALI] });
    await u.type(combo(), 'a');
    await screen.findAllByRole('option');
    await u.keyboard('{ArrowDown}{Enter}');
    expect(hidden().value).toBe('p3');
  });

  it('typing takes the committed person away until a row is picked; leaving does not invent one', async () => {
    const u = userEvent.setup();
    const onSelectionChange = vi.fn();
    mount({
      search: async () => [],
      initial: { ...selectionFromSaved({ authority: 'epf', personId: 'p1', name: 'Aminah binti Ali', employeeCode: 'EMP-0001', position: 'Finance Manager', companyName: 'Demo Sdn Bhd', sameCompany: true, active: true, employed: true }) },
      onSelectionChange,
    });
    expect(hidden().value).toBe('p1');
    await u.type(combo(), 'x');
    expect(hidden().value).toBe('');
    expect(onSelectionChange).toHaveBeenLastCalledWith(null);
    // Leave the field (focus moving to its own Clear button is not leaving it).
    await u.click(document.body);
    expect(combo().value, 'the box shows what will be submitted').toBe('');
  });

  it('Clear empties the box and the posted value', async () => {
    const u = userEvent.setup();
    mount({
      search: async () => [],
      initial: { personId: 'p1', name: 'Aminah binti Ali', employeeCode: 'EMP-0001', position: null, companyName: null, sameCompany: true, active: true, employed: true, status: null },
    });
    await u.click(screen.getByRole('button', { name: org.signatoryClear }));
    expect(hidden().value).toBe('');
    expect(combo().value).toBe('');
  });

  it('is legible to the consolidated save: user-facing, captioned, and shown as the person', async () => {
    const u = userEvent.setup();
    mount({ search: async () => [AMINAH] });
    await u.type(combo(), 'Ami');
    await u.click(await screen.findByText('EMP-0001 · Aminah binti Ali'));
    expect(hidden().type).toBe('hidden');
    expect(hidden().parentElement, 'the hidden input sits beside the combobox').toBe(combo().parentElement);
    expect(hiddenInputIsUserFacing(hidden())).toBe(true);
    expect(fieldLabel(hidden())).toBe(org.authoritySignatory);
    expect(controlDisplay(hidden())).toBe('EMP-0001 · Aminah binti Ali');
  });
});

describe('board 3c2cbc4e — a saved signatory who is no longer active', () => {
  it('reads "Last:" with their last job, and says they left', () => {
    mount({
      search: async () => [],
      initial: selectionFromSaved({
        authority: 'epf',
        personId: 'p9',
        name: 'Former Director',
        employeeCode: 'EMP-0009',
        position: 'Director',
        companyName: 'Sister Sdn Bhd',
        sameCompany: false,
        active: false,
        employed: true,
      }),
    });
    expect(hidden().value).toBe('p9');
    const detail = document.querySelector('[data-signatory-selection]')!.textContent ?? '';
    expect(detail).toContain(org.signatoryLast.replace('{details}', 'Director · Sister Sdn Bhd'));
    expect(detail).toContain(status.resigned);
    expect(detail).toContain(org.signatoryOtherCompany);
  });

  it('a person with no employment reads "Not an employee", with no job and no company tag', () => {
    mount({
      search: async () => [],
      initial: selectionFromSaved({
        authority: 'epf',
        personId: 'p8',
        name: 'External Officer',
        employeeCode: null,
        position: null,
        companyName: null,
        sameCompany: false,
        active: false,
        employed: false,
      }),
    });
    const detail = document.querySelector('[data-signatory-selection]')!.textContent ?? '';
    expect(detail).toContain(org.signatoryNotEmployee);
    expect(detail).not.toContain(org.signatoryOtherCompany);
    expect(combo().value).toBe('External Officer');
  });
});

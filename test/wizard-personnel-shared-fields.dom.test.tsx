/**
 * Item 35b7af0a — THE PROOF THAT THE TWO SCREENS AGREE, taken by rendering rather than by grepping.
 *
 * WHY THIS FILE EXISTS ALONGSIDE test/wizard-personnel-shared-fields.test.ts. That file asserts the two
 * screens IMPORT the shared groups and that the retired catalog keys are gone. Neither of those is the
 * reporter's actual complaint. The complaint is that creating an employee and editing one show different
 * things, and the only way to check that is to render both and compare what a reader SEES. A source grep
 * cannot: `<PersonDetailsFields mode="form" …>` and `<PersonDetailsFields mode="controlled" …>` are
 * different call sites, and a mode branch that dropped an option would satisfy every string assertion.
 *
 * SO EACH GROUP IS RENDERED TWICE — once exactly as the Personnel (Admin) profile renders it (`mode="form"`,
 * uncontrolled, named for a server action) and once exactly as the Create New Employee wizard renders it
 * (`mode="controlled"`) — and the two renders are compared option-for-option and label-for-label. That is
 * the assertion the item is actually about, and it is written so it stays true for groups added later.
 *
 * Scope note (inherited from client-pager.dom.test.tsx): jsdom applies no CSS and computes no layout, so
 * this catches rendering and interaction logic, not a visual regression. It is not a substitute for the
 * dev-server render check either — MISSING_MESSAGE only shows there, because NextIntlClientProvider here is
 * given the real catalog and would throw on a missing key rather than paint one.
 */
import { describe, expect, it } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import { choiceControl, choiceLabels, choiceValue, isSearchableChoice, pickOption } from './helpers/choice-select';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import messages from '../messages/en.json';
import { PersonDetailsFields } from '../components/person-details-fields';
import { PayStructureFields } from '../components/pay-structure-fields';
import { BirthDateFields } from '../components/birth-date-fields';
import { EpfRegistrationFields } from '../components/epf-registration-fields';
import { BankAccountFields } from '../components/bank-account-fields';
import { IdentityNumberField, NationalityPicker } from '../components/identity-fields';

const wrap = (ui: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );

/** Every visible label + value of a <select>, in order — what an HR administrator can actually pick. */
const optionsOf = (el: HTMLElement) =>
  [...el.querySelectorAll('option')].map((o) => `${o.getAttribute('value')}=${o.textContent}`);

/** The whole rendered surface as "label → options / text", so two renders compare in one assertion instead
 *  of one assertion per field (a per-field list is a list somebody forgets to extend).
 *
 *  WHAT IT DELIBERATELY DOES NOT COMPARE: caller-supplied hint text. Two screens asking for the same field
 *  may legitimately explain it differently — the wizard tells HR that a blank Date of Birth is taken from
 *  the identity number, which is true only at hire — and that is guidance, not a field definition. The
 *  label, the control type and the OPTION SET are the field definition, and those are what must match. */
const surfaceOf = (container: HTMLElement) =>
  [...container.querySelectorAll('label')].map((l) => {
    const caption = l.querySelector('span')?.textContent ?? '';
    // 9d152a92 — a list of 5 or more choices is the searchable ChoiceSelect: its rows are drawn when the list
    // opens, so they are read by visible name (in order), with the row the closed field shows.
    const searchable = l.querySelector<HTMLElement>('[data-enter-owner="combobox"]');
    if (searchable) return `${caption}: searchable «${choiceControl(searchable).textContent}» [${choiceLabels(searchable).join(' | ')}]`;
    const select = l.querySelector('select');
    if (select) return `${caption}: [${optionsOf(select).join(' | ')}]`;
    const input = l.querySelector('input');
    if (input) return `${caption}: <input ${input.getAttribute('type') ?? 'text'}>`;
    return `${caption}: ${l.querySelector('p')?.textContent ?? ''}`;
  });

// ── group 1 — Personal Details (Gender + Marital Status) ──────────────────────────────────────────
describe('group 1 — the two screens offer the SAME genders and marital statuses', () => {
  it('renders an identical surface in form mode (Personnel) and controlled mode (wizard)', () => {
    const personnel = wrap(<PersonDetailsFields mode="form" gender="female" maritalStatus="widowed" />);
    const asPersonnel = surfaceOf(personnel.container);
    personnel.unmount();

    const wizard = wrap(
      <PersonDetailsFields
        mode="controlled"
        gender="female"
        maritalStatus="widowed"
        onGenderChange={() => {}}
        onMaritalStatusChange={() => {}}
      />,
    );
    expect(surfaceOf(wizard.container)).toEqual(asPersonnel);
  });

  it('offers all three genders and all six marital statuses — the values the wizard used to be missing', () => {
    // The live defect group 1 fixed: the wizard offered single/married only, so divorced, widowed,
    // separated and undisclosed were unrecordable at hire and recordable one screen later.
    const reported: string[] = [];
    wrap(
      <PersonDetailsFields
        mode="controlled"
        gender=""
        maritalStatus=""
        onGenderChange={() => {}}
        onMaritalStatusChange={(v) => reported.push(v)}
      />,
    );
    const gender = screen.getByLabelText('Gender');
    const marital = screen.getByLabelText('Marital status');
    // 9d152a92 — the 5-choice rule: three genders stay the plain select; six statuses open with a search box.
    expect(isSearchableChoice(gender), 'three genders: the plain select').toBe(false);
    expect(isSearchableChoice(marital), 'six statuses: the searchable picker').toBe(true);
    expect(optionsOf(gender)).toEqual([
      '=— Not set', 'male=Male', 'female=Female', 'undisclosed=Undisclosed',
    ]);
    const statuses = choiceLabels(marital);
    expect(statuses).toEqual(['— Not set', 'Single', 'Married', 'Divorced', 'Widowed', 'Separated', 'Other']);
    // The value behind each name is what a pick reports to the draft.
    for (const label of statuses.slice(1)) pickOption(marital, label);
    expect(reported).toEqual(['single', 'married', 'divorced', 'widowed', 'separated', 'other']);
  });

  it('form mode posts named values and passes NO handler; controlled mode reports every change', async () => {
    // The two halves of the mode contract, each of which has broken production before: a named/uncontrolled
    // input is what a server action reads out of FormData, and a function prop reaching a server component
    // is the r123 500.
    const { container, unmount } = wrap(
      <PersonDetailsFields mode="form" gender="male" maritalStatus="single" />,
    );
    // Gender posts from its <select>; Marital status (searchable) from the picker's hidden input, same name.
    const named = [...container.querySelectorAll('select[name], input[type="hidden"][name]')].map((s) => s.getAttribute('name'));
    expect(named).toEqual(['gender', 'maritalStatus']);
    expect(choiceValue('maritalStatus', container)).toBe('single');
    unmount();

    const seen: string[] = [];
    wrap(
      <PersonDetailsFields
        mode="controlled"
        gender=""
        maritalStatus=""
        onGenderChange={(v) => seen.push(`gender=${v}`)}
        onMaritalStatusChange={(v) => seen.push(`marital=${v}`)}
      />,
    );
    await userEvent.selectOptions(screen.getByLabelText('Gender'), 'undisclosed');
    await act(async () => { pickOption(screen.getByLabelText('Marital status'), 'Divorced'); });
    expect(seen).toEqual(['gender=undisclosed', 'marital=divorced']);
  });
});

// ── group 2 — Pay structure ───────────────────────────────────────────────────────────────────────
describe('group 2 — the two screens offer the SAME pay modes and payment terms', () => {
  it('renders an identical surface in both modes', () => {
    const personnel = wrap(
      <PayStructureFields defaultPayMode="daily" defaultPaymentTerm="weekly" defaultRateAmount="180" />,
    );
    const asPersonnel = surfaceOf(personnel.container);
    personnel.unmount();

    const wizard = wrap(
      <PayStructureFields
        mode="controlled"
        payMode="daily"
        paymentTerm="weekly"
        rateAmount="180"
        onChange={() => {}}
      />,
    );
    expect(surfaceOf(wizard.container)).toEqual(asPersonnel);
  });

  it('the Rate box appears only off-monthly, in BOTH modes (one rule, not a per-screen one)', () => {
    // The wizard used to show a bare Rate box on every hire, monthly included.
    const monthly = wrap(
      <PayStructureFields
        mode="controlled"
        payMode="monthly"
        paymentTerm="monthly"
        rateAmount=""
        onChange={() => {}}
      />,
    );
    expect(monthly.container.querySelectorAll('input')).toHaveLength(0);
    monthly.unmount();

    const hourly = wrap(
      <PayStructureFields
        mode="controlled"
        payMode="hourly"
        paymentTerm="monthly"
        rateAmount=""
        onChange={() => {}}
      />,
    );
    // Labelled with its unit and required — the same rule setCompensation enforces server-side.
    expect(screen.getByText(/per hour/i)).toBeInTheDocument();
    // Drafts must remain saveable while incomplete; activation owns the cross-field rule.
    expect(hourly.container.querySelector('input')).not.toBeRequired();
    expect(hourly.container.querySelector('input')).not.toHaveAttribute('name');
    hourly.unmount();
    const active = wrap(<PayStructureFields mode="form" defaultPayMode="hourly" defaultPaymentTerm="monthly" defaultRateAmount="" />);
    expect(active.container.querySelector('input')).toBeRequired();
    expect(active.container.querySelector('input')).toHaveAttribute('name', 'rateAmount');
  });
});

// ── group 3 — Date of Birth + Age ─────────────────────────────────────────────────────────────────
describe('group 3 — Date of Birth carries the auto-calculated Age on BOTH screens', () => {
  it('renders an identical surface in form mode (Personnel) and controlled mode (wizard)', () => {
    const personnel = wrap(
      <BirthDateFields mode="form" inputId="profile-dob-input" dateOfBirth="1990-01-01" today="2026-07-23" />,
    );
    const asPersonnel = surfaceOf(personnel.container);
    personnel.unmount();

    const wizard = wrap(
      <BirthDateFields mode="controlled" dateOfBirth="1990-01-01" today="2026-07-23" onChange={() => {}} />,
    );
    expect(surfaceOf(wizard.container)).toEqual(asPersonnel);
  });

  it("shows the reporter's example age, and the SAME figure on both screens", () => {
    const personnel = wrap(
      <BirthDateFields mode="form" inputId="profile-dob-input" dateOfBirth="1990-01-01" today="2026-07-23" />,
    );
    expect(within(personnel.container).getByText('36 Years')).toBeInTheDocument();
    personnel.unmount();

    const wizard = wrap(
      <BirthDateFields mode="controlled" dateOfBirth="1990-01-01" today="2026-07-23" onChange={() => {}} />,
    );
    expect(within(wizard.container).getByText('36 Years')).toBeInTheDocument();
  });

  it('a blank or malformed DOB reads Not Available rather than NaN', () => {
    const blank = wrap(<BirthDateFields mode="controlled" dateOfBirth="" today="2026-07-23" onChange={() => {}} />);
    expect(within(blank.container).getByText('Not Available')).toBeInTheDocument();
    blank.unmount();

    // A stored draft is free-form JSON and can hold anything; `new Date('nonsense')` yields NaN years.
    const junk = wrap(
      <BirthDateFields mode="controlled" dateOfBirth="not-a-date" today="2026-07-23" onChange={() => {}} />,
    );
    expect(within(junk.container).getByText('Not Available')).toBeInTheDocument();
    expect(junk.container.textContent).not.toContain('NaN');
  });

  it('the Age is read-only and is never submitted — one date input, no second field to save', () => {
    const { container } = wrap(
      <BirthDateFields mode="form" inputId="profile-dob-input" dateOfBirth="1990-01-01" today="2026-07-23" />,
    );
    const inputs = [...container.querySelectorAll('input')];
    expect(inputs).toHaveLength(1);
    expect(inputs[0].getAttribute('name')).toBe('dateOfBirth');
    expect(inputs[0].getAttribute('id')).toBe('profile-dob-input');
    // Uncontrolled: components/ic-dob-autofill.tsx writes this node's .value directly with no React event,
    // and a controlled input would discard that write on the next render (item 354a500d).
    expect(inputs[0]).toHaveValue('1990-01-01');
    expect(within(container).getByText('36 Years').tagName).toBe('P');
  });

  it('the Age follows what is typed, on both screens', async () => {
    // Wizard: the parent owns the value, so the re-render carries the new age.
    const wizard = wrap(
      <BirthDateFields mode="controlled" dateOfBirth="2000-07-15" today="2026-07-23" onChange={() => {}} />,
    );
    expect(within(wizard.container).getByText('26 Years')).toBeInTheDocument();
    wizard.unmount();

    // Personnel: the input stays UNCONTROLLED (the server action reads it out of FormData) and the group
    // merely observes it, so the age updates before the save rather than only after it.
    const { container } = wrap(
      <BirthDateFields mode="form" inputId="profile-dob-input" dateOfBirth="1990-01-01" today="2026-07-23" />,
    );
    expect(within(container).getByText('36 Years')).toBeInTheDocument();
    const input = container.querySelector('input')!;
    await userEvent.clear(input);
    await userEvent.type(input, '2000-07-15');
    expect(within(container).getByText('26 Years')).toBeInTheDocument();
    // Still uncontrolled and still named — the observation must not have taken ownership of the field.
    expect(input.getAttribute('name')).toBe('dateOfBirth');
    expect(input).toHaveValue('2000-07-15');
  });

  it('a newly stored DOB from the server wins over what was typed locally (no stale age)', async () => {
    // The real sequence on the Personnel page, which is why the observed copy needs a reset rather than
    // living forever: HR types a DOB into the compliance card WITHOUT saving it, then saves the Identity
    // card instead — setIcAction persists the IC-derived DOB, the page re-renders with a different stored
    // value, and an age still showing the abandoned typed date would be simply wrong.
    const page = (dob: string) => (
      <NextIntlClientProvider locale="en" messages={messages}>
        <BirthDateFields mode="form" inputId="profile-dob-input" dateOfBirth={dob} today="2026-07-23" />
      </NextIntlClientProvider>
    );
    const { container, rerender } = render(page('1990-01-01'));
    expect(within(container).getByText('36 Years')).toBeInTheDocument();

    const input = container.querySelector('input')!;
    await userEvent.clear(input);
    await userEvent.type(input, '2010-03-04');
    expect(within(container).getByText('16 Years')).toBeInTheDocument();

    rerender(page('2000-07-15'));
    expect(within(container).getByText('26 Years')).toBeInTheDocument();
  });
});

// ── group 4 — EPF registration ────────────────────────────────────────────────────────────────────
describe('group 4 — the two screens offer the SAME EPF citizenships, in the same words', () => {
  it('renders an identical surface in form mode (Personnel) and controlled mode (wizard)', () => {
    const personnel = wrap(<EpfRegistrationFields mode="form" epfNumber="123456789" epfCitizenship="pr" />);
    const asPersonnel = surfaceOf(personnel.container);
    personnel.unmount();

    const wizard = wrap(
      <EpfRegistrationFields mode="controlled" epfNumber="123456789" epfCitizenship="pr" onChange={() => {}} />,
    );
    expect(surfaceOf(wizard.container)).toEqual(asPersonnel);
  });

  it('offers exactly the three values the column can hold, in the Personnel wording', () => {
    // The wizard used to say "Citizen / Permanent resident / Non-citizen" AND offer a fourth "— Not set —"
    // that `epf_citizenship NOT NULL DEFAULT 'citizen'` has never been able to store: choosing it produced
    // 'citizen' anyway, and the profile screen then showed "Malaysian citizen" for a foreign worker whose
    // recruiter had deliberately left it blank.
    wrap(<EpfRegistrationFields mode="controlled" epfNumber="" epfCitizenship="" onChange={() => {}} />);
    expect(optionsOf(screen.getByLabelText('EPF citizenship'))).toEqual([
      'citizen=Malaysian citizen',
      'pr=Permanent resident (PR)',
      'non_citizen=Non-citizen (foreign worker)',
    ]);
  });

  it('an unset or unrecognised value DISPLAYS the column default without being written anywhere', () => {
    // Displayed, not written: completeEmployeeDraft creates the Malaysian statutory row only when some
    // statutory field is non-blank (hasAnyStatutory), so a default written into the draft merely because
    // the field was rendered would conjure a statutory row for every hire that has none today. Rendering
    // must therefore be silent — not one patch until HR actually picks something.
    const patches: unknown[] = [];
    const { unmount } = wrap(
      <EpfRegistrationFields
        mode="controlled"
        epfNumber=""
        epfCitizenship=""
        onChange={(p) => patches.push(p)}
      />,
    );
    expect(screen.getByLabelText('EPF citizenship')).toHaveValue('citizen');
    expect(patches).toEqual([]);
    unmount();

    // A legacy / half-written draft value falls back the same way rather than leaving the select showing an
    // option it is not actually set to.
    wrap(
      <EpfRegistrationFields
        mode="controlled"
        epfNumber=""
        epfCitizenship="alien"
        onChange={(p) => patches.push(p)}
      />,
    );
    expect(screen.getByLabelText('EPF citizenship')).toHaveValue('citizen');
    expect(patches).toEqual([]);
  });

  it('form mode posts the named values setStatutoryAction reads, and passes NO handler', () => {
    const { container } = wrap(
      <EpfRegistrationFields mode="form" epfNumber="123456789" epfCitizenship="non_citizen" />,
    );
    expect(container.querySelector('input')!.getAttribute('name')).toBe('epfNumber');
    expect(container.querySelector('input')!).toHaveValue('123456789');
    const select = container.querySelector('select')!;
    expect(select.getAttribute('name')).toBe('epfCitizenship');
    expect(select).toHaveValue('non_citizen');
  });

  it('controlled mode reports each change as a patch the draft can merge', async () => {
    const patches: unknown[] = [];
    wrap(
      <EpfRegistrationFields
        mode="controlled"
        epfNumber=""
        epfCitizenship="citizen"
        onChange={(p) => patches.push(p)}
      />,
    );
    await userEvent.type(screen.getByLabelText('EPF number'), '9');
    await userEvent.selectOptions(screen.getByLabelText('EPF citizenship'), 'pr');
    // One key per field, so the wizard's `set('statutory', patch)` merges without touching the other.
    expect(patches).toEqual([{ epfNumber: '9' }, { epfCitizenship: 'pr' }]);
  });
});

// ── group 5 — employee bank details ───────────────────────────────────────────────────────────────
describe('group 5 — the two screens offer the SAME bank catalog', () => {
  it('renders an identical surface in form mode (Personnel card) and controlled mode (wizard)', () => {
    const personnel = wrap(<BankAccountFields mode="form" bankName="CIMB Bank" bankAccountNo="1234567890" />);
    const asPersonnel = surfaceOf(personnel.container);
    personnel.unmount();

    const wizard = wrap(
      <BankAccountFields
        mode="controlled"
        bankName="CIMB Bank"
        bankAccountNo="1234567890"
        onChange={() => {}}
      />,
    );
    expect(surfaceOf(wizard.container)).toEqual(asPersonnel);
  });

  it('the wizard picks from the catalog instead of accepting free text', () => {
    // The whole point of the group: the Personnel card has been a catalog select since ef720d3a and the
    // wizard was a bare input, so a hire could be created with a bank name no BNM code can be derived from.
    const { container } = wrap(
      <BankAccountFields mode="controlled" bankName="" bankAccountNo="" onChange={() => {}} />,
    );
    // 9d152a92 — 29 banks, so the catalog opens with a search box; each row's name IS the canonical value.
    const bank = screen.getByLabelText('Bank');
    expect(isSearchableChoice(bank), 'the bank catalog: the searchable picker').toBe(true);
    const names = choiceLabels(bank);
    expect(names[0]).toBe(messages.people.detail.bankSelectPlaceholder); // the placeholder
    expect(names).toContain('Maybank');
    expect(names).toContain('CIMB Bank');
    expect(names).toContain('Public Bank');
    expect(names.length).toBe(30); // placeholder + the 29 BNM canonical names
    // Only ONE free-text box remains, and it is the account number (the picker's own search box exists only
    // while its list is open, and searches the catalog rather than accepting a name).
    const inputs = [...container.querySelectorAll('input')].filter((input) => !input.closest('[data-enter-owner="combobox"]'));
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toBe(screen.getByLabelText('Bank account'));
  });

  it('a hand-typed bank name from an older draft is preserved as its own option, not rewritten', () => {
    // A screen that merely renders a stored value must never drop it — and a wizard draft saved before this
    // change can hold anything HR typed.
    const { container } = wrap(
      <BankAccountFields mode="controlled" bankName="may bank" bankAccountNo="" onChange={() => {}} />,
    );
    // The draft's picker is unnamed (it posts nothing itself): the kept value is the row it shows, right under
    // the placeholder, and it is not counted among the catalog's choices.
    const bank = screen.getByLabelText('Bank');
    expect(choiceControl(bank).textContent).toBe('may bank');
    expect(choiceLabels(bank).slice(0, 2)).toEqual([messages.people.detail.bankSelectPlaceholder, 'may bank']);
    expect(choiceLabels(bank)).toHaveLength(31);
  });

  it('form mode posts the named values setBankAction reads; controlled mode reports patches', async () => {
    const { container, unmount } = wrap(
      <BankAccountFields mode="form" bankName="Maybank" bankAccountNo="55667788" />,
    );
    expect([...container.querySelectorAll('input[name]')].map((input) => input.getAttribute('name'))).toEqual(['bankName', 'bankAccountNo']);
    expect(choiceValue('bankName', container)).toBe('Maybank');
    expect(container.querySelector('input[name="bankAccountNo"]')!).toHaveValue('55667788');
    unmount();

    const patches: unknown[] = [];
    wrap(
      <BankAccountFields
        mode="controlled"
        bankName=""
        bankAccountNo=""
        onChange={(p) => patches.push(p)}
      />,
    );
    await act(async () => { pickOption(screen.getByLabelText('Bank'), 'Public Bank'); });
    await userEvent.type(screen.getByLabelText('Bank account'), '7');
    expect(patches).toEqual([{ bankName: 'Public Bank' }, { bankAccountNo: '7' }]);
  });
});

// ── group 8 — Identity (Nationality + Identity No) ────────────────────────────────────────────────
describe('group 8 — the two screens ask the SAME identity questions, gated the same way', () => {
  // 9d152a92 — the real catalog is the full demonym set, so these fixtures use 5 or more nationalities and the
  // picker is the searchable one; FEW (under 5) is the plain select, checked in its own case below.
  const NATIONALITIES = [
    { value: 'Malaysian', label: 'Malaysian' },
    { value: 'Singaporean', label: 'Singaporean' },
    { value: 'Indonesian', label: 'Indonesian' },
    { value: 'Thai', label: 'Thai' },
    { value: 'Bruneian', label: 'Bruneian' },
  ];
  const FEW = NATIONALITIES.slice(0, 2);
  /** The visible captions + the visible current selection — what an HR administrator actually reads. A
   *  plain surfaceOf() comparison cannot serve here: form mode ALSO renders the hidden input that posts,
   *  and controlled mode deliberately renders none, which is the one difference that must exist. */
  const visibleOf = (container: HTMLElement) =>
    [...container.querySelectorAll('label')].map((l) => {
      const caption = l.querySelector('span')?.textContent ?? '';
      const button = l.querySelector('button');
      if (button) return `${caption}: [${button.textContent}]`;
      const input = l.querySelector('input');
      return `${caption}: <input ${input?.getAttribute('type') ?? 'text'} placeholder=${input?.getAttribute('placeholder')}>`;
    });

  it('renders an identical visible surface in form mode (Personnel) and controlled mode (wizard)', () => {
    const personnel = wrap(
      <>
        <NationalityPicker mode="form" name="nationality" value="Malaysian" options={NATIONALITIES} />
        <IdentityNumberField
          mode="form"
          nationality="Malaysian"
          icNumber="900101015555"
          dobInputId="profile-dob-input"
        />
      </>,
    );
    const asPersonnel = visibleOf(personnel.container);
    expect(asPersonnel).toEqual(['Nationality: [Malaysian]', 'Identity No (NRIC)*: <input text placeholder=900101011234>']);
    personnel.unmount();

    const wizard = wrap(
      <>
        <NationalityPicker mode="controlled" value="Malaysian" options={NATIONALITIES} onChange={() => {}} />
        <IdentityNumberField
          mode="controlled"
          nationality="Malaysian"
          icNumber="900101015555"
          onChange={() => {}}
        />
      </>,
    );
    expect(visibleOf(wizard.container)).toEqual(asPersonnel);
    // And the hint under the field is the same sentence on both screens — it says where the number is
    // used (SOCSO/EIS and EPF default), which is exactly what group 8 made true of the wizard as well.
    expect(wizard.container.querySelector('p')!.textContent).toContain('MyKad');
  });

  it('the NRIC field DISAPPEARS for a non-local nationality — identically on both screens', () => {
    // Item 357faecf's rule. Rendering nothing (rather than disabling) is what keeps a stored ic_number
    // untouched on Personnel, and on the wizard it keeps a passport number out of an IC-validated field.
    for (const props of [
      { mode: 'form', icNumber: '900101015555', dobInputId: 'x' } as const,
      { mode: 'controlled', icNumber: '900101015555', onChange: () => {} } as const,
    ]) {
      const { container, unmount } = wrap(<IdentityNumberField {...props} nationality="Singaporean" />);
      expect(container.querySelectorAll('input')).toHaveLength(0);
      expect(container.textContent).toBe('');
      unmount();
    }
    // …and it comes back the moment the nationality is corrected, with the stored value intact.
    const { container } = wrap(
      <IdentityNumberField mode="form" nationality="Malaysian" icNumber="900101015555" dobInputId="x" />,
    );
    expect(container.querySelector('input')).toHaveValue('900101015555');
  });

  it('an unset nationality hides the NRIC too — which is what every wizard hire used to be', () => {
    // isLocalNationality(null) is false. Before group 8 the wizard never wrote person.nationality, so a
    // hire it created landed in exactly this state and the Personnel screen hid the Identity No card.
    for (const n of [undefined, null, '']) {
      const { container, unmount } = wrap(
        <IdentityNumberField mode="form" nationality={n} icNumber="900101015555" dobInputId="x" />,
      );
      expect(container.textContent, String(n)).toBe('');
      unmount();
    }
  });

  it('form mode posts the named fields the two server actions read; controlled mode posts nothing', async () => {
    const personnel = wrap(
      <>
        <NationalityPicker mode="form" name="nationality" value="Malaysian" options={NATIONALITIES} />
        <IdentityNumberField mode="form" nationality="Malaysian" icNumber="900101015555" dobInputId="x" />
      </>,
    );
    const named = [...personnel.container.querySelectorAll('input[name]')].map((i) => i.getAttribute('name'));
    expect(named).toEqual(['nationality', 'icNumber']);
    personnel.unmount();

    const picked: string[] = [];
    const typed: string[] = [];
    const wizard = wrap(
      <>
        <NationalityPicker
          mode="controlled"
          value="Malaysian"
          options={NATIONALITIES}
          onChange={(v) => picked.push(v)}
        />
        <IdentityNumberField
          mode="controlled"
          nationality="Malaysian"
          icNumber=""
          onChange={(v) => typed.push(v)}
        />
      </>,
    );
    // NO named input at all — the wizard submits its draft as JSON, and a guard that greps for
    // name="nationality" must never be able to conclude that this copy posts (the r159 lesson).
    expect(wizard.container.querySelectorAll('input[name]')).toHaveLength(0);

    // The Combobox's trigger takes its accessible name from the shared group's own Field caption — which
    // is itself worth pinning: the wizard used to label this control nothing at all, because it had none.
    await userEvent.click(screen.getByRole('button', { name: 'Nationality' }));
    await userEvent.click(screen.getByRole('option', { name: 'Singaporean' }));
    expect(picked).toEqual(['Singaporean']);
    await userEvent.type(screen.getByLabelText('Identity No (NRIC)'), '9');
    expect(typed).toEqual(['9']);
  });

  it('9d152a92: under five nationalities both screens show the same plain select, posted only by Personnel', async () => {
    const personnel = wrap(<NationalityPicker mode="form" name="nationality" value="Malaysian" options={FEW} />);
    const posted = personnel.container.querySelector('select[name="nationality"]') as HTMLSelectElement;
    expect(isSearchableChoice(posted)).toBe(false);
    expect(posted).toHaveValue('Malaysian');
    const asPersonnel = surfaceOf(personnel.container);
    expect(asPersonnel).toEqual(['Nationality: [=Not set | Malaysian=Malaysian | Singaporean=Singaporean]']);
    personnel.unmount();

    const picked: string[] = [];
    const wizard = wrap(<NationalityPicker mode="controlled" value="Malaysian" options={FEW} onChange={(v) => picked.push(v)} />);
    expect(surfaceOf(wizard.container)).toEqual(asPersonnel);
    expect(wizard.container.querySelectorAll('[name]')).toHaveLength(0);
    await userEvent.selectOptions(screen.getByLabelText('Nationality'), 'Singaporean');
    expect(picked).toEqual(['Singaporean']);
  });
});

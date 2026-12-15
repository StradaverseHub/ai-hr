/**
 * 9d152a92 — FormData parity for the employee record's main tabs after the 5-choice dropdown change.
 *
 * Moving a dropdown from a native <select> to the searchable picker must not change one byte of what a Save
 * posts: the same field names, one value per name, the stored value (catalogue or legacy) posted back
 * untouched, and an empty field posted as ''. The server actions read FormData by these names, so this is the
 * contract the tab saves depend on. The record page itself is an async server component; what it renders for
 * these fields is the shared form-mode groups below, rendered here exactly as page.tsx renders them, for the
 * Profile tab (personal details, nationality, both addresses), the Bank & Statutory tab (bank) and the
 * Payroll tab (payroll policy, salary currency).
 *
 * Each case is pinned against literal expected entries (not against the components' own helpers), so a
 * renamed field, a second posted value, a dropped legacy value or a blank that posts something else fails
 * here. Which mode each select is in is asserted separately, so the file proves both sides of the threshold.
 * Fixtures are fictional.
 */
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { PersonDetailsFields } from '../components/person-details-fields';
import { NationalityPicker } from '../components/identity-fields';
import { AddressBlockFields, type AddressBlockValue } from '../components/address-fields';
import { BankAccountFields } from '../components/bank-account-fields';
import { PayrollPolicyField } from '../components/payroll-policy-field';
import { CurrencySelect } from '../components/currency-select';
import { isSearchableChoice } from './helpers/choice-select';

const choices = (labels: string[]) => labels.map((label) => ({ value: label, label }));
const NATIONALITIES = choices(['Malaysian', 'Fictionalian', 'Exemplarian', 'Placeholderish', 'Samplese', 'Mockish']);
const STATES = choices(['Fictional State A', 'Fictional State B', 'Fictional State C', 'Fictional State D', 'Fictional State E', 'Fictional State F']);
const COUNTRIES_FEW = choices(['Malaysia', 'Fictional Country B', 'Fictional Country C']);
const POLICIES_MANY = ['One', 'Two', 'Three', 'Four', 'Five'].map((name, index) => ({ id: `policy-${index + 1}`, name: `Fictional ${name}-weekly` }));
const POLICIES_FEW = POLICIES_MANY.slice(0, 2);

type EmployeeFixture = {
  gender: string | null; marital: string | null; nationality: string | null;
  permanent: AddressBlockValue; correspondence: AddressBlockValue;
  bankName: string | null; bankAccountNo: string | null; policyId: string | null; currency: string | null;
  policies: typeof POLICIES_MANY;
};

/** The record's tab groups, in page order, as page.tsx renders them in form mode. */
function renderRecord(record: EmployeeFixture) {
  const view = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <form>
        <PersonDetailsFields mode="form" gender={record.gender} maritalStatus={record.marital} />
        <NationalityPicker mode="form" name="nationality" value={record.nationality} options={NATIONALITIES} />
        <AddressBlockFields mode="form" side="perm" value={record.permanent} stateOptions={STATES} countryOptions={COUNTRIES_FEW} />
        <AddressBlockFields mode="form" side="corr" value={record.correspondence} stateOptions={STATES} countryOptions={COUNTRIES_FEW} />
        <BankAccountFields mode="form" bankName={record.bankName} bankAccountNo={record.bankAccountNo} />
        <PayrollPolicyField mode="form" defaultValue={record.policyId} policies={record.policies} />
        <CurrencySelect name="currency" value={record.currency} />
      </form>
    </NextIntlClientProvider>,
  );
  return view.container.querySelector('form')!;
}

const NAMES = [
  'gender', 'maritalStatus', 'nationality',
  'permanentAddressLine1', 'permanentAddressLine2', 'permanentAddressLine3', 'permanentPostcode', 'permanentCity', 'permanentState', 'permanentCountry',
  'correspondenceAddressLine1', 'correspondenceAddressLine2', 'correspondenceAddressLine3', 'correspondencePostcode', 'correspondenceCity', 'correspondenceState', 'correspondenceCountry',
  'bankName', 'bankAccountNo', 'policyId', 'currency',
];

const blankAddress = { permanentAddressLine1: '', permanentAddressLine2: '', permanentAddressLine3: '', permanentPostcode: '', permanentCity: '', correspondenceAddressLine1: '', correspondenceAddressLine2: '', correspondenceAddressLine3: '', correspondencePostcode: '', correspondenceCity: '' };

const CASES: [string, EmployeeFixture, Record<string, string>][] = [
    [
      'stored catalogue values',
      { gender: 'female', marital: 'married', nationality: 'Exemplarian', permanent: { addressLine1: '1 Fictional Road', state: 'Fictional State E', country: 'Fictional Country C' }, correspondence: { state: 'Fictional State A', country: 'Malaysia' }, bankName: 'CIMB Bank', bankAccountNo: '000111222333', policyId: 'policy-4', currency: 'MYR', policies: POLICIES_MANY },
      { ...blankAddress, permanentAddressLine1: '1 Fictional Road', gender: 'female', maritalStatus: 'married', nationality: 'Exemplarian', permanentState: 'Fictional State E', permanentCountry: 'Fictional Country C', correspondenceState: 'Fictional State A', correspondenceCountry: 'Malaysia', bankName: 'CIMB Bank', bankAccountNo: '000111222333', policyId: 'policy-4', currency: 'MYR' },
    ],
    [
      'legacy values kept so a save never blanks them',
      { gender: 'male', marital: null, nationality: 'Retired Fictional Nationality', permanent: { state: 'Retired Fictional State', country: 'Retired Fictional Country' }, correspondence: {}, bankName: 'Fictional Retired Credit Union', bankAccountNo: '42', policyId: 'policy-2', currency: 'ZZZ', policies: POLICIES_FEW },
      { ...blankAddress, gender: 'male', maritalStatus: '', nationality: 'Retired Fictional Nationality', permanentState: 'Retired Fictional State', permanentCountry: 'Retired Fictional Country', correspondenceState: '', correspondenceCountry: '', bankName: 'Fictional Retired Credit Union', bankAccountNo: '42', policyId: 'policy-2', currency: 'ZZZ' },
    ],
    [
      'an empty record',
      { gender: null, marital: null, nationality: null, permanent: {}, correspondence: {}, bankName: null, bankAccountNo: null, policyId: null, currency: null, policies: POLICIES_MANY },
      { ...blankAddress, gender: '', maritalStatus: '', nationality: '', permanentState: '', permanentCountry: '', correspondenceState: '', correspondenceCountry: '', bankName: '', bankAccountNo: '', policyId: '', currency: '' },
    ],
];

describe('employee record tabs post the same FormData whichever mode a dropdown is in', () => {
  it.each(CASES)('%s', (_name, record, expected) => {
    const form = renderRecord(record);
    const data = new FormData(form);
    // Exactly the record's field names, in page order, each once.
    expect([...data.keys()]).toEqual(NAMES);
    expect(Object.fromEntries(NAMES.map((name) => [name, data.getAll(name)]))).toEqual(Object.fromEntries(NAMES.map((name) => [name, [expected[name]]])));
  });

  it('covers both sides of the 5-choice rule', () => {
    const many = renderRecord({ gender: null, marital: null, nationality: null, permanent: {}, correspondence: {}, bankName: null, bankAccountNo: null, policyId: null, currency: null, policies: POLICIES_MANY });
    const searchable = Object.fromEntries(['gender', 'maritalStatus', 'nationality', 'permanentState', 'permanentCountry', 'bankName', 'policyId', 'currency'].map((name) => [name, isSearchableChoice(name, many)]));
    expect(searchable).toEqual({
      gender: false, // 3 genders
      maritalStatus: true, // 6 statuses; the "Not set" row does not count
      nationality: true, // 6 fixture nationalities
      permanentState: true, // 6 fixture states
      permanentCountry: false, // 3 fixture countries
      bankName: true, // the bank catalogue
      policyId: true, // 5 assignable policies
      currency: true, // the ISO currency master
    });
  });

  it('a payroll policy list under 5 stays the plain select and posts the same value', () => {
    const form = renderRecord({ gender: null, marital: null, nationality: null, permanent: {}, correspondence: {}, bankName: null, bankAccountNo: null, policyId: 'policy-1', currency: null, policies: POLICIES_FEW });
    expect(isSearchableChoice('policyId', form)).toBe(false);
    expect(new FormData(form).getAll('policyId')).toEqual(['policy-1']);
  });
});

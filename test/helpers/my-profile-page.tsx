/** Board 07c1e459 — browser tests only: My Profile of an invented employee. The page function of app/me/page.tsx runs for real;
 * what its reads would answer is given here, and the test file puts these answers in place of the reads (vi.mock has to stand in
 * the test itself). Every name and number is invented. */
import type { ReactNode } from 'react';
import { page, server } from 'vitest/browser';
import { act, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { EssWorkspace } from '../../core/profile-edit';
import type { readOwnProfileFacts } from '../../core/profile-view';
import { essEditableFields, essVisibleFields } from '../../lib/personnel-ess-contract';
import type { EssScalar } from '../../lib/personnel-ess-model';

export const EMPLOYMENT = '00000000-0000-4000-8000-0000000007c1';
export const PERSON = '00000000-0000-4000-8000-0000000007c2';
export const DEPENDANT = '00000000-0000-4000-8000-0000000007c3';
export const REQUEST = '00000000-0000-4000-8000-0000000007c4';

/** What HR has recorded; every other field of the page is recorded as empty. */
export const RECORDED: Record<string, EssScalar> = {
  'profile.personal_details.employeecode': 'CH-0142', 'profile.personal_details.fullname': 'Aisyah Contoh', 'profile.personal_details.preferredname': 'Aisyah',
  'profile.personal_details.dateofbirth': '1994-03-14', 'profile.personal_details.age': 32, 'profile.personal_details.gender': 'female', 'profile.personal_details.maritalstatus': 'single', 'profile.personal_details.status': 'active',
  'profile.identity_and_passport.icnumber': '•••• 5521', 'profile.identity_and_passport.passportnumber': '•••• 9034', 'profile.identity_and_passport.passportexpirydate': '2030-06-30',
  'profile.contact_and_permanent_address.primaryemail': 'aisyah@contoh.example', 'profile.contact_and_permanent_address.phone': '+60 12-000 1234',
  'profile.contact_and_permanent_address.permanentaddressline1': '12 Jalan Contoh, a street whose name is longer than one line of the field on a phone is wide',
  'bank_statutory.bank_information.bankname': 'Maybank', 'bank_statutory.bank_information.bankaccountno': '•••• 5521',
  'bank_statutory.bank_information.enablecustomholdername': true, 'bank_statutory.bank_information.customholdername': 'Aisyah Contoh', 'bank_statutory.bank_information.enablecustomholderid': false,
  'bank_statutory.epf_contribution.epfnumber': '10000001', 'bank_statutory.income_tax_pcb.taxnumber': 'IG 00000000001',
};
const CHILD: Record<string, EssScalar> = {
  'family.family_and_dependents.relationship': 'child', 'family.family_and_dependents.fullname': 'Danish Contoh', 'family.family_and_dependents.gender': 'male', 'family.family_and_dependents.dateofbirth': '2020-05-02',
  'family.family_and_dependents.age': 6, 'family.family_and_dependents.icorpassport': '•••• 0077',
};
const blank = (many: boolean) => Object.fromEntries(essVisibleFields().filter((field) => (field.grain === 'many') === many).map((field) => [field.id, null as EssScalar]));
const proofs = (values: Record<string, EssScalar>) => Object.fromEntries(Object.keys(values).map((id) => [id, `proof of ${id}`]));

export function profileWorkspace(over: Partial<EssWorkspace> = {}): EssWorkspace {
  const values = { ...blank(false), ...RECORDED };
  const child = { ...Object.fromEntries(essVisibleFields().filter((field) => field.owner === 'dependent').map((field) => [field.id, null as EssScalar])), ...CHILD };
  return {
    employmentId: EMPLOYMENT, personId: PERSON, country: 'MY', values, baselines: proofs(values),
    registers: [{ kind: 'dependent', id: DEPENDANT, primary: false, values: child, baselines: proofs(child) }],
    editable: essEditableFields().map((field) => field.id), legacyPrimaryEditable: [], addressReview: false, legacyAddress: {}, statutoryAvailable: true, ...over,
  };
}
export function profileFacts(over: Partial<Awaited<ReturnType<typeof readOwnProfileFacts>>> = {}): Awaited<ReturnType<typeof readOwnProfileFacts>> {
  const service = { years: 4, months: 2, days: 10 };
  return {
    values: {}, records: [], choices: { 'profile.personal_details.religion': [{ value: 'islam', label: 'Islam' }, { value: 'buddhism', label: 'Buddhism' }] }, service: { group: service, company: service },
    header: { name: 'Aisyah Contoh', employeeCode: 'CH-0142', company: 'Contoh Holdings Sdn Bhd', department: 'Finance', position: 'Accounts Executive', superior: 'Daniel Contoh', status: 'active', photo: false, service },
    modules: { payroll: true, leave: true, attendance: true }, ...over,
  };
}
/** The parts of app/me/record.ts that the page draws itself: the current pay on the Payroll tab, and the start date. */
export const profileRecord = {
  employmentId: EMPLOYMENT, personId: PERSON,
  employment: { company: 'Contoh Holdings Sdn Bhd', hiredOn: '2022-10-18' },
  compensation: { basicSalary: '4200', currency: 'MYR', validFrom: '2026-01-01', payMode: 'monthly', paymentTerm: 'monthly', rateAmount: null },
};
/** Two payslips HR has released. My Profile must not list them; Documents names the year of assessment they belong to. */
export const releasedPayslips = ['2026-08', '2026-09'].map((payPeriod, i) => ({
  id: `slip-${i}`, employmentId: EMPLOYMENT, payPeriod, company: 'Contoh Holdings Sdn Bhd', gross: '4200', deductions: '511.35', net: '3688.65', status: 'closed', released: true, runType: 'regular', runSeq: 1,
}));

export type Look = { width: number; theme?: 'atelier' | 'classic' | 'monolith'; dark?: boolean; locale: string; messages: unknown };
/** The page column with the shell's own margins: the whole screen on a phone, the room beside `menu` on a desktop. */
export async function mountProfile(node: ReactNode, look: Look, menu?: ReactNode): Promise<HTMLElement> {
  const phone = look.width < 768, room = phone ? look.width : look.width - 248;
  await page.viewport(look.width, 900);
  document.documentElement.setAttribute('data-ui-theme', look.theme ?? 'atelier');
  document.documentElement.classList.toggle('dark', !!look.dark);
  document.body.style.margin = '0';
  await act(async () => {
    render(
      <NextIntlClientProvider locale={look.locale} timeZone="Asia/Kuala_Lumpur" messages={look.messages as never} onError={(error) => { throw error; }}>
        <div data-testid="shell" className="flex bg-background text-foreground" style={{ width: look.width }}>
          {menu}
          <main data-testid="main" style={{ boxSizing: 'border-box', width: menu && !phone ? undefined : room, flex: menu && !phone ? '1 1 0' : undefined, minWidth: 0, padding: phone ? '16px' : '24px 32px' }}>{node}</main>
        </div>
      </NextIntlClientProvider>,
    );
  });
  return screen.getByTestId('main');
}
export function clearLook() {
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.classList.remove('dark');
  document.body.style.margin = '';
}
/** Prints a picture into the log as text, for whoever reviews the change (Chromium's only: once is enough). The test window is
 * drawn smaller when it is taller than the real one, so a long page is printed as screens of its own size, one below the other,
 * `most` at the most. A window over the page is printed as it is. */
export async function printPicture(tag: string, name: string, element: HTMLElement, most = 2) {
  const frame = element.closest<HTMLElement>('[data-testid="shell"]'), clip = frame?.parentElement, screen = Math.max(720, Math.round(window.innerWidth * 9 / 16));
  const print = async (called: string, shown: HTMLElement) => {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const picture = await page.screenshot({ element: shown, path: `../.vitest-attachments/07c1e459-${called}.png`, animations: 'disabled', scale: 'css', base64: true });
    if (server.browser === 'chromium') console.info(`${tag} ` + JSON.stringify({ name: called, png: picture.base64 }));
  };
  await page.viewport(window.innerWidth, screen);
  window.scrollTo(0, 0);
  if (!frame || !clip) return print(name, element);
  const { width, height } = element.getBoundingClientRect(), parts = Math.min(most, Math.ceil(height / screen));
  Object.assign(clip.style, { width: `${width}px`, height: `${screen}px`, overflow: 'hidden' });
  for (let part = 0; part < parts; part++) {
    frame.style.marginTop = `${-part * screen}px`;
    await print(parts > 1 ? `${name}-${part + 1}-of-${parts}` : name, clip);
  }
  frame.style.marginTop = '';
  Object.assign(clip.style, { width: '', height: '', overflow: '' });
}

/**
 * Board f9b437f4 revision 3 — the SOCSO & EIS card, rendered (Personnel's form mode and the Create Employee wizard's
 * controlled mode), for a foreign worker, a Permanent Resident, a Malaysian and a blank Nationality, in English and
 * Malay, from the real catalogues.
 *
 *  - The "Malaysian Permanent Resident" tick shows only while the Nationality is filled in and not Malaysian.
 *  - One "Auto: ..." line under each category while it is on Auto, from the same pack leaf the payroll reads.
 *  - "Date first registered with PERKESO" shows only for a non-Malaysian (it decides nothing for anyone else).
 *  - Without `autoExplain` (the reviewed AI statutory panel's shape) the card is exactly what it was.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import { SocsoEisFields } from '../components/socso-eis-fields';

type Messages = typeof en;
const AS_OF = '2026-12-15';
// Born 1 June 1990; first registered with PERKESO on 1 August 2019 (aged 29); Group Join Date 1 January 2020.
const PERSON = { dateOfBirth: '1990-06-01', groupJoinDate: '2020-01-01', asOf: AS_OF };

function form(nationality: string | null, over: { perkesoFirstRegisteredOn?: string | null; socsoEisPermanentResident?: boolean; socsoCategory?: string } = {},
  messages: Messages = en, locale = 'en', explain: typeof PERSON | null = PERSON) {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <form data-testid="card">
        <SocsoEisFields
          mode="form"
          defaults={{ socsoNumber: null, socsoCategory: over.socsoCategory ?? 'auto', eisCategory: 'auto',
            perkesoFirstRegisteredOn: over.perkesoFirstRegisteredOn ?? null, socsoEisPermanentResident: over.socsoEisPermanentResident ?? false }}
          perkesoFirstRegistered
          icNumber={null}
          nationality={nationality}
          country="MY"
          autoExplain={explain ?? undefined}
        />
      </form>
    </NextIntlClientProvider>,
  );
}
const socsoLine = () => screen.queryByTestId('socso-auto-line')?.textContent ?? null;
const eisLine = () => screen.queryByTestId('eis-auto-line')?.textContent ?? null;
const prTick = () => screen.queryByRole('checkbox', { name: 'Malaysian Permanent Resident' });
const perkesoDate = () => document.querySelector('input[name="perkesoFirstRegisteredOn"]');
const posted = () => Object.fromEntries(new FormData(screen.getByTestId('card') as HTMLFormElement).entries());

describe('a non-Malaysian (Singaporean): foreign-worker rules, the tick and the PERKESO date are offered', () => {
  it('says what Auto does, exactly as the mockup words it, and offers the tick and the date', () => {
    form('Singaporean', { perkesoFirstRegisteredOn: '2019-08-01' });
    expect(socsoLine()).toBe('Auto: Non-Malaysian (Nationality: Singaporean). First Category: registered with PERKESO at 29.');
    expect(eisLine()).toBe('Auto: Non-Malaysian (Nationality: Singaporean). EIS not applicable.');
    expect(prTick()).not.toBeNull();
    expect(prTick()).not.toBeChecked();
    expect(screen.getByText(en.people.detail.socsoEisPermanentResidentHint)).toBeInTheDocument();
    expect(perkesoDate()).not.toBeNull();
    // Shown means posted: the marker tells the save the tick was on the form (unticked ⇒ clear it).
    expect(posted()).toMatchObject({ socsoEisPermanentResident__present: '1', perkesoFirstRegisteredOn: '2019-08-01' });
    expect('socsoEisPermanentResident' in posted()).toBe(false);
  });

  it('with no PERKESO date the estimate from the Group Join Date is named; a date typed on screen moves the line', () => {
    form('Singaporean');
    expect(socsoLine()).toBe('Auto: Non-Malaysian (Nationality: Singaporean). First Category: aged 29 on the Group Join Date (PERKESO date not recorded).');
    fireEvent.change(perkesoDate()!, { target: { value: '2025-07-01' } });
    expect(socsoLine()).toBe('Auto: Non-Malaysian (Nationality: Singaporean). First Category: registered with PERKESO at 35.');
  });

  it('a first registration at 55 or more is the Second Category; so is 60 or over, whatever the entry age', () => {
    // Born 1 June 1968, registered 1 August 2023 (aged 55), 58 today.
    form('Indonesian', { perkesoFirstRegisteredOn: '2023-08-01' }, en, 'en', { ...PERSON, dateOfBirth: '1968-06-01' });
    expect(socsoLine()).toBe('Auto: Non-Malaysian (Nationality: Indonesian). Second Category: registered with PERKESO at 55.');
    // Born 1 January 1962 (64 today), registered at 57.
    form('Indonesian', { perkesoFirstRegisteredOn: '2019-08-01' }, en, 'en', { ...PERSON, dateOfBirth: '1962-01-01' });
    expect(screen.getAllByTestId('socso-auto-line')[1].textContent).toBe('Auto: Non-Malaysian (Nationality: Indonesian). Second Category: aged 60 or over.');
  });

  it('in Malay, from the Malay catalogue', () => {
    form('Singaporean', { perkesoFirstRegisteredOn: '2019-08-01' }, ms as unknown as Messages, 'ms');
    expect(socsoLine()).toBe('Auto: Bukan warga Malaysia (Kewarganegaraan: Singaporean). Kategori Pertama: berdaftar dengan PERKESO pada umur 29 tahun.');
    expect(eisLine()).toBe('Auto: Bukan warga Malaysia (Kewarganegaraan: Singaporean). SIP tidak terpakai.');
    expect(screen.getByRole('checkbox', { name: 'Pemastautin Tetap Malaysia' })).toBeInTheDocument();
  });
});

describe('a Permanent Resident: ticked, SOCSO and EIS are calculated as for a Malaysian', () => {
  it('a stored tick reads Permanent Resident, EIS applies, and the PERKESO date is not asked', () => {
    form('Singaporean', { socsoEisPermanentResident: true });
    expect(prTick()).toBeChecked();
    expect(socsoLine()).toBe('Auto: Permanent Resident. First Category.');
    expect(eisLine()).toBe('Auto: Permanent Resident. EIS applies.');
    expect(perkesoDate()).toBeNull();
    expect(posted()).toMatchObject({ socsoEisPermanentResident: 'on', socsoEisPermanentResident__present: '1' });
  });

  it('ticking and unticking on screen moves the lines and the PERKESO date with it', () => {
    form('Singaporean', { perkesoFirstRegisteredOn: '2019-08-01' });
    fireEvent.click(prTick()!);
    expect(eisLine()).toBe('Auto: Permanent Resident. EIS applies.');
    expect(perkesoDate()).toBeNull();
    fireEvent.click(prTick()!);
    expect(eisLine()).toBe('Auto: Non-Malaysian (Nationality: Singaporean). EIS not applicable.');
    expect(perkesoDate()).not.toBeNull();
  });
});

describe('a Malaysian, and a blank Nationality', () => {
  it('Malaysian: calculated as today; no tick, no PERKESO date, nothing posted for either', () => {
    form('Malaysian', { perkesoFirstRegisteredOn: '2019-08-01' });
    expect(socsoLine()).toBe('Auto: Malaysian. First Category.');
    expect(eisLine()).toBe('Auto: Malaysian. EIS applies.');
    expect(prTick()).toBeNull();
    expect(perkesoDate()).toBeNull();
    // Not on the form ⇒ not posted ⇒ the save keeps whatever is stored.
    expect(Object.keys(posted()).filter((k) => /PermanentResident|perkeso/.test(k))).toEqual([]);
  });

  it('Malaysian aged 60 or more: Second Category and no EIS, as today', () => {
    form('Malaysian', {}, en, 'en', { ...PERSON, dateOfBirth: '1960-01-01' });
    expect(socsoLine()).toBe('Auto: Malaysian. Second Category: aged 60 or over.');
    expect(eisLine()).toBe('Auto: Malaysian. EIS not applicable: aged 60 or over.');
  });

  it('blank: calculated as Malaysian, and the line asks for the Nationality', () => {
    form(null, { socsoEisPermanentResident: true });
    const blank = 'Auto: Nationality not recorded, calculated as Malaysian. Add the Nationality in Profile.';
    expect(socsoLine()).toBe(blank);
    expect(eisLine()).toBe(blank);
    expect(prTick()).toBeNull();
    expect(perkesoDate()).toBeNull();
  });
});

describe('a manual category, and the callers that do not opt in', () => {
  it('a category chosen by hand has no Auto line', () => {
    form('Singaporean', { socsoCategory: 'second' });
    expect(socsoLine()).toBeNull();
    expect(eisLine()).toBe('Auto: Non-Malaysian (Nationality: Singaporean). EIS not applicable.');
    fireEvent.change(document.querySelector('select[name="socsoCategory"]')!, { target: { value: 'auto' } });
    expect(socsoLine()).not.toBeNull();
  });

  it('without autoExplain the card is what it was: no tick, no lines, the PERKESO date as asked', () => {
    form('Singaporean', {}, en, 'en', null);
    expect(prTick()).toBeNull();
    expect(socsoLine()).toBeNull();
    expect(eisLine()).toBeNull();
    expect(perkesoDate()).not.toBeNull();
  });

  it('the wizard (controlled) stores the tick as yes / no on the draft', () => {
    const onChange = vi.fn();
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <SocsoEisFields mode="controlled" value={{ socsoCategory: 'auto', eisCategory: 'auto', socsoEisPermanentResident: 'no' }}
          onChange={onChange} perkesoFirstRegistered nationality="Singaporean" country="MY" autoExplain={PERSON} />
      </NextIntlClientProvider>,
    );
    expect(eisLine()).toBe('Auto: Non-Malaysian (Nationality: Singaporean). EIS not applicable.');
    fireEvent.click(prTick()!);
    expect(onChange).toHaveBeenCalledWith({ socsoEisPermanentResident: 'yes' });
  });
});

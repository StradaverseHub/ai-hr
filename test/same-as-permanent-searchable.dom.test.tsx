/**
 * 9d152a92 — "Same as permanent address" on the employee record, on both sides of the 5-choice rule.
 *
 * The island (components/same-as-permanent-address.tsx) finds the State and Country fields by their DOM ids and
 * copies values between them. With fewer than 5 catalogue rows those are native selects, which it reads and
 * writes through `.value` and hears through input/change. With 5 or more they are the searchable picker, which
 * has no `.value`, fires no change event and posts through a hidden input React owns, so the island talks to it
 * through components/coordinated-choice-select.tsx instead. This file renders the real Profile-tab address
 * groups and the real island, and proves the same four behaviours in both modes by what the form POSTS:
 *
 *   1. ticking the box copies Permanent State/Country into Correspondence;
 *   2. while ticked, a Permanent pick follows into Correspondence;
 *   3. a Correspondence pick unticks the box (the two addresses may then differ);
 *   4. once unticked, a Permanent pick no longer moves Correspondence.
 *
 * The copy-provenance marker (`addressCopyVia`) is deliberately not asserted beyond "never an address value": the
 * island writes it through the DOM and React 19 re-applies the hidden input's `defaultValue` on the island's next
 * render, in either mode. That is unchanged by 9d152a92 and is reported to the coordinator separately.
 *
 * Fixtures are fictional catalogue rows. jsdom applies no CSS; this proves values and events, not layout.
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { AddressBlockFields } from '../components/address-fields';
import { SameAsPermanentAddress } from '../components/same-as-permanent-address';
import { choiceValue, isSearchableChoice, pickOption } from './helpers/choice-select';

const choices = (labels: string[]) => labels.map((label) => ({ value: label, label }));
const FEW = {
  states: choices(['Fictional State A', 'Fictional State B', 'Fictional State C', 'Fictional State D']),
  countries: choices(['Fictional Country A', 'Fictional Country B', 'Fictional Country C']),
};
const MANY = {
  states: choices(['Fictional State A', 'Fictional State B', 'Fictional State C', 'Fictional State D', 'Fictional State E', 'Fictional State F']),
  countries: choices(['Fictional Country A', 'Fictional Country B', 'Fictional Country C', 'Fictional Country D', 'Fictional Country E']),
};

function renderAddress(options: typeof FEW) {
  const view = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <form>
        <AddressBlockFields mode="form" side="perm" value={{ city: 'Fictional City', state: 'Fictional State B', country: 'Fictional Country A' }} stateOptions={options.states} countryOptions={options.countries} />
        <SameAsPermanentAddress label="Same as permanent address" viaInputName="addressCopyVia" />
        <AddressBlockFields mode="form" side="corr" value={{}} stateOptions={options.states} countryOptions={options.countries} />
      </form>
    </NextIntlClientProvider>,
  );
  const form = view.container.querySelector('form')!;
  const posted = () => {
    const data = new FormData(form);
    return {
      permanentState: data.getAll('permanentState'),
      permanentCountry: data.getAll('permanentCountry'),
      correspondenceState: data.getAll('correspondenceState'),
      correspondenceCountry: data.getAll('correspondenceCountry'),
      correspondenceCity: data.getAll('correspondenceCity'),
    };
  };
  return { form, posted };
}

describe('Same as permanent address follows the 5-choice rule', () => {
  it.each([
    ['fewer than 5 rows: native selects', FEW, false],
    ['5 or more rows: searchable pickers', MANY, true],
  ] as const)('%s', (_name, options, searchable) => {
    const { form, posted } = renderAddress(options);
    for (const name of ['permanentState', 'permanentCountry', 'correspondenceState', 'correspondenceCountry']) {
      expect(isSearchableChoice(name, form), name).toBe(searchable);
    }
    // The ids the island resolves are on the control a person focuses, in both modes.
    expect(document.getElementById('perm-state')).not.toBeNull();
    expect(document.getElementById('corr-country')).not.toBeNull();
    expect(posted()).toEqual({
      permanentState: ['Fictional State B'], permanentCountry: ['Fictional Country A'],
      correspondenceState: [''], correspondenceCountry: [''], correspondenceCity: [''],
    });
    const provenance = () => new FormData(form).getAll('addressCopyVia');
    expect(provenance()).toEqual(['']);

    const box = screen.getByRole('checkbox');
    fireEvent.click(box);
    expect(box).toBeChecked();
    expect(posted()).toEqual({
      permanentState: ['Fictional State B'], permanentCountry: ['Fictional Country A'],
      correspondenceState: ['Fictional State B'], correspondenceCountry: ['Fictional Country A'], correspondenceCity: ['Fictional City'],
    });

    // While ticked, a Permanent pick follows; the island's own copy must not untick the box.
    pickOption('permanentState', 'Fictional State D', form);
    expect(choiceValue('permanentState', form)).toBe('Fictional State D');
    expect(choiceValue('correspondenceState', form)).toBe('Fictional State D');
    expect(box).toBeChecked();
    pickOption('permanentCountry', 'Fictional Country C', form);
    expect(choiceValue('correspondenceCountry', form)).toBe('Fictional Country C');
    expect(box).toBeChecked();
    // PDPA: the provenance field carries an event marker at most, never an address value.
    expect(provenance().every((value) => value === '' || value === 'copy-permanent')).toBe(true);

    // A Correspondence pick is a person diverging: untick and keep their pick.
    pickOption('correspondenceState', 'Fictional State A', form);
    expect(box).not.toBeChecked();
    expect(posted()).toEqual({
      permanentState: ['Fictional State D'], permanentCountry: ['Fictional Country C'],
      correspondenceState: ['Fictional State A'], correspondenceCountry: ['Fictional Country C'], correspondenceCity: ['Fictional City'],
    });
    expect(provenance()).toEqual(['']);

    // Unticked, Permanent no longer drives Correspondence.
    pickOption('permanentState', 'Fictional State C', form);
    expect(choiceValue('correspondenceState', form)).toBe('Fictional State A');
    expect(choiceValue('permanentState', form)).toBe('Fictional State C');
  });
});

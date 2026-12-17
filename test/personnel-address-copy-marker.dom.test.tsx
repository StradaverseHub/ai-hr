/**
 * The "Same as permanent address" tick on the activated Personnel record must reach the server as
 * `addressCopyVia=copy-permanent` (components/same-as-permanent-address.tsx → setContactAddressAction /
 * saveProfileTabAction → updatePerson's `via` audit marker, 3a25f5ee).
 *
 * THE FAULT THIS PINS. The island used to write the hidden marker imperatively (`ref.current.value =`)
 * while rendering it with `defaultValue=""`. For a hidden input `.value` IS the value attribute, and the
 * re-render that `setChecked` schedules runs React's input update, which resets the default value to the
 * `defaultValue` prop — so the marker was wiped the moment the tick rendered, and every save went out
 * with `addressCopyVia=''`. Nothing failed: the server just never recorded HOW the copy happened.
 *
 * Rendered with the REAL shared address blocks (components/address-fields.tsx) and the real island inside
 * a `data-save-section` form, and read back both ways the page can submit: the browser's own FormData
 * (per-card form) and the Profile tab's consolidated payload (lib/tab-save-dom.ts buildTabPayload).
 * Fictional address values only.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import en from '../messages/en.json';
import { AddressBlockFields } from '../components/address-fields';
import { SameAsPermanentAddress } from '../components/same-as-permanent-address';
import { buildTabPayload, sectionFieldKey } from '../lib/tab-save-dom';

afterEach(cleanup);

const STATES = [
  { value: 'Selangor', label: 'Selangor' },
  { value: 'Penang', label: 'Penang' },
];
const COUNTRIES = [{ value: 'Malaysia', label: 'Malaysia' }];

const PERMANENT = {
  addressLine1: '12 Jalan Contoh',
  addressLine2: 'Taman Rekaan',
  addressLine3: '',
  postcode: '47000',
  city: 'Sungai Buloh',
  state: 'Selangor',
  country: 'Malaysia',
};

/** The Contact & Address card's address part as the RSC page lays it out: Permanent, the tick, Correspondence. */
function ContactCard({ note }: { note: string }) {
  return (
    <form data-save-section="contact" data-testid="contact" data-note={note}>
      <AddressBlockFields mode="form" side="perm" value={PERMANENT} stateOptions={STATES} countryOptions={COUNTRIES} />
      <SameAsPermanentAddress label="Same as permanent address" viaInputName="addressCopyVia" />
      <AddressBlockFields mode="form" side="corr" value={{}} stateOptions={STATES} countryOptions={COUNTRIES} />
    </form>
  );
}

/** A parent that can re-render the card on demand — the TabSaveScope re-renders around these forms. */
function Harness() {
  const [n, setN] = useState(0);
  return (
    <NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Kuala_Lumpur">
      <button type="button" onClick={() => setN((x) => x + 1)}>
        rerender
      </button>
      <ContactCard note={String(n)} />
    </NextIntlClientProvider>
  );
}

function setup() {
  const user = userEvent.setup();
  render(<Harness />);
  const form = screen.getByTestId('contact') as HTMLFormElement;
  const box = screen.getByRole('checkbox', { name: en.people.detail.sameAsPermanent });
  const marker = () => new FormData(form).get('addressCopyVia');
  const consolidated = () => buildTabPayload(document, ['contact']).get(sectionFieldKey('contact', 'addressCopyVia'));
  const corr = (suffix: string) => document.getElementById(`corr-${suffix}`) as HTMLInputElement | HTMLSelectElement;
  return { user, form, box, marker, consolidated, corr };
}

describe('Same as permanent address → addressCopyVia marker', () => {
  it('posts an empty marker before the box is ticked', () => {
    const { box, marker, consolidated } = setup();
    expect(box).not.toBeChecked();
    expect(marker()).toBe('');
    expect(consolidated()).toBe('');
  });

  it('posts copy-permanent once the box is ticked, and the address is copied', async () => {
    const { user, box, marker, consolidated, corr } = setup();
    await user.click(box);
    expect(box).toBeChecked();
    expect(corr('addressLine1').value).toBe('12 Jalan Contoh');
    expect(corr('postcode').value).toBe('47000');
    expect(corr('state').value).toBe('Selangor');
    expect(marker()).toBe('copy-permanent');
    expect(consolidated()).toBe('copy-permanent');
  });

  it('keeps the marker through a later re-render while the box stays ticked', async () => {
    const { user, box, marker } = setup();
    await user.click(box);
    await user.click(screen.getByRole('button', { name: 'rerender' }));
    expect(box).toBeChecked();
    expect(marker()).toBe('copy-permanent');
  });

  it('keeps the marker while Permanent edits are mirrored into Correspondence', async () => {
    const { user, box, marker, corr } = setup();
    await user.click(box);
    const permCity = document.getElementById('perm-city') as HTMLInputElement;
    await user.clear(permCity);
    await user.type(permCity, 'Shah Alam');
    expect(corr('city').value).toBe('Shah Alam');
    expect(box).toBeChecked();
    expect(marker()).toBe('copy-permanent');
  });

  it('clears the marker when the box is unticked', async () => {
    const { user, box, marker, consolidated } = setup();
    await user.click(box);
    await user.click(box);
    expect(box).not.toBeChecked();
    expect(marker()).toBe('');
    expect(consolidated()).toBe('');
  });

  it('clears the marker when HR types into a Correspondence field (the addresses diverge)', async () => {
    const { user, box, marker, corr } = setup();
    await user.click(box);
    await user.type(corr('addressLine2') as HTMLInputElement, ' Blok B');
    expect(box).not.toBeChecked();
    expect(marker()).toBe('');
  });

  it('clears the marker when HR picks a different Correspondence state (select change diverges too)', async () => {
    const { user, box, marker, corr } = setup();
    await user.click(box);
    await user.selectOptions(corr('state') as HTMLSelectElement, 'Penang');
    expect(box).not.toBeChecked();
    expect(marker()).toBe('');
  });
});

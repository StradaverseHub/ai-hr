/**
 * 9d152a92 — ChoiceSelect, the 5-choice rule, PROVED BY RENDERING.
 *
 * What must hold (the approved plan's ChoiceSelect bullets):
 *  · 4 choices render a native <select> whose markup is the hand-written native select it replaces;
 *  · 5 choices render the searchable Combobox;
 *  · the blank row, the legacy row and an `uncounted` "None" row never count;
 *  · the mode is decided once per mount: new options without a remount never switch it, a remount decides again;
 *  · what the form posts is identical to the native select's FormData in both modes (picked, untouched,
 *    off-list, no blank row, disabled, unnamed);
 *  · `required` blocks the submit in both modes and the searchable field takes focus;
 *  · a legacy value round-trips.
 * Expected values are written out by hand. Fictional data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { useState, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import messages from '../messages/en.json';
import ms from '../messages/ms.json';
import { ChoiceSelect, type ChoiceSelectOption } from '../components/ui/choice-select';
import { SEARCH_MIN_CHOICES, countChoices, choiceSearchable, legacyChoice } from '../components/ui/choice-options';
import { choiceControl, choiceLabels, choiceValue, isSearchableChoice, pickOption } from './helpers/choice-select';

afterEach(() => cleanup());

const wrap = (ui: ReactNode, locale: 'en' | 'ms' = 'en') =>
  render(<NextIntlClientProvider locale={locale} messages={locale === 'en' ? messages : ms} onError={(e) => { throw e; }}>{ui}</NextIntlClientProvider>);

const four: ChoiceSelectOption[] = [
  { value: 'north', label: 'Fictional North' },
  { value: 'east', label: 'Fictional East' },
  { value: 'south', label: 'Fictional South' },
  { value: 'west', label: 'Fictional West' },
];
const five: ChoiceSelectOption[] = [...four, { value: 'central', label: 'Fictional Central' }];
const formData = (form: HTMLFormElement) => [...new FormData(form).entries()].map(([key, value]) => [key, String(value)]);

describe('9d152a92 — the 5-choice rule', () => {
  it('the cut-off is the one setting the reporter approved: 5', () => {
    expect(SEARCH_MIN_CHOICES).toBe(5);
    expect(countChoices(four)).toBe(4);
    expect(choiceSearchable(four)).toBe(false);
    expect(choiceSearchable(five)).toBe(true);
    expect(countChoices([...four, { value: '__clear__', label: 'None', uncounted: true }])).toBe(4);
  });

  it('4 choices render exactly the native select it replaces', () => {
    const rendered = renderToStaticMarkup(
      <ChoiceSelect name="region" defaultValue="east" blank="None" options={four} className="fictional-cls" data-personnel-field="fictional.region" required />,
    );
    const native = renderToStaticMarkup(
      <select data-personnel-field="fictional.region" name="region" required defaultValue="east" className="fictional-cls">
        <option value="">None</option>
        <option value="north">Fictional North</option>
        <option value="east">Fictional East</option>
        <option value="south">Fictional South</option>
        <option value="west">Fictional West</option>
      </select>,
    );
    const normalise = (html: string) => {
      const template = document.createElement('template');
      template.innerHTML = html;
      for (const element of template.content.querySelectorAll('*')) {
        const attributes = [...element.attributes].map(({ name, value }) => [name, value] as const).sort(([a], [b]) => a.localeCompare(b));
        for (const attribute of [...element.attributes]) element.removeAttribute(attribute.name);
        for (const [name, value] of attributes) element.setAttribute(name, value);
      }
      return template.innerHTML;
    };
    expect(rendered.startsWith('<select')).toBe(true);
    expect(normalise(rendered)).toBe(normalise(native));
    expect(rendered).not.toContain('aria-haspopup');
  });

  it('grouped rows: native <optgroup> runs below 5, the group as a searchable second line at 5 or more', () => {
    const grouped = (extra: ChoiceSelectOption[]): ChoiceSelectOption[] => [
      { value: 'resign', label: 'Resignation', group: 'Voluntary' },
      { value: 'retire', label: 'Retirement', group: 'Voluntary' },
      { value: 'dismiss', label: 'Dismissal', group: 'Involuntary' },
      ...extra,
    ];
    const rendered = renderToStaticMarkup(<ChoiceSelect name="reason" defaultValue="" blank="— Select —" options={grouped([{ value: 'redundant', label: 'Redundancy', group: 'Involuntary' }])} />);
    expect(rendered).toBe(renderToStaticMarkup(
      <select name="reason" defaultValue="">
        <option value="">— Select —</option>
        <optgroup label="Voluntary"><option value="resign">Resignation</option><option value="retire">Retirement</option></optgroup>
        <optgroup label="Involuntary"><option value="dismiss">Dismissal</option><option value="redundant">Redundancy</option></optgroup>
      </select>,
    ));
    const { container } = wrap(<ChoiceSelect name="reason" defaultValue="" blank="— Select —" options={grouped([
      { value: 'redundant', label: 'Redundancy', group: 'Involuntary' }, { value: 'expiry', label: 'Contract expiry', group: 'Involuntary' }])} />);
    expect(choiceLabels('reason', container)).toEqual(['— Select —', 'ResignationVoluntary', 'RetirementVoluntary', 'DismissalInvoluntary', 'RedundancyInvoluntary', 'Contract expiryInvoluntary']);
    fireEvent.click(choiceControl('reason', container));
    fireEvent.change(screen.getByRole('combobox', { expanded: true }), { target: { value: 'invol' } });
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map((row) => row.firstElementChild?.firstElementChild?.textContent))
      .toEqual(['Dismissal', 'Redundancy', 'Contract expiry']);
    pickOption('reason', /^Redundancy/, container);
    expect(choiceValue('reason', container)).toBe('redundant');
  });

  it('5 choices render the searchable field: a trigger that opens a listbox, and a hidden input that posts', () => {
    const { container } = wrap(<ChoiceSelect name="region" defaultValue="east" blank="None" options={five} />);
    expect(container.querySelector('select')).toBeNull();
    expect(isSearchableChoice('region', container)).toBe(true);
    expect(container.querySelector('input[type="hidden"][name="region"]')).toHaveValue('east');
    expect(choiceControl('region', container)).toHaveTextContent('Fictional East');
    expect(choiceLabels('region', container)).toEqual(['None', 'Fictional North', 'Fictional East', 'Fictional South', 'Fictional West', 'Fictional Central']);
  });

  it('the blank row, the legacy row and an uncounted None row are not choices', () => {
    const legacy = { value: 'retired', label: 'retired (existing value)' };
    const { container } = wrap(
      <>
        <ChoiceSelect name="a" defaultValue="retired" blank="None" legacy={legacy} options={four} />
        <ChoiceSelect name="b" defaultValue="" blank="Leave unchanged" options={[{ value: '__clear__', label: 'None', uncounted: true }, ...four]} />
      </>,
    );
    expect(isSearchableChoice('a', container), 'blank + legacy + 4 choices stays native').toBe(false);
    expect(choiceLabels('a', container)).toEqual(['None', 'retired (existing value)', 'Fictional North', 'Fictional East', 'Fictional South', 'Fictional West']);
    expect(choiceValue('a', container)).toBe('retired');
    expect(isSearchableChoice('b', container), 'blank + None + 4 choices stays native').toBe(false);
  });

  it('decides once per mount: new options never switch a mounted field; a remount decides again', () => {
    function Host({ options, mount }: { options: ChoiceSelectOption[]; mount: string }) {
      return <ChoiceSelect key={mount} name="region" defaultValue="" blank="None" options={options} />;
    }
    const view = wrap(<Host options={four} mount="first" />);
    expect(isSearchableChoice('region', view.container)).toBe(false);
    view.rerender(<NextIntlClientProvider locale="en" messages={messages}><Host options={five} mount="first" /></NextIntlClientProvider>);
    expect(isSearchableChoice('region', view.container), 'a fifth choice arriving mid-use keeps the plain select').toBe(false);
    expect(choiceLabels('region', view.container)).toHaveLength(6);
    view.rerender(<NextIntlClientProvider locale="en" messages={messages}><Host options={five} mount="second" /></NextIntlClientProvider>);
    expect(isSearchableChoice('region', view.container), 'a remount counts again').toBe(true);
    view.rerender(<NextIntlClientProvider locale="en" messages={messages}><Host options={four} mount="second" /></NextIntlClientProvider>);
    expect(isSearchableChoice('region', view.container), 'losing a choice mid-use keeps the search box').toBe(true);
  });
});

describe('9d152a92 — what the form posts is what the native select posted', () => {
  type Case = { name: string; props: Partial<Parameters<typeof ChoiceSelect>[0]>; pick?: string };
  const cases: Case[] = [
    { name: 'an untouched stored value', props: { defaultValue: 'south', blank: 'None' } },
    { name: 'an empty value with a blank row', props: { defaultValue: '', blank: 'None' } },
    { name: 'an empty value without a blank row posts the first choice', props: { defaultValue: '' } },
    { name: 'no default at all posts the first row', props: {} },
    { name: 'an off-list value without a legacy row posts the first row', props: { defaultValue: 'gone', blank: 'None' } },
    { name: 'a legacy value is kept', props: { defaultValue: 'retired', blank: 'None', legacy: { value: 'retired', label: 'retired (existing value)' } } },
    { name: 'a pick', props: { defaultValue: '', blank: 'None' }, pick: 'Fictional West' },
    { name: 'a pick back to the blank row', props: { defaultValue: 'north', blank: 'None' }, pick: 'None' },
    { name: 'a disabled field posts nothing', props: { defaultValue: 'north', disabled: true } },
  ];

  function nativeReference(options: ChoiceSelectOption[], props: Case['props']) {
    return (
      <select name="region" defaultValue={props.defaultValue ?? undefined} disabled={props.disabled}>
        {props.blank != null && <option value="">{props.blank}</option>}
        {props.legacy && <option value={props.legacy.value}>{props.legacy.label}</option>}
        {options.map((option) => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
      </select>
    );
  }

  for (const options of [four, five]) {
    for (const scenario of cases) {
      it(`${options.length} choices — ${scenario.name}`, () => {
        const { container } = wrap(
          <>
            <form data-testid="choice"><ChoiceSelect name="region" options={options} {...scenario.props} /></form>
            <form data-testid="native">{nativeReference(options, scenario.props)}</form>
          </>,
        );
        const choice = screen.getByTestId('choice') as HTMLFormElement;
        const native = screen.getByTestId('native') as HTMLFormElement;
        expect(isSearchableChoice(choice.querySelector('select') ?? choice.querySelector('button')!, container)).toBe(options.length >= 5);
        if (scenario.pick) {
          pickOption(choice.querySelector('select') ?? choice.querySelector('button')!, scenario.pick);
          pickOption(native.querySelector('select')!, scenario.pick);
        }
        const expected = formData(native);
        expect(expected.length, 'the reference itself posted what the scenario says').toBe(scenario.props.disabled ? 0 : 1);
        expect(formData(choice)).toEqual(expected);
      });
    }
  }

  it('an unnamed field posts nothing in either mode, and a disabled first row is skipped as natively', () => {
    const withDisabledFirst = [{ value: 'closed', label: 'Fictional Closed', disabled: true }, ...five];
    const { container } = wrap(
      <form data-testid="f">
        <ChoiceSelect defaultValue="" options={four} />
        <ChoiceSelect defaultValue="" options={five} />
        <ChoiceSelect name="first" options={withDisabledFirst} />
      </form>,
    );
    expect(formData(screen.getByTestId('f') as HTMLFormElement)).toEqual([['first', 'north']]);
    expect(container.querySelectorAll('input[type="hidden"]')).toHaveLength(1);
  });

  it('a controlled field reports picks through onChange and only on a real change, in both modes', () => {
    const changes: string[] = [];
    function Host({ options }: { options: ChoiceSelectOption[] }) {
      const [value, setValue] = useState('north');
      return <ChoiceSelect aria-label="Region" value={value} options={options} onChange={(next) => { changes.push(next); setValue(next); }} />;
    }
    for (const options of [four, five]) {
      changes.length = 0;
      const view = wrap(<Host options={options} />);
      const control = choiceControl(screen.getByLabelText('Region'));
      pickOption(control, 'Fictional South');
      expect(changes).toEqual(['south']);
      if (control instanceof HTMLButtonElement) {
        pickOption(control, 'Fictional South');
        expect(changes, 'picking the current row again is not a change').toEqual(['south']);
        expect(control).toHaveTextContent('Fictional South');
      } else expect(control).toHaveValue('south');
      view.unmount();
    }
  });
});

describe('9d152a92 — required, labels, attributes', () => {
  it('required blocks the submit in both modes; the searchable field takes focus', () => {
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    wrap(
      <>
        <form data-testid="plain" onSubmit={onSubmit}><ChoiceSelect name="a" defaultValue="" blank="None" options={four} required /><button>Save</button></form>
        <form data-testid="search" onSubmit={onSubmit}><ChoiceSelect name="b" defaultValue="" blank="None" options={five} required /><button>Save</button></form>
      </>,
    );
    const plain = screen.getByTestId('plain') as HTMLFormElement;
    const search = screen.getByTestId('search') as HTMLFormElement;
    plain.requestSubmit();
    search.requestSubmit();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(plain.querySelector('select')!.validity.valueMissing).toBe(true);
    expect(document.activeElement, 'the searchable field is focused, as the browser focuses a native select').toBe(choiceControl('b', search));
    // Filled in, both submit — and the proxy posts nothing of its own.
    pickOption('a', 'Fictional East', plain);
    pickOption('b', 'Fictional Central', search);
    plain.requestSubmit();
    search.requestSubmit();
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(formData(search)).toEqual([['b', 'central']]);
  });

  it('only the first invalid field of a form takes focus', () => {
    wrap(
      <form data-testid="f">
        <ChoiceSelect name="first" defaultValue="" blank="None" options={five} required />
        <ChoiceSelect name="second" defaultValue="" blank="None" options={five} required />
      </form>,
    );
    (screen.getByTestId('f') as HTMLFormElement).requestSubmit();
    expect(document.activeElement).toBe(choiceControl('first'));
  });

  it('a label names the field through its id, and data and aria attributes reach the control, in both modes', () => {
    wrap(
      <>
        <label htmlFor="plain-region">Plain region</label>
        <ChoiceSelect id="plain-region" name="a" options={four} data-personnel-field="fictional.a" aria-describedby="hint" />
        <label htmlFor="search-region">Search region</label>
        <ChoiceSelect id="search-region" name="b" defaultValue="east" options={five} data-personnel-field="fictional.b" aria-describedby="hint" />
        <p id="hint">Fictional hint</p>
      </>,
    );
    const plain = screen.getByLabelText('Plain region');
    const search = screen.getByLabelText('Search region');
    expect(plain.tagName).toBe('SELECT');
    expect(search.tagName).toBe('BUTTON');
    expect(plain).toHaveAttribute('data-personnel-field', 'fictional.a');
    expect(search).toHaveAttribute('data-personnel-field', 'fictional.b');
    expect(screen.getByRole('button', { name: 'Search region' })).toBe(search);
    expect(search.getAttribute('aria-describedby')?.split(' ')).toContain('hint');
    // Named by its label, the trigger announces the chosen value as its description.
    expect(search).toHaveAccessibleDescription(/Fictional East/);
  });

  it('a legacy value round-trips: shown, posted, left, and chosen again', () => {
    const options = five;
    const legacy = legacyChoice('retired', options, (value) => `${value} ${messages.people.detail.optionLegacySuffix}`);
    expect(legacy).toEqual({ value: 'retired', label: `retired ${messages.people.detail.optionLegacySuffix}` });
    expect(legacyChoice('east', options, String), 'an offered value needs no legacy row').toBeNull();
    expect(legacyChoice('', options, String)).toBeNull();
    const { container } = wrap(<form data-testid="f"><ChoiceSelect name="region" defaultValue="retired" blank="None" legacy={legacy} options={options} /></form>);
    const form = screen.getByTestId('f') as HTMLFormElement;
    expect(formData(form)).toEqual([['region', 'retired']]);
    expect(choiceControl('region', container)).toHaveTextContent(legacy!.label);
    pickOption('region', 'Fictional West', container);
    expect(formData(form)).toEqual([['region', 'west']]);
    expect(choiceLabels('region', container)[1], 'the legacy row is still offered after leaving it').toBe(legacy!.label);
    pickOption('region', legacy!.label, container);
    expect(formData(form)).toEqual([['region', 'retired']]);
  });

  it('the search box and its empty line use the shared copy in the reader’s language', () => {
    const { container } = wrap(<ChoiceSelect name="region" options={five} />, 'ms');
    fireEvent.click(choiceControl('region', container));
    const box = screen.getByRole('combobox', { expanded: true });
    expect(box).toHaveAttribute('placeholder', ms.common.choiceSelect.searchPlaceholder);
    fireEvent.change(box, { target: { value: 'zzz' } });
    expect(within(screen.getByRole('listbox')).queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByRole('listbox')).toHaveTextContent(ms.common.choiceSelect.noResults);
  });
});

describe('9d152a92 — Escape inside a dialog closes the list, not the dialog', () => {
  // A native select's popup keeps Escape to itself. The search box must too: a Radix dialog listens for Escape on
  // the document before the field does, and closing it would throw away everything typed in the dialog.
  function DialogHost() {
    const [open, setOpen] = useState(true);
    return (
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Content aria-describedby={undefined}>
            <Dialog.Title>Fictional dialog</Dialog.Title>
            <input aria-label="Fictional note" defaultValue="typed before the pick" />
            <ChoiceSelect name="region" aria-label="Region" options={five} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }

  it('the first Escape closes the open list and keeps the dialog; the next Escape closes the dialog', () => {
    wrap(<DialogHost />);
    const dialog = screen.getByRole('dialog');
    expect(isSearchableChoice('region', dialog)).toBe(true);
    fireEvent.click(choiceControl('region', dialog));
    fireEvent.keyDown(screen.getByRole('combobox', { expanded: true }), { key: 'Escape' });
    expect(screen.queryByRole('listbox'), 'the list closes').toBeNull();
    expect(screen.getByRole('dialog'), 'the dialog stays, with what was typed in it').toBe(dialog);
    expect(screen.getByLabelText('Fictional note')).toHaveValue('typed before the pick');
    expect(document.activeElement, 'focus returns to the field').toBe(choiceControl('region', dialog));
    fireEvent.keyDown(choiceControl('region', dialog), { key: 'Escape' });
    expect(screen.queryByRole('dialog'), 'with the list closed, Escape is the dialog’s again').toBeNull();
  });
});

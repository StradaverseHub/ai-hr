/**
 * 9d152a92 — a searchable ChoiceSelect re-rendered with the SAME inputs rebuilds nothing.
 *
 * The Personnel import reviews render one searchable field per row (up to 1,280 on a page, ~120 choices each).
 * SearchableChoiceSelect memoizes its rows, its resolved value and the options it hands the Combobox on the
 * caller's arrays, so a re-render with the same options / legacy row / blank label passes the Combobox the SAME
 * options array (and the Combobox's own row list and label hold). New arrays still recompute, so nothing goes
 * stale. Proved with a spy on the props the real Combobox receives — not with timing. Fictional data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import messages from '../messages/en.json';
import { ChoiceSelect, type ChoiceSelectOption } from '../components/ui/choice-select';
import { choiceControl, isSearchableChoice, pickOption } from './helpers/choice-select';

const seen = vi.hoisted(() => ({ options: [] as unknown[] }));
vi.mock('../components/ui/combobox', async (importOriginal) => {
  const real = await importOriginal<typeof import('../components/ui/combobox')>();
  const { createElement } = await import('react');
  return {
    ...real,
    Combobox: (props: Parameters<typeof real.Combobox>[0]) => {
      seen.options.push(props.options);
      return createElement(real.Combobox, props);
    },
  };
});

beforeEach(() => {
  seen.options.length = 0;
});
afterEach(() => cleanup());

const intl = (ui: ReactNode) => (
  <NextIntlClientProvider locale="en" messages={messages} onError={(e) => { throw e; }}>{ui}</NextIntlClientProvider>
);
const FIVE: ChoiceSelectOption[] = ['North', 'East', 'South', 'West', 'Central'].map((name) => ({
  value: name.toLowerCase(),
  label: `Fictional ${name}`,
}));

describe('9d152a92 — searchable ChoiceSelect memoizes on its inputs', () => {
  it('a re-render with the same options, value and blank passes the Combobox the same options array and the same markup', () => {
    const field = (value: string) => intl(<ChoiceSelect name="region" options={FIVE} blank="Choose" value={value} onChange={() => {}} />);
    const view = render(field('east'));
    expect(isSearchableChoice('region')).toBe(true);
    const before = view.container.innerHTML;
    view.rerender(field('east'));
    view.rerender(field('east'));
    expect(seen.options.length).toBeGreaterThanOrEqual(3);
    expect(new Set(seen.options).size).toBe(1);
    expect(view.container.innerHTML).toBe(before);
    // The array the Combobox holds is the caller's rows in the caller's order, blank row excluded.
    expect((seen.options[0] as { value: string; label: string }[]).map((row) => row.label)).toEqual(FIVE.map((row) => row.label));
  });

  it('a new value keeps the same options array but shows and posts the new value', () => {
    const field = (value: string) => intl(<ChoiceSelect name="region" options={FIVE} blank="Choose" value={value} onChange={() => {}} />);
    const view = render(field('east'));
    view.rerender(field('central'));
    expect(new Set(seen.options).size).toBe(1);
    expect(choiceControl('region')).toHaveTextContent('Fictional Central');
    expect((view.container.querySelector('input[type="hidden"][name="region"]') as HTMLInputElement).value).toBe('central');
  });

  it('a new options array or a new legacy row recomputes, so nothing goes stale', () => {
    const field = (options: ChoiceSelectOption[], legacy: ChoiceSelectOption | null) =>
      intl(<ChoiceSelect name="region" options={options} legacy={legacy} blank="Choose" value="east" onChange={() => {}} />);
    const legacy = { value: 'old', label: 'Fictional Old (existing value)' };
    const view = render(field(FIVE, legacy));
    view.rerender(field(FIVE, legacy));
    expect(new Set(seen.options).size).toBe(1);
    const renamed = FIVE.map((row) => (row.value === 'east' ? { ...row, label: 'Fictional East Renamed' } : row));
    view.rerender(field(renamed, legacy));
    expect(new Set(seen.options).size).toBe(2);
    expect(choiceControl('region')).toHaveTextContent('Fictional East Renamed');
    view.rerender(field(renamed, { ...legacy, label: 'Fictional Old (kept)' }));
    expect(new Set(seen.options).size).toBe(3);
    expect((seen.options.at(-1) as { label: string }[])[0].label).toBe('Fictional Old (kept)');
  });

  it('an uncontrolled field still resolves and posts a pick after the memoized re-renders', () => {
    const view = render(intl(<form><ChoiceSelect name="region" options={FIVE} defaultValue="south" /></form>));
    const form = view.container.querySelector('form')!;
    expect(new FormData(form).get('region')).toBe('south');
    pickOption('region', 'Fictional West', form);
    expect(new FormData(form).get('region')).toBe('west');
    expect(choiceControl('region', form)).toHaveTextContent('Fictional West');
    expect(new Set(seen.options).size).toBe(1);
  });
});

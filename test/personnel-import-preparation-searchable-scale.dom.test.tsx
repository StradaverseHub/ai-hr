/**
 * 9d152a92 — the preparation review at its worst case, with every destination picker searchable.
 *
 * A page shows 10 records; a record can carry PERSONNEL_PREPARATION_LIMITS.columns (128) fields; each field's destination
 * picker offers Exclude plus every Employee Master import column (over 120). That is 1,280 searchable pickers on one page.
 * This file renders exactly that page and proves, by counting rather than timing:
 *  · while closed, no picker renders a listbox or a single option row;
 *  · all 1,280 pickers receive ONE options array (a spy on the props ChoiceSelect receives);
 *  · typing in one field re-renders no picker, and picking in one field re-renders only that field's picker;
 *  · what that pick hands the apply step is what the plain select handed it: the field's destination, its proposed
 *    value and the review (a spy on the decisions passed to applyPersonnelImportPreparation);
 *  · a newly added field's picker receives focus, found by the record id and the added field's own id.
 * jsdom applies no CSS and measures no paint: render time in a real browser is NOT measured here.
 * Fixtures are fictional cell values under the real template headings.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import { employeeTemplate } from '../lib/import-template';
import { personnelColumnLabel } from '../lib/personnel-import-contract';
import { PERSONNEL_PREPARATION_LIMITS, preparePersonnelImportMatrix, type PreparationDecisions } from '../lib/personnel-import-preparation';
import { PersonnelImportPreparationReview } from '../components/personnel-import-preparation-review';
import { choiceControl, choiceLabels, isSearchableChoice, pickOption } from './helpers/choice-select';

const spy = vi.hoisted(() => ({ renders: [] as { options: unknown; value: unknown }[], decisions: [] as unknown[] }));
vi.mock('../components/ui/choice-select', async (importOriginal) => {
  const real = await importOriginal<typeof import('../components/ui/choice-select')>();
  const { createElement } = await import('react');
  return {
    ...real,
    ChoiceSelect: (props: Parameters<typeof real.ChoiceSelect>[0]) => {
      spy.renders.push({ options: props.options, value: props.value });
      return createElement(real.ChoiceSelect, props);
    },
  };
});
vi.mock('../lib/personnel-import-preparation', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/personnel-import-preparation')>();
  return {
    ...real,
    applyPersonnelImportPreparation: (...args: Parameters<typeof real.applyPersonnelImportPreparation>) => {
      spy.decisions.push(JSON.parse(JSON.stringify(args[2])));
      return real.applyPersonnelImportPreparation(...args);
    },
  };
});

beforeEach(() => {
  spy.renders.length = 0;
  spy.decisions.length = 0;
});
afterEach(() => cleanup());

const t = en.people.import.preparation;
const enMessage = (key: string) =>
  key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), en);
const columnLabel = (column: string) =>
  personnelColumnLabel(column, 'employee', (key, fallback) => {
    const value = enMessage(key);
    return typeof value === 'string' ? value : fallback;
  });

const COLUMNS = employeeTemplate.columns.map((column) => column.key);
const WIDTH = PERSONNEL_PREPARATION_LIMITS.columns;
/** Headings 0-99 are real template columns (so the table layout is detected); from 100 they are fictional, with no suggestion. */
const REAL = 100;
const preparationOf = (records: number, width: number) =>
  preparePersonnelImportMatrix(
    {
      revisionId: 'worst-case',
      matrix: [
        Array.from({ length: width }, (_, c) => (c < REAL ? COLUMNS[c] : `Fictional extra heading ${c}`)),
        ...Array.from({ length: records }, (_, r) => Array.from({ length: width }, (_, c) => `F${r}x${c}`)),
      ],
    },
    { columns: COLUMNS },
  );
const mount = (preparation: ReturnType<typeof preparationOf>) =>
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <PersonnelImportPreparationReview preparation={preparation} sourceRevisionId="worst-case" onApply={vi.fn()} />
    </NextIntlClientProvider>,
  );

describe('9d152a92 · worst-case preparation page with searchable destinations', () => {
  // Explicit timeout: this renders 1,280 fieldsets and pickers in jsdom, then re-renders the page twice. Measured 20.9 s on a
  // GitHub-hosted runner (alpha-focused-checks run 49528617175); the limit is about 3x that.
  it('renders 10 records x 128 fields with no option rows while closed, one shared options array, and per-field re-renders only', () => {
    const preparation = preparationOf(10, WIDTH);
    if (preparation.state !== 'needs_review') throw new Error('The worst-case fixture must need review');
    expect(preparation.layout).toBe('table');
    expect(preparation.records).toHaveLength(10);
    expect(preparation.records.every((record) => record.fields.length === WIDTH)).toBe(true);
    // ~120+ destinations: Exclude plus every Employee Master import column.
    expect(COLUMNS.length).toBeGreaterThanOrEqual(110);

    const view = mount(preparation);
    const fieldsets = view.container.querySelectorAll('fieldset');
    expect(fieldsets).toHaveLength(10 * WIDTH);
    expect(view.container.querySelectorAll('fieldset select')).toHaveLength(0);
    expect(view.container.querySelectorAll('fieldset [data-enter-owner="combobox"]')).toHaveLength(10 * WIDTH);
    // Closed: not one listbox or option row anywhere in the destination fields.
    const openRows = () => view.container.querySelectorAll('fieldset [role="listbox"], fieldset [role="option"], fieldset option').length;
    expect(openRows()).toBe(0);
    // One options array for every picker on the page.
    expect(spy.renders.length).toBeGreaterThanOrEqual(10 * WIDTH);
    expect(new Set(spy.renders.map((entry) => entry.options)).size).toBe(1);
    expect((spy.renders[0].options as unknown[]).length).toBe(1 + COLUMNS.length);

    // The picker under test: the first record's first fictional heading (no suggestion, so it starts blank).
    const column = REAL;
    const field = fieldsets[column];
    const item = preparation.records[0].fields[column];
    expect(item.suggestedField).toBeNull();
    expect(isSearchableChoice(field)).toBe(true);
    expect(choiceControl(field)).toHaveTextContent(t.choose);
    const labels = choiceLabels(field);
    expect(labels).toHaveLength(2 + COLUMNS.length);
    expect(labels.slice(0, 2)).toEqual([t.choose, t.excludeField]);
    expect(openRows()).toBe(0);

    // Typing a proposed value elsewhere re-renders the list but no picker.
    spy.renders.length = 0;
    const typed = fieldsets[3].querySelector('input:not([type=checkbox])') as HTMLInputElement;
    fireEvent.change(typed, { target: { value: 'Fictional typed value' } });
    expect(typed.value).toBe('Fictional typed value');
    expect(spy.renders).toHaveLength(0);

    // Picking re-renders that one picker, with the picked destination.
    pickOption(field, columnLabel('email'));
    expect(spy.renders.length).toBeGreaterThan(0);
    expect(spy.renders.every((entry) => entry.value === 'email')).toBe(true);
    expect(choiceControl(field)).toHaveTextContent(columnLabel('email'));
    expect(openRows()).toBe(0);

    // What reaches the apply step: that field's destination, its unchanged proposed value and its review.
    fireEvent.click(field.querySelector('input[type=checkbox]')!);
    // Found by its text: a role query over 1,280 triggers would spend the time on accessible-name computation.
    fireEvent.click(Array.from(view.container.querySelectorAll('button')).find((button) => button.textContent === t.apply)!);
    const decisions = spy.decisions.at(-1) as PreparationDecisions;
    expect(spy.decisions).toHaveLength(1);
    expect(decisions.fields).toEqual({ [item.id]: { field: 'email', value: item.suggestedValue, reviewed: true } });
    expect(decisions.records).toEqual({});
    expect(decisions.structureAccepted).toBe(false);
  }, 65_000);

  // Explicit timeout: measured 3.8 s on the same runner, close to the 5 s default; the limit is about 3x that.
  it('focuses a newly added field picker by its record and field id, in whichever record it was added', () => {
    const preparation = preparationOf(10, 20);
    if (preparation.state !== 'needs_review') throw new Error('The focus fixture must need review');
    mount(preparation);
    const add = () => screen.getAllByRole('button', { name: t.addField });
    fireEvent.click(add()[2]);
    const third = screen.getByRole('group', { name: t.humanField.replace('{number}', '1') });
    const picker = within(third).getByLabelText(t.destination);
    expect(isSearchableChoice(picker)).toBe(true);
    expect(document.activeElement).toBe(picker);
    expect(picker.id).toContain(`:${preparation.records[2].id}:human:`);
    fireEvent.click(add()[0]);
    const first = screen.getAllByRole('group', { name: t.humanField.replace('{number}', '1') }).find((group) => group !== third)!;
    expect(document.activeElement).toBe(within(first).getByLabelText(t.destination));
    expect((document.activeElement as HTMLElement).id).toContain(`:${preparation.records[0].id}:human:`);
    expect(picker.id).not.toBe((document.activeElement as HTMLElement).id);
  }, 12_000);
});

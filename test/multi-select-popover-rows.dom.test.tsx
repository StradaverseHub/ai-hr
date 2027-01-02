/**
 * The shared multi-select list (components/ui/multi-select-popover.tsx): a row a caller marks or disables. Kept from
 * test/r293-earned-accrual-picker, which proved it on the Run Earned Accrual card (removed by board ea0042b0); the props stay, for
 * Replacement Credit Configuration (`optionNote`) and the income tax recalculation (`optionDisabled`). Fictional names.
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { MultiSelectPopover } from '../components/ui/multi-select-popover';

const OPTIONS = [
  { id: 'a', name: 'Fictional Alpha' },
  { id: 'b', name: 'Fictional Beta' },
  { id: 'c', name: 'Fictional Gamma' },
];
const CLOSED = new Set(['b']);

function List({ marked }: { marked: boolean }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  return (
    <>
      <MultiSelectPopover
        label="Leave types"
        allLabel="All"
        options={OPTIONS}
        selected={selected}
        onChange={setSelected}
        searchPlaceholder="Search"
        selectAllLabel="Select all"
        clearAllLabel="Clear all"
        selectedCount={(n) => `${n} selected`}
        {...(marked
          ? {
              optionNote: (o: { id: string }) => (CLOSED.has(o.id) ? { label: 'Not offered', tone: 'neutral' as const } : null),
              optionDisabled: (o: { id: string }) => CLOSED.has(o.id),
            }
          : {})}
      />
      <output>{[...selected].sort().join(',')}</output>
    </>
  );
}
const row = (name: string) => {
  const label = screen.getByText(name).closest('label')!;
  return {
    box: label.querySelector('input') as HTMLInputElement,
    note: label.querySelector('[data-testid="multi-select-option-note"]')?.textContent ?? null,
    disabled: label.getAttribute('data-disabled') === 'true',
  };
};
const chosen = () => document.querySelector('output')!.textContent;
afterEach(cleanup);

describe('a row the caller disables', () => {
  it('stays in the list with its note, and can be ticked neither by itself nor by Select all', async () => {
    render(<List marked />);
    await userEvent.click(screen.getByRole('button', { name: 'Leave types' }));
    expect(OPTIONS.map((o) => [row(o.name).disabled, row(o.name).note])).toEqual([[false, null], [true, 'Not offered'], [false, null]]);
    expect(row('Fictional Beta').box).toBeDisabled();
    await userEvent.click(screen.getByText('Fictional Beta'));
    expect(chosen()).toBe('');
    await userEvent.click(screen.getByRole('button', { name: 'Select all' }));
    expect(chosen()).toBe('a,c');
    expect(row('Fictional Beta').box).not.toBeChecked();
  });

  it('a caller that asks for neither has no note and no disabled row', async () => {
    render(<List marked={false} />);
    await userEvent.click(screen.getByRole('button', { name: 'Leave types' }));
    expect(screen.queryAllByTestId('multi-select-option-note')).toHaveLength(0);
    expect(document.querySelectorAll('label[data-disabled="true"]')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Select all' }));
    expect(chosen()).toBe('a,b,c');
  });
});

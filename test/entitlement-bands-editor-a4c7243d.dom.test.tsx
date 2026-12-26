/**
 * Board a4c7243d, STAGE 1 — the Entitlement Table editor, rendered.
 *
 * From and To stay two boxes (two columns since ef42c78b), with a "No upper limit" tick and a line saying who the range
 * covers; the reporter's messages appear while typing; Maximum Balance below the entitled days is warned about; the
 * "Not used yet" notice appears only where the engine ignores the tier values. And NO FIGURE MOVES: a saved table
 * opened and posted untouched posts exactly what it stored.
 */
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { EntitlementBandsEditor, toStoredBands, type EditableBand } from '../components/leave/entitlement-bands-editor';
import { validateServiceBands, type ServiceBand } from '../core/leave-compute';
import type { LeaveTypeOwnTierRules } from '../app/admin/leave/entitlements/templates/entitlement-tier-display';

const SAVED: EditableBand[] = [
  { fromYears: '0', toYears: '2', days: '14.00', carryForwardDays: '5.00', maxBalanceDays: '' },
  { fromYears: '2', toYears: '5', days: '16.00', carryForwardDays: '5.00', maxBalanceDays: '12.00' },
  { fromYears: '5', toYears: '', days: '18.00', carryForwardDays: '', maxBalanceDays: '' },
];

function Screen({ initial = SAVED, own = null }: { initial?: EditableBand[]; own?: LeaveTypeOwnTierRules | null }) {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <EntitlementBandsEditor initial={initial} maxBands={20} ownTierRules={own} />
    </NextIntlClientProvider>
  );
}

const posted = (): ServiceBand[] => JSON.parse((document.querySelector('input[name="serviceBands"]') as HTMLInputElement).value);
const toBoxes = () => screen.getAllByLabelText('To less than (years)') as HTMLInputElement[];
const fromBoxes = () => screen.getAllByLabelText('From (years)') as HTMLInputElement[];
const ticks = () => screen.queryAllByRole('checkbox', { name: 'No upper limit' }) as HTMLInputElement[];

describe('a4c7243d stage 1 · the tier editor', () => {
  it('shows the reporter\'s column names: the ranges with their days, then the carry forward and the maximum of each', () => {
    render(<Screen />);
    // ef42c78b — three parts of one editor, for sections 3, 4 and 5 of the form.
    const heads = (id: string) => within(screen.getByTestId(id)).getAllByRole('columnheader').map((h) => h.textContent);
    expect(heads('entitlement-range-days')).toEqual(['From (years)', 'To less than (years)', 'Entitled days', 'Remove']);
    expect(heads('entitlement-range-carry')).toEqual(['Service duration', 'Carry Forward Days']);
    expect(heads('entitlement-range-maximum')).toEqual(['Service duration', 'Maximum Balance (days)']);
    // Each figure of sections 4 and 5 says which range it belongs to.
    expect(screen.getAllByLabelText('Maximum Balance')[1]).toHaveAccessibleDescription('2 to less than 5 years');
    expect(screen.getByText('Maximum Balance is a separate limit on the leave balance. It is not Entitled Days plus Carry Forward Days.')).toBeTruthy();
  });

  it('opens a saved table ticked on its open-ended tier, with the line under each range', () => {
    render(<Screen />);
    expect(ticks()).toHaveLength(1);
    expect(ticks()[0].checked).toBe(true);
    expect(toBoxes()[2].disabled).toBe(true);
    expect(screen.getByTestId('tier-help-0').textContent).toBe('Employees with 0 years of service up to, but not including, 2 years.');
    expect(screen.getByTestId('tier-help-1').textContent).toBe('Employees with 2 years of service up to, but not including, 5 years.');
    expect(screen.getByTestId('tier-help-2').textContent).toBe('Employees with 5 years of service and above.');
  });

  it('NO FIGURE MOVES: an untouched saved table posts exactly what it stored', () => {
    render(<Screen />);
    expect(posted()).toEqual([
      { fromYears: 0, toYears: 2, days: 14, carryForwardDays: 5 },
      { fromYears: 2, toYears: 5, days: 16, carryForwardDays: 5, maxBalanceDays: 12 },
      { fromYears: 5, toYears: null, days: 18 },
    ]);
    expect(posted()).toEqual(toStoredBands(SAVED));
    expect(() => validateServiceBands(posted())).not.toThrow();
  });

  it('warns where Maximum Balance is below the tier\'s entitled days', () => {
    render(<Screen />);
    expect(screen.queryByTestId('tier-max-below-0')).toBeNull();
    expect(screen.getByTestId('tier-max-below-1').textContent).toBe(
      "Maximum Balance is below this tier's entitled days, so it would cap the entitlement itself.",
    );
  });

  it('an overlap and a gap are named while typing, in the reporter\'s words', async () => {
    const user = userEvent.setup();
    render(<Screen />);
    expect(screen.queryByTestId('tier-range-problem')).toBeNull();
    await user.clear(fromBoxes()[1]);
    await user.type(fromBoxes()[1], '1');
    expect(screen.getByTestId('tier-range-problem').textContent).toBe(
      'This service-year range overlaps with another entitlement tier. The next entitlement tier should start at 2 years.',
    );
    await user.clear(fromBoxes()[1]);
    await user.type(fromBoxes()[1], '3');
    expect(screen.getByTestId('tier-range-problem').textContent).toBe(
      'There is a gap between these service-year ranges. Some employees may not have an applicable entitlement tier. The next entitlement tier should start at 2 years.',
    );
    // The server refuses the same post with the same sentence: the screen and the save are one decision.
    expect(() => validateServiceBands(posted())).toThrow(/There is a gap between these service-year ranges/);
  });

  it('adding a tier below an open-ended one asks for its upper limit; unticking fixes it', async () => {
    const user = userEvent.setup();
    render(<Screen />);
    await user.click(screen.getByRole('button', { name: 'Add a range' }));
    // The new last tier opens ticked; the previous one is still open, so it keeps its tick to be unticked.
    expect(ticks().map((c) => c.checked)).toEqual([true, true]);
    await user.type(fromBoxes()[3], '10');
    expect(screen.getByTestId('tier-range-problem').textContent).toBe('Only the final entitlement tier can have no upper limit.');
    await user.click(ticks()[0]);
    expect(toBoxes()[2].disabled).toBe(false);
    expect(toBoxes()[2].required).toBe(true);
    await user.type(toBoxes()[2], '10');
    expect(screen.queryByTestId('tier-range-problem')).toBeNull();
    expect(posted().map((b) => [b.fromYears, b.toYears])).toEqual([
      [0, 2],
      [2, 5],
      [5, 10],
      [10, null],
    ]);
    expect(screen.getByTestId('tier-help-3').textContent).toBe('Employees with 10 years of service and above.');
  });

  it('ticking No upper limit clears the To box and posts an open-ended tier', async () => {
    const user = userEvent.setup();
    render(<Screen initial={[{ fromYears: '0', toYears: '4', days: '10', carryForwardDays: '', maxBalanceDays: '' }]} />);
    expect(screen.getByText('The final entitlement tier should have no upper limit, so every length of service is covered.')).toBeTruthy();
    await user.click(ticks()[0]);
    expect(posted()[0].toYears).toBeNull();
    expect(toBoxes()[0].value).toBe('');
    expect(screen.queryByTestId('tier-range-problem')).toBeNull();
  });

  it('"Not used yet" appears only for a leave type whose own setting applies to everyone', () => {
    const view = render(<Screen own={null} />);
    expect(screen.queryByTestId(/^tier-not-used-editor/)).toBeNull();
    view.rerender(<Screen own={{ carry: { kind: 'days', days: 5 }, maxBalanceDays: null }} />);
    // ef42c78b — each half beside the figures it is about.
    expect(screen.getByTestId('tier-not-used-editor-carry').textContent).toBe("Not used yet: this leave type's own carry forward setting applies to everyone (5.00 days).");
    expect(screen.getByTestId('tier-not-used-editor-max').textContent).toBe("Not used yet: this leave type's own maximum balance applies to everyone (no maximum balance).");
  });

  it('…and says nothing when no tier holds a carry forward or maximum balance', () => {
    render(
      <Screen
        initial={[{ fromYears: '0', toYears: '', days: '14', carryForwardDays: '', maxBalanceDays: '' }]}
        own={{ carry: { kind: 'days', days: 5 }, maxBalanceDays: null }}
      />,
    );
    expect(screen.queryByTestId(/^tier-not-used-editor/)).toBeNull();
  });
});

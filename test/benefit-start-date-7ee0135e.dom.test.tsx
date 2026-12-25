/**
 * 7ee0135e r2 — the "Edit start date" pop-up and the locked Job Grade on the Benefit Effective card, as HR uses them.
 * The server action is a stand-in here; its rules are pinned in test/benefit-start-date-7ee0135e.test.ts.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../messages/en.json';
import type { BenefitStartDateOutcome } from '../app/admin/personnel/[employmentId]/actions';
import type { BenefitStartDateAlsoChange } from '../lib/benefit-start-date';
import { EditBenefitStartDate, LockedJobGrade } from '../app/admin/personnel/[employmentId]/benefit-start-date';

const edge = vi.hoisted(() => ({ redraw: vi.fn(), success: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => '/admin/personnel/emp-fictional', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/action-navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/action-navigation')>()), redrawPageKeepingFrame: edge.redraw }));
vi.mock('sonner', () => ({ toast: { success: edge.success, error: vi.fn() } }));

const w = en.people.detail.benefitEffective;
type Save = (data: FormData) => Promise<BenefitStartDateOutcome>;
const wrap = (node: React.ReactNode) => render(<NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Kuala_Lumpur">{node}</NextIntlClientProvider>);
function openDialog(save: Save, confirmWithinMs?: number, alsoChanges: BenefitStartDateAlsoChange[] = []) {
  wrap(<EditBenefitStartDate save={save} employmentId="emp-fictional" movementId="event-1" gradeName="JG2" previousGradeName="JG1"
    currentStart="2025-12-31" previousStart="2025-01-01" today="2026-06-30" alsoChanges={alsoChanges} confirmWithinMs={confirmWithinMs} />);
  fireEvent.click(screen.getByRole('button', { name: w.editStart }));
  return within(screen.getByRole('dialog', { name: 'Edit start date · JG2' }));
}
type Dialog = ReturnType<typeof openDialog>;
const dateBox = () => document.querySelector<HTMLInputElement>('input[name="effectiveDate"]')!;
const reasonBox = () => document.querySelector<HTMLInputElement>('input[name="reason"]')!;
const fill = (date: string, reason = 'Fictional reason') => { fireEvent.change(dateBox(), { target: { value: date } }); fireEvent.change(reasonBox(), { target: { value: reason } }); };
const saveButton = (d: Dialog) => d.getByRole('button', { name: w.save });
const checks = () => [...screen.getByTestId('benefit-effective-checks').querySelectorAll('li')].map((li) => li.dataset.ok);
const submit = async (d: Dialog) => { await act(async () => { fireEvent.click(saveButton(d)); }); };

beforeEach(() => { edge.redraw.mockReset(); edge.success.mockReset(); });

describe('the locked Job Grade', () => {
  it('is a disabled cell, not an entry: nothing to type in, choose or submit, and the lock explains itself', () => {
    wrap(<LockedJobGrade grade="JG2" />);
    const cell = screen.getByRole('group', { name: 'Job Grade: JG2' });
    expect(cell).toHaveAttribute('aria-disabled', 'true');
    expect(cell).toHaveTextContent('JG2');
    expect(document.querySelector('input,select,textarea,form,[contenteditable],[name]')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByText('Changes through Profile › Movement')).toBeVisible();
    const lock = screen.getByRole('button', { name: w.gradeLockedLabel });
    expect(lock).toHaveAttribute('type', 'button');
    expect(lock).toHaveAttribute('title', w.gradeLockedHelp);
    expect(screen.getByText(w.gradeLockedHelp)).not.toBeVisible();
    fireEvent.click(lock);
    expect(lock).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(w.gradeLockedHelp)).toBeVisible();
  });
});

describe('the Edit start date pop-up', () => {
  it('opens on the current date with Save off, and shows the result and the checks as the date changes', () => {
    const d = openDialog(vi.fn<Save>());
    expect(dateBox().value).toBe('2025-12-31');
    expect(saveButton(d)).toBeDisabled();
    expect(checks()).toEqual(['true', 'true', 'false']);
    expect(screen.getByTestId('benefit-effective-preview')).toHaveTextContent(w.previewWaiting);

    fill('2026-01-01');
    expect(checks()).toEqual(['true', 'true', 'true']);
    expect(screen.getByTestId('benefit-effective-preview')).toHaveTextContent('After saving: JG2 starts 01-Jan-2026, and the JG1 row ends 31-Dec-2025.');
    expect(saveButton(d)).toBeEnabled();
    expect(d.getByText("After the previous row’s start date (01-Jan-2025)")).toBeInTheDocument();
    for (const line of [w.saveCheckGroupJoin, w.saveCheckSameDate, w.saveCheckClosedPayroll]) expect(d.getByText(line)).toBeInTheDocument();
    // Asked for only when the server says closed payroll is reached.
    expect(d.queryByRole('checkbox')).toBeNull();
    // No grade, table or other value is offered for editing.
    expect([...document.querySelectorAll('input,select,textarea')].map((el) => el.getAttribute('name')).sort()).toEqual(['effectiveDate', 'reason']);
  });

  it.each([
    ['salary', ['salary'], 'This movement also changed the salary. The salary change moves to the new date too, but the salary stays as it is for every month up to and including the last closed payroll month.'],
    ['other details', ['otherDetails'], 'This movement also changed other details, such as the department or superior. Those changes move to the new date too.'],
    ['both', ['salary', 'otherDetails'], 'This movement also changed the salary and other details, such as the department or superior. Those changes move to the new date too, but the salary stays as it is for every month up to and including the last closed payroll month.'],
  ] as const)('says above the checks that the event also changed %s, as information only', async (_kind, kinds, sentence) => {
    const save = vi.fn<Save>(async () => ({ status: 'saved', message: 'Saved.' }));
    const d = openDialog(save, undefined, [...kinds]);
    const note = d.getByTestId('benefit-effective-also-changed');
    expect(note).toBeVisible();
    expect(note.textContent).toBe(sentence);
    expect(note.compareDocumentPosition(screen.getByTestId('benefit-effective-checks')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Nothing more to tick, fill in or send.
    expect([...document.querySelectorAll('input,select,textarea')].map((el) => el.getAttribute('name')).sort()).toEqual(['effectiveDate', 'reason']);
    fill('2026-01-01');
    expect(saveButton(d)).toBeEnabled();
    await submit(d);
    expect(Object.fromEntries(save.mock.calls[0][0])).toEqual({ employmentId: 'emp-fictional', movementId: 'event-1', effectiveDate: '2026-01-01', reason: 'Fictional reason' });
  });

  it('says nothing of the kind for an event that changed only the grade', () => {
    const d = openDialog(vi.fn<Save>());
    expect(d.queryByTestId('benefit-effective-also-changed')).toBeNull();
    expect(d.queryByText(/This movement also changed/)).toBeNull();
  });

  it('keeps Save off for a date that breaks a rule, or without a reason', () => {
    const save = vi.fn<Save>();
    const d = openDialog(save);
    fill('2025-01-01');
    expect(checks()).toEqual(['false', 'true', 'true']);
    expect(saveButton(d)).toBeDisabled();
    fill('2026-07-01');
    expect(checks()).toEqual(['true', 'false', 'true']);
    expect(saveButton(d)).toBeDisabled();
    fill('');
    expect(checks()).toEqual(['false', 'false', 'false']);
    expect(saveButton(d)).toBeDisabled();
    fill('2026-01-01', '   ');
    expect(saveButton(d)).toBeDisabled();
    fireEvent.submit(document.querySelector('form')!);
    expect(save).not.toHaveBeenCalled();
  });

  it('posts the five fields once, then closes, says it saved and draws the page again in its frame', async () => {
    const save = vi.fn<Save>(async () => ({ status: 'saved', message: 'Start date saved: 01-Jan-2026.' }));
    const d = openDialog(save);
    fill('2026-01-01', 'Fictional reason');
    await submit(d);
    expect(save).toHaveBeenCalledTimes(1);
    expect(Object.fromEntries(save.mock.calls[0][0])).toEqual({ employmentId: 'emp-fictional', movementId: 'event-1', effectiveDate: '2026-01-01', reason: 'Fictional reason' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(edge.success).toHaveBeenCalledWith('Start date saved: 01-Jan-2026.');
    expect(edge.redraw).toHaveBeenCalledTimes(1);
  });

  it('shows a refusal in the pop-up and keeps the entries', async () => {
    const d = openDialog(vi.fn<Save>(async () => ({ status: 'refused', message: 'Another event on the same date changes the same details.' })));
    fill('2026-01-01', 'Fictional reason');
    await submit(d);
    expect(d.getByRole('alert')).toHaveTextContent('Another event on the same date changes the same details.');
    expect([dateBox().value, reasonBox().value]).toEqual(['2026-01-01', 'Fictional reason']);
    expect(saveButton(d)).toBeEnabled();
    expect(edge.redraw).not.toHaveBeenCalled();
  });

  it('asks for the closed-payroll confirmation when the server does, and posts it with the same entries', async () => {
    const save = vi.fn<Save>()
      .mockResolvedValueOnce({ status: 'refused', message: 'Payroll for 2025-11 is already closed.', needsClosedPayrollConfirmation: true })
      .mockResolvedValueOnce({ status: 'saved', message: 'Saved.' });
    const d = openDialog(save);
    fill('2025-11-15');
    await submit(d);
    expect(d.getByRole('alert')).toHaveTextContent('Payroll for 2025-11 is already closed.');
    expect(saveButton(d)).toBeDisabled();
    fireEvent.click(d.getByRole('checkbox', { name: w.closedPayrollConfirm }));
    await submit(d);
    expect(save.mock.calls[0][0].has('acknowledgeClosedPayroll')).toBe(false);
    expect(Object.fromEntries(save.mock.calls[1][0])).toMatchObject({ effectiveDate: '2025-11-15', reason: 'Fictional reason', acknowledgeClosedPayroll: '1' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says it could not confirm a save that failed to answer, points at Employment History and never retries', async () => {
    const save = vi.fn<Save>(async () => { throw new Error('network'); });
    const d = openDialog(save);
    fill('2026-01-01');
    await submit(d);
    expect(d.getByRole('alert')).toHaveTextContent(w.uncertain);
    expect(d.getByRole('link', { name: w.openHistory }).getAttribute('href')).toContain('/admin/personnel/emp-fictional');
    expect(saveButton(d)).toBeDisabled();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('stops waiting after the limit; a late "saved" still closes the pop-up and draws the page again', async () => {
    vi.useFakeTimers();
    try {
      let answer: (outcome: BenefitStartDateOutcome) => void = () => undefined;
      const d = openDialog(vi.fn<Save>(() => new Promise((resolve) => { answer = resolve; })), 1000);
      fill('2026-01-01');
      await submit(d);
      expect(d.queryByRole('alert')).toBeNull();
      await act(async () => { vi.advanceTimersByTime(1000); });
      expect(d.getByRole('alert')).toHaveTextContent(w.uncertain);
      await act(async () => { answer({ status: 'saved', message: 'Saved.' }); });
      expect(edge.redraw).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

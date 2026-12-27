/** Board c464e05a — Payroll > Transaction Submission: HR's page of one confirmed submission, in a real browser with the app's own
 * styles, on a screen of 1280 and on one of 390, in every theme. What the server decides is proved against the database
 * (test/payroll-txn-submission-cycle-c464e05a.test.ts); here a small stand-in answers as it would, a moment later, and the page
 * is drawn again from it as the app does. What only a browser can say:
 *  - THE FORM HOLDS STILL: from no payroll cycle to the transfer no field, button or line of words moves, changes size,
 *    disappears or comes back. Looked at on every frame, so a jump that is over again before a step ends counts as well;
 *  - nothing can be checked before a payroll cycle is chosen, a closed one cannot be, and after another choice the check found
 *    earlier is greyed out and transfers nothing;
 *  - everything fits, in the languages with the longest words too, and no words are cut off out of reach.
 * Every company, person and payroll cycle is invented. */
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup } from '@testing-library/react';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import '../app/globals.css';
import '../app/atelier.css';
import { click, fits, mount, one, watching } from './helpers/transaction-submission-browser';

const server = vi.hoisted(() => ({ review: vi.fn(), edit: vi.fn(), lookup: vi.fn(), redraw: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: server.redraw, refresh: vi.fn() }), usePathname: () => '/payroll/transaction-submission/sub-1', useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../app/payroll/transaction-submission/actions', () => ({
  submissionLookupAction: server.lookup, submissionEditAction: server.edit, submissionAttachmentAction: vi.fn(), submissionReviewAction: server.review, submissionSettingsAction: vi.fn(),
}));

const { HeaderEditor, TransferPanel } = await import('../app/payroll/transaction-submission/submission-client');

type Words = typeof en.payroll.transactionSubmission;
type Panel = Parameters<typeof TransferPanel>[0];
const T = en.payroll.transactionSubmission;
const LANGUAGES = [['en', en], ['ms', ms], ['zh', zh], ['ta', ta], ['th', th], ['vi', vi_]] as const;
const WIDTHS = [1280, 390] as const, THEMES = ['atelier', 'classic', 'monolith'] as const;
const SIZES = THEMES.flatMap((theme) => WIDTHS.map((width) => [theme, width] as const));
const CYCLES = [{ id: 'c-month', name: 'Fictional Monthly Payroll', state: 'open' as const }, { id: 'c-comm', name: 'Fictional Commission and Incentive Payroll of the sales offices', state: 'processed' as const },
  { id: 'c-off', name: 'Fictional Advance', state: 'closed' as const }];
const FOUND = (id: string, over: object = {}): Panel['check'] => ({ id, finished: true, checkedBy: 'Fictional Payroll Administrator', checkedAt: '2026-11-20T03:15:00.000Z', rows: 12, employees: 4, total: '18450.00',
  valid: { rows: 12, employees: 4, total: '18450.00' }, invalid: { rows: 0, total: '0.00' }, problems: [], same: 0, ...over });
const soon = <V,>(value: V) => new Promise<V>((done) => { setTimeout(() => done(value), 60); });

/** The submission as the server has it, and the page drawn from it. `redraw` draws it again, as a save and the running job do. */
let stored: Panel, redraw: () => void;
function Page({ children }: { children?: ReactNode }) {
  const [props, setProps] = useState(stored);
  redraw = () => setProps({ ...stored });
  return <div className="rounded-lg border border-border p-4"><TransferPanel {...props} />{children}</div>;
}
const serverSays = async (over: Partial<Panel>) => { stored = { ...stored, ...over }; await act(async () => { redraw(); }); };

beforeEach(() => {
  redraw = () => {};
  stored = { id: 'sub-1', version: 4, company: 'Fictional Alpha Trading Sdn Bhd', payMonth: '2026-11', choices: { cycles: CYCLES, regular: 'open', offersRegular: false }, savedCycle: null, cycle: T.cycleNotChosen,
    check: null, checkRunning: false, transferRunning: false, openRows: 12, transferredRows: 0 };
  // As the service: a check saves the choice and runs in the background; the page is then drawn from what is stored.
  server.review.mockReset().mockImplementation(async (p: { op: string; payrollCycleId?: string }) => {
    if (p.op === 'check') stored = { ...stored, version: stored.version + 1, savedCycle: p.payrollCycleId!, cycle: CYCLES.find((c) => c.id === p.payrollCycleId)!.name, checkRunning: true, check: { ...FOUND('running')!, finished: false, rows: 3 } };
    if (p.op === 'transfer') stored = { ...stored, version: stored.version + 1, transferRunning: true };
    return soon({ ok: true, jobId: 'job-1' });
  });
  server.redraw.mockReset().mockImplementation(() => redraw());
  server.lookup.mockReset().mockImplementation(async (p: { payPeriod: string }) => soon({ ok: true, monthOpen: p.payPeriod !== '2026-10' }));
  server.edit.mockReset().mockImplementation(async () => soon({ ok: true, version: 5, duplicates: 0 }));
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const PANEL = '[data-transfer-panel]';
/** Everything of the form but what the check found, which stands last: the title, each field with its words, the line of the
 *  chosen payroll, both buttons, the status and the reason with its button. */
const PARTS = ['h2', '[data-send-row]', '[data-send-row] label', 'select', '[data-cycle-state]', '[data-check]', '[data-transfer]', '[data-send-status]', '[data-send-reason]', 'textarea', '[data-return]'].join(', ');
const select = () => one<HTMLSelectElement>('[data-cycle-select]'), checkButton = () => one<HTMLButtonElement>('[data-check]'), sendButton = () => one<HTMLButtonElement>('[data-transfer]');
const choose = async (id: string) => { await page.elementLocator(select()).selectOptions(id); await vi.waitFor(() => expect(select().value).toBe(id)); };
const status = (words: string) => vi.waitFor(() => expect(one('[data-send-status]').textContent).toContain(words), { timeout: 5000 });
/** What can be pressed: the payroll cycle, the check and the transfer. */
const usable = () => [select(), checkButton(), sendButton()].map((x) => !x.disabled);
/** The words of a button stand inside it, on its whole height. */
const readable = () => {
  for (const b of document.querySelectorAll<HTMLElement>(`${PANEL} button`)) {
    expect(b.scrollHeight, `"${b.textContent}" is higher than its button`).toBeLessThanOrEqual(b.clientHeight + 1);
    expect(b.scrollWidth, `"${b.textContent}" is wider than its button`).toBeLessThanOrEqual(b.clientWidth + 1);
  }
};
/** The words of a place that keeps its height: seen at once, or at least within reach by scrolling it. */
const within = (selector: string) => { const box = one(selector); expect(box.scrollHeight, `"${box.textContent}" does not fit its place`).toBeLessThanOrEqual(box.clientHeight + 1); };

describe('HR chooses the payroll cycle', () => {
  it.each(SIZES)('%s at %i: from no choice to the transfer nothing moves', async (theme, width) => {
    const main = await mount(theme, width, <Page />);
    fits(main);
    // Not chosen yet: nothing can be checked or transferred, and the closed payroll is shown but cannot be chosen.
    expect(select().value).toBe('');
    expect([...select().options].map((o) => [o.textContent, o.disabled])).toEqual([[T.choose, false], ['Fictional Monthly Payroll (Open)', false],
      ['Fictional Commission and Incentive Payroll of the sales offices (Processed, still open)', false], ['Fictional Advance (Closed)', true]]);
    expect(one('[data-cycle-state]').textContent).toBe(T.cycleHint);
    expect(usable()).toEqual([true, false, false]);
    readable();
    const watch = watching(PANEL, PARTS);
    const steps = async (step: string) => { await watch.still(step); within('[data-send-status]'); within('[data-cycle-state]'); readable(); fits(main); };

    await choose('c-month');
    expect(one('[data-cycle-state]').textContent).toBe(T.periodAccepts);
    expect(usable()).toEqual([true, true, false]);
    await steps('a payroll cycle chosen');

    // Refused: said in its place, and the choice stays.
    server.review.mockImplementationOnce(async () => soon({ ok: false, code: 'stale' }));
    await click(checkButton());
    await status(T.error.stale);
    expect(select().value).toBe('c-month');
    await steps('a refused check');

    await click(checkButton());
    await status('Checking 3 of 12 rows');
    expect(server.review).toHaveBeenLastCalledWith({ op: 'check', payrollCycleId: 'c-month', id: 'sub-1', expectedVersion: 4, reason: undefined });
    expect(usable()).toEqual([false, false, false]);
    await steps('the check runs');

    await serverSays({ checkRunning: false, check: FOUND('check-1') });
    await status('Checked by Fictional Payroll Administrator');
    expect([usable(), sendButton().textContent, one('[data-check-result]').getAttribute('data-check-result')]).toEqual([[true, true, true], 'Transfer all 12 rows', 'current']);
    expect(one('[data-check-facts]').textContent).toContain('Fictional Monthly Payroll');
    await steps('the check found every row valid');

    // Another payroll: what was found is about the first one, so it is greyed out and nothing can be transferred.
    await choose('c-comm');
    await status(T.cycleChangedCheckAgain);
    expect([usable(), one('[data-check-result]').getAttribute('data-check-result')]).toEqual([[true, true, false], 'old']);
    await steps('another payroll cycle chosen');
    // Back to the one that was checked: it can be transferred again.
    await choose('c-month');
    await status('Checked by');
    expect(usable()).toEqual([true, true, true]);
    await steps('the checked payroll cycle chosen again');

    await choose('c-comm');
    await click(checkButton());
    await status('Checking 3 of 12 rows');
    await steps('the second check runs');
    await serverSays({ checkRunning: false, check: FOUND('check-2', { valid: { rows: 10, employees: 3, total: '15000.00' }, invalid: { rows: 2, total: '3450.00' }, problems: [{ problem: 'notEmployed', rows: 2 }], same: 1 }) });
    await status('Checked by');
    expect(sendButton().textContent).toBe('Transfer the 10 valid rows');
    await steps('the second check left rows out');

    await click(sendButton());
    await status(T.transferProgress);
    expect(server.review).toHaveBeenLastCalledWith({ op: 'transfer', checkId: 'check-2', validOnly: true, id: 'sub-1', expectedVersion: 6, reason: undefined });
    expect(usable()).toEqual([false, false, false]);
    await steps('the transfer runs');
    watch.stop();
  });

  it.each(LANGUAGES)('in %s the words fit, at 1280 and at 390', async (locale, messages) => {
    const words = messages.payroll.transactionSubmission as Words;
    for (const width of WIDTHS) for (const theme of THEMES) {
      const at = `${locale} ${theme} ${width}`, first = stored;
      const main = await mount(theme, width, <Page />, locale, messages);
      const watch = watching(PANEL, PARTS);
      const steps = async (step: string) => { await watch.still(`${at}: ${step}`); within('[data-send-status]'); within('[data-cycle-state]'); readable(); fits(main); };
      await steps('nothing chosen');
      await choose('c-month');
      await steps('chosen');
      await serverSays({ savedCycle: 'c-month', cycle: 'Fictional Monthly Payroll', check: FOUND('check-1', { valid: { rows: 10, employees: 3, total: '15000.00' }, invalid: { rows: 2, total: '3450.00' } }) });
      expect(checkButton().textContent).toBe(words.checkAgain);
      await steps('checked');
      await choose('c-comm');
      await status(words.cycleChangedCheckAgain);
      await steps('changed after the check');
      // Its payroll was closed meanwhile: said in the same place.
      await serverSays({ choices: { ...stored.choices, cycles: CYCLES.map((c) => ({ ...c, state: 'closed' as const })) } });
      expect([one('[data-cycle-state]').textContent, usable()]).toEqual([words.cycleClosed, [true, false, false]]);
      await steps('closed meanwhile');
      watch.stop();
      cleanup();
      stored = first;
    }
  });

  it('sets the choice beside its two buttons on a desktop, as in the approved picture, and one below the other on a phone', async () => {
    for (const width of WIDTHS) {
      await mount('atelier', width, <Page />);
      const [field, checks, sends] = [select(), checkButton(), sendButton()].map((x) => x.getBoundingClientRect());
      if (width === 1280) {
        expect([checks.top, sends.top].map((n) => Math.abs(n - field.top) <= 2), 'in one line').toEqual([true, true]);
        expect(checks.left).toBeGreaterThan(field.right);
        expect(sends.left).toBeGreaterThan(checks.right);
      } else {
        expect(checks.top).toBeGreaterThan(field.bottom);
        expect(sends.top).toBeGreaterThan(checks.bottom);
      }
      cleanup();
    }
  });

  it('says that the saved payroll cycle is no longer in use, and takes another one', async () => {
    stored = { ...stored, savedCycle: 'c-gone', cycle: 'Fictional Old Payroll', check: FOUND('check-1') };
    await mount('atelier', 1280, <Page />);
    expect([select().value, one('[data-cycle-state]').textContent, usable()]).toEqual(['', T.error.cycle, [true, false, false]]);
    const watch = watching(PANEL, PARTS);
    await choose('c-month');
    expect(usable()).toEqual([true, true, false]);
    await watch.still('another one chosen');
    watch.stop();
  });
});

describe('the submitter changes the payroll month of a submission', () => {
  it.each(SIZES)('%s at %i: whether the month takes transactions is said in its place, without a payroll cycle', async (theme, width) => {
    const config = { id: 'cfg-1', name: 'Fictional sites', cutoffDay: 20, afterCutoff: 'late', limited: false, companyIds: ['c-a'] };
    const main = await mount(theme, width, <HeaderEditor id="sub-1" version={4} company="Fictional Alpha Trading Sdn Bhd" companyId="c-a" configs={[config] as never} configId="cfg-1" payPeriod="2026-11" monthOpen
      description={null} importing={false} today="2026-11-18" />);
    expect(main.textContent).not.toMatch(/cycle|Regular payroll/i);
    const month = one<HTMLInputElement>('input[type="month"]'), save = one<HTMLButtonElement>('[data-header-editor] button');
    const watch = watching('[data-header-editor]', 'label, select, input, button, [data-header-status]');
    await page.elementLocator(month).fill('2026-10');
    await vi.waitFor(() => expect(one('[data-month-closed]').textContent).toBe(T.error.periodClosed));
    expect(save.disabled).toBe(true);
    await watch.still('a closed month');
    within('[data-header-status]');
    await page.elementLocator(month).fill('2026-12');
    await vi.waitFor(() => expect(save.disabled).toBe(false));
    expect(document.querySelector('[data-month-closed]')).toBeNull();
    await watch.still('an open month');
    await click(save);
    await vi.waitFor(() => expect(server.edit).toHaveBeenCalledWith({ op: 'header', id: 'sub-1', expectedVersion: 4, configId: 'cfg-1', payPeriod: '2026-12', description: '' }));
    await watch.still('saved');
    watch.stop();
    fits(main);
  });
});

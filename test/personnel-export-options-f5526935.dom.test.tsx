/** Board f5526935 — Personnel Management › Export as "Export employees": an Export scope dropdown (with how many employees
 * each scope covers), a File format dropdown (Excel only), a line saying what will happen, and Export / Cancel. Layout
 * only: these tests pin that Export starts exactly the request each line started before (the same download address
 * fetched the same way, or the same `params` posted to the same action), for an ordinary listing and for an identity
 * search; that an empty scope cannot be chosen; that a second submission is still refused; and that Cancel starts
 * nothing. Real component, fictional data. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import { PersonnelExportOptions } from '../app/admin/personnel/export-options';
import { aiReviewDomHtml, captureAiReviewScreenshots } from './helpers/ai-review-screenshots';

const controls = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => controls }));
const notices = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: notices }));

const PAGE_HREF = '/admin/personnel/export?companies=fixture-company&bucket=active&mode=page&page=2&size=25&cols=code,name,department';
const ALL_HREF = '/admin/personnel/export?search=' + 'a'.repeat(43) + '&mode=all';
const ALL_PARAMS = 'companies=fixture-company&bucket=active';

type Props = Parameters<typeof PersonnelExportOptions>[0];
/** An ordinary listing: All Employee Details is prepared in the background from the listing's query string. */
const listing = (props: Partial<Props> = {}): Props => ({
  pageHref: PAGE_HREF, allHref: null, allParams: ALL_PARAMS, startAll: vi.fn(async () => '/admin/personnel/exports?job=fixture-job'),
  hasPage: true, hasEmployees: true, pageCount: 25, allCount: 1240, ...props,
});
/** An identity search: All Employee Details stays the direct download of its small result. */
const identitySearch = (props: Partial<Props> = {}) => listing({ allHref: ALL_HREF, allParams: null, allCount: 3, pageCount: 3, ...props });

type Messages = typeof en;
function open(props: Props, messages: Messages = en, locale = 'en') {
  const view = render(<NextIntlClientProvider locale={locale} messages={messages}><PersonnelExportOptions {...props}/></NextIntlClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: messages.people.list.exportXlsx }));
  return { view, dialog: screen.getByRole('dialog') };
}
const scope = () => screen.getByRole('combobox', { name: 'Export scope' }) as HTMLSelectElement;
const exportControl = (dialog: HTMLElement, name = 'Export') =>
  within(dialog).queryByRole('link', { name }) ?? within(dialog).getByRole('button', { name });
/** The line under the dropdowns: shown in the window and read as the Export control's description. */
function expectConfirmation(dialog: HTMLElement, text: string, exportName = 'Export') {
  expect(within(dialog).getByText(text)).toBeVisible();
  expect(exportControl(dialog, exportName)).toHaveAccessibleDescription(text);
}

let fetcher: ReturnType<typeof vi.fn>;
beforeEach(() => {
  controls.push.mockReset();
  fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    new Response('xlsx', { headers: { 'Content-Disposition': 'attachment; filename="employees-2026-12-15.xlsx"' } }));
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('URL', class extends URL { static createObjectURL = () => 'blob:personnel'; static revokeObjectURL = () => {}; });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); notices.success.mockReset(); notices.error.mockReset(); });

/** What the old "Export Current Page Information" / identity-search "Export All Employee Details" link fetched. */
function expectDownloadOf(href: string) {
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [target, init] = fetcher.mock.calls[0];
  expect(String(target)).toBe(new URL(href, location.href).href);
  expect(new URL(String(target)).searchParams.has('format')).toBe(false);
  expect(init).toEqual({ cache: 'no-store', redirect: 'error' });
}

describe('f5526935 Export employees dialog', () => {
  it('shows both scopes with their counts, the one format and what will happen, in English', () => {
    const { dialog } = open(listing());
    expect(within(dialog).getByRole('heading', { name: 'Export employees' })).toBeVisible();
    expect([...scope().options].map((option) => [option.value, option.text, option.disabled])).toEqual([
      ['page', 'Current page information (25 employees)', false],
      ['all', 'All employee details (1,240 employees matching your filters)', false],
    ]);
    expect(scope().value).toBe('page');
    const format = screen.getByRole('combobox', { name: 'File format' }) as HTMLSelectElement;
    expect([...format.options].map((option) => [option.value, option.text])).toEqual([['xlsx', 'Excel (.xlsx)']]);
    // The format is never sent anywhere: no field name, no route parameter.
    expect(format).not.toHaveAttribute('name');
    expectConfirmation(dialog, 'You will download the current page as an Excel file.');
    fireEvent.change(scope(), { target: { value: 'all' } });
    expectConfirmation(dialog,
      'All employee details are prepared in the background. Download the file from Prepared exports when it is ready.');
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeVisible();
    expect(within(dialog).getByRole('link', { name: 'Prepared exports' })).toHaveAttribute('href', '/admin/personnel/exports');
    // The old top Close button is now Cancel; nothing else closes or exports.
    expect(within(dialog).queryByRole('button', { name: 'Close' })).toBeNull();
  });

  it('Current page information downloads the same address the old link did, for a listing and an identity search', async () => {
    for (const props of [listing(), identitySearch()]) {
      const { dialog } = open(props);
      expect(scope().value).toBe('page');
      const control = exportControl(dialog);
      expect(control).toHaveAttribute('href', PAGE_HREF);
      fireEvent.click(control);
      await waitFor(() => expect(notices.success).toHaveBeenCalled());
      expectDownloadOf(PAGE_HREF);
      expect(props.startAll).not.toHaveBeenCalled();
      expect(controls.push).not.toHaveBeenCalled();
      cleanup(); fetcher.mockClear(); notices.success.mockReset();
    }
  });

  it('All employee details queues the listing filters through the same action and opens Prepared exports', async () => {
    const props = listing();
    const { dialog } = open(props);
    fireEvent.change(scope(), { target: { value: 'all' } });
    expect(within(dialog).queryByRole('link', { name: 'Export' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(controls.push).toHaveBeenCalledWith('/admin/personnel/exports?job=fixture-job'));
    expect(props.startAll).toHaveBeenCalledTimes(1);
    const form = (props.startAll as ReturnType<typeof vi.fn>).mock.calls[0][0] as FormData;
    // Exactly the old payload: the listing's query string and nothing else (no format field).
    expect([...form.entries()]).toEqual([['params', ALL_PARAMS]]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('keeps the Prepared exports check: an answer that is not Prepared exports never navigates', async () => {
    const props = listing({ startAll: vi.fn(async () => 'https://elsewhere.invalid/') });
    const { dialog } = open(props);
    fireEvent.change(scope(), { target: { value: 'all' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(props.startAll).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Export' })).toBeEnabled());
    expect(controls.push).not.toHaveBeenCalled();
  });

  it('All employee details of an identity search downloads the same address the old link did', async () => {
    const props = identitySearch();
    const { dialog } = open(props);
    expect([...scope().options].map((option) => option.text)).toEqual([
      'Current page information (3 employees)', 'All employee details (3 employees matching your filters)']);
    fireEvent.change(scope(), { target: { value: 'all' } });
    // Not prepared in the background here, so the line says it downloads.
    expectConfirmation(dialog, 'You will download all employee details as an Excel file.');
    const control = exportControl(dialog);
    expect(control).toHaveAttribute('href', ALL_HREF);
    fireEvent.click(control);
    await waitFor(() => expect(notices.success).toHaveBeenCalled());
    expectDownloadOf(ALL_HREF);
    expect(props.startAll).not.toHaveBeenCalled();
  });

  it('refuses a second submission while the first is still being queued', async () => {
    let answer!: (href: string) => void;
    const props = listing({ startAll: vi.fn(() => new Promise<string>((done) => { answer = done; })) });
    const { dialog } = open(props);
    fireEvent.change(scope(), { target: { value: 'all' } });
    const button = within(dialog).getByRole('button', { name: 'Export' });
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeDisabled());
    fireEvent.click(button);
    expect(props.startAll).toHaveBeenCalledTimes(1);
    answer('/admin/personnel/exports?job=fixture-job');
    await waitFor(() => expect(controls.push).toHaveBeenCalledTimes(1));
    expect(props.startAll).toHaveBeenCalledTimes(1);
  });

  it('refuses a second download while the first is still running', async () => {
    let answer!: (response: Response) => void;
    fetcher.mockImplementation(() => new Promise<Response>((done) => { answer = done; }));
    const { dialog } = open(listing());
    const control = exportControl(dialog);
    fireEvent.click(control);
    fireEvent.click(control);
    expect(control).toHaveAttribute('aria-busy', 'true');
    expect(fetcher).toHaveBeenCalledTimes(1);
    answer(new Response('xlsx', { headers: { 'Content-Disposition': 'attachment; filename="employees.xlsx"' } }));
    await waitFor(() => expect(control).toHaveAttribute('aria-busy', 'false'));
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('cannot choose a scope with no employees, and says why', () => {
    // No rows on this page (for example a page past the end): only All employee details can be chosen.
    const { dialog } = open(listing({ hasPage: false, pageCount: 0 }));
    expect([...scope().options].map((option) => [option.value, option.text, option.disabled])).toEqual([
      ['page', 'Current page information · No employee information to export', true],
      ['all', 'All employee details (1,240 employees matching your filters)', false],
    ]);
    expect(scope().value).toBe('all');
    expect(within(dialog).getByRole('button', { name: 'Export' })).toBeEnabled();
    cleanup();

    // Drafts only on the page and no employee matches: Current page information only.
    const drafts = open(listing({ hasEmployees: false, allCount: 0, pageCount: 2 }));
    expect([...scope().options].map((option) => [option.value, option.text, option.disabled])).toEqual([
      ['page', 'Current page information (2 employees)', false],
      ['all', 'All employee details · No employee information to export', true],
    ]);
    expect(scope().value).toBe('page');
    expect(exportControl(drafts.dialog)).toHaveAttribute('href', PAGE_HREF);
    cleanup();

    // Nothing to export at all: both options are disabled, Export is disabled and the line says why.
    const props = listing({ hasPage: false, hasEmployees: false, pageCount: 0, allCount: 0 });
    const empty = open(props);
    expect([...scope().options].every((option) => option.disabled)).toBe(true);
    const button = within(empty.dialog).getByRole('button', { name: 'Export' });
    expect(button).toBeDisabled();
    expectConfirmation(empty.dialog, 'No employee information to export');
    fireEvent.click(button);
    expect(fetcher).not.toHaveBeenCalled();
    expect(props.startAll).not.toHaveBeenCalled();
  });

  it('Cancel and Escape close the window and start nothing', async () => {
    const user = userEvent.setup();
    const props = listing();
    open(props);
    fireEvent.change(scope(), { target: { value: 'all' } });
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(props.startAll).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
    expect(controls.push).not.toHaveBeenCalled();
  });

  it('works from the keyboard, in reading order, with labelled controls', async () => {
    const user = userEvent.setup();
    const props = listing();
    render(<NextIntlClientProvider locale="en" messages={en}><PersonnelExportOptions {...props}/></NextIntlClientProvider>);
    await user.tab();
    expect(screen.getByRole('button', { name: 'Export' })).toHaveFocus();
    await user.keyboard('{Enter}');
    const dialog = screen.getByRole('dialog', { name: 'Export employees' });
    expect(scope()).toHaveFocus();
    await user.selectOptions(scope(), 'all');
    await user.tab();
    expect(screen.getByRole('combobox', { name: 'File format' })).toHaveFocus();
    await user.tab();
    expect(within(dialog).getByRole('button', { name: 'Export' })).toHaveFocus();
    await user.tab();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.tab();
    expect(within(dialog).getByRole('link', { name: 'Prepared exports' })).toHaveFocus();
    await user.tab({ shift: true });
    await user.tab({ shift: true });
    await user.keyboard('{Enter}');
    await waitFor(() => expect(controls.push).toHaveBeenCalledWith('/admin/personnel/exports?job=fixture-job'));
    expect(props.startAll).toHaveBeenCalledTimes(1);
  });

  it('reads in Malay', () => {
    const { dialog } = open(listing(), ms as unknown as Messages, 'ms');
    expect(within(dialog).getByRole('heading', { name: 'Eksport pekerja' })).toBeVisible();
    const select = within(dialog).getByRole('combobox', { name: 'Skop eksport' }) as HTMLSelectElement;
    expect([...select.options].map((option) => option.text)).toEqual([
      'Maklumat halaman semasa (25 pekerja)', 'Semua butiran pekerja (1,240 pekerja yang sepadan dengan penapis anda)']);
    expect(within(dialog).getByRole('combobox', { name: 'Format fail' })).toHaveDisplayValue('Excel (.xlsx)');
    expectConfirmation(dialog, 'Anda akan memuat turun halaman semasa sebagai fail Excel.', 'Eksport');
    expect(within(dialog).getByRole('button', { name: 'Batal' })).toBeVisible();
  });

  // Browser evidence is a CI-only operation (a no-op elsewhere): it cold-compiles the application CSS, loads the shipped
  // script fonts and captures desktop (1440 px) and phone (390 px) viewports. 120 s is the bounded browser budget the
  // existing Personnel capture cases use (test/personnel-list-table.dom.test.tsx).
  it('captures the dialog in desktop and phone viewports, in English and Malay', async () => {
    open(listing());
    fireEvent.change(scope(), { target: { value: 'all' } });
    await captureAiReviewScreenshots(aiReviewDomHtml(document.body), 'en', 'feedback-personnel-export-choices',
      'Actual Personnel Export employees dialog (f5526935) with fictional counts; real component; no installed acceptance', 'atelier');
    cleanup();
    open(listing(), ms as unknown as Messages, 'ms');
    await captureAiReviewScreenshots(aiReviewDomHtml(document.body), 'ms', 'feedback-personnel-export-choices-ms',
      'Actual Personnel Export employees dialog (f5526935) in Malay with fictional counts; real component; no installed acceptance', 'atelier');
  }, 120_000);
});

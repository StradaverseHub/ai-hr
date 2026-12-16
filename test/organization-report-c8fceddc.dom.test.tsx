/**
 * Board c8fceddc (plan revision 3) — the Export report window, driven through real events: the global and per-group
 * Select all / Deselect all and their counts, the one preview table, the preview following the ticks, the disabled
 * states (nothing optional ticked, no matching company, too many rows) and what Download posts.
 *
 * The network is the only stand-in: fetch answers as the route does (the route itself is exercised against the
 * database in organization-report-route-c8fceddc.test.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import { OrganizationReportDialog, type OrganizationReportFilters } from '../components/organization-report-dialog';
import type { OrganizationReportPreview } from '../lib/organization-report';

const PREVIEW: OrganizationReportPreview = {
  headers: ['Company code', 'Legal name', 'Reg. no.', 'Bank', 'EPF (KWSP) - Status'],
  groups: ['general', 'general', 'general', 'bank', 'statutory'],
  rows: [
    ['CHB', 'Cendana Fictional Berhad', '201801000123', 'Maybank', 'Configured'],
    ['CHCE', 'Cendana Fictional Sdn Bhd', '201901004567', 'CIMB Bank', 'Configured'],
    ['CHCE', 'Cendana Fictional Sdn Bhd', '201901004567', 'Public Bank', 'Configured'],
  ],
  rowCount: 13,
  companyCount: 12,
  columnCount: 5,
  rowLimit: 65_535,
  tooMany: false,
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
let fetchMock: ReturnType<typeof vi.fn>;

function open(props: Partial<{ filters: OrganizationReportFilters; companyCount: number; payrollOn: boolean }> = {}) {
  render(
    <NextIntlClientProvider locale="en" messages={en as never}>
      <OrganizationReportDialog
        filters={props.filters ?? { q: 'holdings', status: 'active' }}
        companyCount={props.companyCount ?? 12}
        payrollOn={props.payrollOn ?? true}
      />
    </NextIntlClientProvider>,
  );
  return userEvent.setup();
}
const dialog = () => screen.getByTestId('organization-report-dialog');
const count = (group: string) => screen.getByTestId(`organization-report-count-${group}`).textContent;
const groupBox = (group: string) => dialog().querySelector(`[data-report-group="${group}"]`) as HTMLElement;
const button = (name: string | RegExp) => within(dialog()).getByRole('button', { name });
const requestedFields = (call: unknown[]) => new URL(String(call[0]), 'http://localhost').searchParams.get('fields')!.split(',');

beforeEach(() => {
  fetchMock = vi.fn(async () => json(PREVIEW));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Organisation report window', () => {
  it('opens from Export report and states the applied filters and the total across all pages', async () => {
    const user = open({ filters: { q: 'holdings', status: 'active' }, companyCount: 12 });
    await user.click(screen.getByRole('button', { name: 'Export report' }));
    expect(within(dialog()).getByRole('heading', { name: 'Export organisation report' })).toBeInTheDocument();
    expect(screen.getByTestId('organization-report-filters').textContent).toBe(
      'Uses the filters you applied: Search “holdings” · Status: Active · Statutory: All statutory statuses · 12 companies match (all pages)',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('starts with the seven listing columns ticked and the two always-first columns fixed', async () => {
    const user = open();
    await user.click(screen.getByRole('button', { name: 'Export report' }));
    expect(count('general')).toBe('· 7 of 22 selected');
    expect(count('bank')).toBe('· 0 of 16 selected');
    expect(count('statutory')).toBe('· 0 of 5 selected');
    const code = within(dialog()).getByRole('checkbox', { name: 'Company code (always)' });
    expect(code).toBeChecked();
    expect(code).toBeDisabled();
    expect(within(dialog()).getByRole('checkbox', { name: 'Legal name (always)' })).toBeDisabled();
    expect(within(dialog()).getByRole('checkbox', { name: 'Reg. no.' })).toBeChecked();
    expect(within(dialog()).getByRole('checkbox', { name: 'City' })).not.toBeChecked();
    expect(screen.getByTestId('organization-report-footer').textContent).toBe('7 fields ticked · 7 columns · Excel 97-2003 (.xls)');
  });

  it('selects and clears one group, or every field at once, and keeps the counts and footer right', async () => {
    const user = open();
    await user.click(screen.getByRole('button', { name: 'Export report' }));
    await user.click(within(groupBox('bank')).getByRole('button', { name: 'Select all' }));
    expect(count('bank')).toBe('· 16 of 16 selected');
    expect(count('general')).toBe('· 7 of 22 selected');
    await user.click(within(groupBox('bank')).getByRole('button', { name: 'Deselect all' }));
    expect(count('bank')).toBe('· 0 of 16 selected');

    await user.click(button('Select all fields'));
    expect([count('general'), count('bank'), count('statutory')]).toEqual(['· 22 of 22 selected', '· 16 of 16 selected', '· 5 of 5 selected']);
    // 43 fields; 66 columns because each statutory field becomes one column per body where it applies.
    expect(screen.getByTestId('organization-report-footer').textContent).toBe('43 fields ticked · 66 columns · Excel 97-2003 (.xls)');

    await user.click(button('Deselect all fields'));
    expect([count('general'), count('bank'), count('statutory')]).toEqual(['· 2 of 22 selected', '· 0 of 16 selected', '· 0 of 5 selected']);
    expect(within(dialog()).getByRole('checkbox', { name: 'Company code (always)' })).toBeChecked();
    expect(button('Preview')).toBeDisabled();
    expect(button('Download Excel (.xls)')).toBeDisabled();
    expect(within(dialog()).getByText(/Tick at least one field besides Company code and Legal name/)).toBeInTheDocument();
  });

  it('offers Default payroll cycle only while Payroll is on', async () => {
    const user = open({ payrollOn: false });
    await user.click(screen.getByRole('button', { name: 'Export report' }));
    expect(count('general')).toBe('· 7 of 21 selected');
    expect(within(dialog()).queryByRole('checkbox', { name: 'Default payroll cycle' })).toBeNull();
  });

  it('keeps Preview and Download unavailable and says so when no company matches', async () => {
    const user = open({ companyCount: 0 });
    await user.click(screen.getByRole('button', { name: 'Export report' }));
    expect(within(dialog()).getByText(/No companies match the search and filters/)).toBeInTheDocument();
    expect(button('Preview')).toBeDisabled();
    expect(button('Download Excel (.xls)')).toBeDisabled();
  });

  it('previews one table of the first rows, then follows the ticks', async () => {
    const user = open({ filters: { q: 'holdings', status: 'active', statutory: 'missing', sort: 'code' } });
    await user.click(screen.getByRole('button', { name: 'Export report' }));
    await user.click(button('Preview'));
    await waitFor(() => expect(screen.getByTestId('organization-report-preview')).toBeInTheDocument());
    expect(within(dialog()).getAllByRole('table')).toHaveLength(1);
    const table = screen.getByTestId('organization-report-preview');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(PREVIEW.headers);
    expect(within(table).getAllByRole('row')).toHaveLength(1 + PREVIEW.rows.length);
    expect(screen.getByTestId('organization-report-caption').textContent).toBe(
      '1 sheetPreview of the first 3 rows · 13 rows from 12 companies · 5 columns. Scroll sideways for more columns.',
    );
    expect(within(dialog()).getByText('… and 10 more rows in the file')).toBeInTheDocument();
    expect(screen.getByTestId('organization-report-footer').textContent).toBe('7 fields ticked · 7 columns · 13 rows on one sheet · Excel 97-2003 (.xls)');

    const first = new URL(String(fetchMock.mock.calls[0][0]), 'http://localhost');
    expect(first.pathname).toBe('/admin/organization/report');
    expect(Object.fromEntries([...first.searchParams].filter(([k]) => k !== 'fields'))).toEqual({ q: 'holdings', status: 'active', statutory: 'missing', sort: 'code' });
    expect(requestedFields(fetchMock.mock.calls[0])).toContain('general.registrationNo');

    await user.click(within(dialog()).getByRole('checkbox', { name: 'Reg. no.' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2), { timeout: 2000 });
    expect(requestedFields(fetchMock.mock.calls[1])).not.toContain('general.registrationNo');
  });

  it('refuses Download and says why when the rows would not fit one sheet', async () => {
    fetchMock.mockImplementation(async () => json({ ...PREVIEW, rowCount: 70_000, tooMany: true }));
    const user = open();
    await user.click(screen.getByRole('button', { name: 'Export report' }));
    await user.click(button('Preview'));
    await waitFor(() => expect(within(dialog()).getByRole('alert')).toHaveTextContent('This report would have 70,000 rows, more than the 65,535'));
    expect(button('Download Excel (.xls)')).toBeDisabled();
  });

  it('downloads by posting the ticked fields and the applied filters, and shows a refusal from the server', async () => {
    const created = vi.fn(() => 'blob:report');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() }));
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    fetchMock.mockImplementation(async () => new Response('xls', {
      status: 200,
      headers: { 'Content-Type': 'application/vnd.ms-excel', 'Content-Disposition': 'attachment; filename="organization-report-2026-12-16.xls"; filename*=UTF-8\'\'organization-report-2026-12-16.xls' },
    }));
    const user = open({ filters: { q: 'holdings', status: 'active' } });
    await user.click(screen.getByRole('button', { name: 'Export report' }));
    await user.click(button('Download Excel (.xls)'));
    await waitFor(() => expect(clicked).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/admin/organization/report');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      fields: ['general.companyCode', 'general.legalName', 'general.registrationNo', 'general.statutoryStatus',
        'general.displayGroup', 'general.parentCompany', 'general.companyStatus'],
      q: 'holdings', status: 'active',
    });
    expect(created).toHaveBeenCalledTimes(1);

    fetchMock.mockImplementation(async () => json({ error: 'Narrow the search or filters, then export again.' }, 413));
    await user.click(button('Download Excel (.xls)'));
    await waitFor(() => expect(within(dialog()).getByRole('alert')).toHaveTextContent('Narrow the search or filters, then export again.'));
    expect(clicked).toHaveBeenCalledTimes(1);
  });
});

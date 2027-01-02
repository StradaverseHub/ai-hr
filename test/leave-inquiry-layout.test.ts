/**
 * Feedback 026e16b9 — the leave screens HR reads use the page's width, and only presentation was touched.
 *
 * 0c66303a removed the two screens this file measured (Employee Balances and Employee Leave Record) and the strip of tabs between them.
 * What it protects lives on: the leave calendar keeps its own, narrower width; My Leave kept nothing of HR's screens; and in the table
 * HR reads the balances in now, Leave Management › Leave Entitlement, a heading wraps and a figure never does. That screen's widths are
 * measured in a browser by test/leave-management-panel-1e25a432-rendered.test.ts.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { leaveRequestSource } from './helpers/leave-request-source';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (rel: string) => readFileSync(root + rel, 'utf8');
const TRACKER = '/app/leave/tracker/page.tsx';
const OVERVIEW = '/app/admin/leave-config/leave-management/entitlement-overview.tsx';
const CALENDAR_BANNER = '  // ── The Leave Calendar';
const classNames = (s: string) => (s.match(/className="[^"]*"/g) ?? []).join('\n');

describe('026e16b9 · the width of the leave screens', () => {
  it('the calendar keeps its OWN, narrower cap', () => {
    // A month grid does not want a 100rem line length.
    const src = read(TRACKER);
    const at = src.indexOf(CALENDAR_BANNER);
    expect(at, 'the tracker page must still have its calendar branch marker').toBeGreaterThan(-1);
    const calendar = classNames(src.slice(at));
    expect(calendar.includes('mx-auto max-w-6xl space-y-6'), 'calendar container').toBe(true);
    expect(calendar.includes('max-w-[100rem]')).toBe(false);
    expect(src.includes('max-w-none'), 'it must not go full-bleed').toBe(false);
  });

  it('My Leave kept none of the listing behind', () => {
    const leavePage = leaveRequestSource();
    for (const gone of ['<LeaveInquiryNav', 'listEmployeesPage', 'inquiryPageWindow', 'edPage', 'edStatus']) {
      expect(leavePage.includes(gone), `still on /leave: ${gone}`).toBe(false);
    }
  });
});

describe('026e16b9 · numeric columns compact, the text column gets the room', () => {
  const overview = read(OVERVIEW);

  it('the VALUES never wrap but the HEADINGS still do — that asymmetry is what keeps the columns narrow', () => {
    // "Brought Forward" over two lines holds that column to the width of one word; the number below it must not break across lines.
    expect(overview).toContain('const tdNum = `whitespace-nowrap px-2 py-2 text-right align-top tabular-nums ${fold.cell}`');
    expect(overview).toContain("const th = 'px-2 py-2 font-medium align-bottom'");
    expect(overview).toContain('const thNum = `${th} text-right`');
    expect(overview.slice(overview.indexOf('<thead'), overview.indexOf('</thead>')), 'headings must keep wrapping').not.toContain('whitespace-nowrap');
  });

  it('Details is the last column and not a figure: its button is not pushed against the edge', () => {
    const thead = overview.slice(overview.indexOf('<thead'), overview.indexOf('</thead>'));
    const headings = [...thead.matchAll(/>\{([^}]+)\}<\/th>/g)].map((m) => m[1]);
    expect(headings.at(-1)).toBe("t('colDetails')");
    const before = overview.slice(0, overview.indexOf('data-testid="view-details"'));
    const openTag = before.slice(before.lastIndexOf('<td '), before.indexOf('>', before.lastIndexOf('<td ')));
    expect(openTag).toContain('px-2 py-2');
    expect(openTag).not.toMatch(/tabular-nums|text-right|tdNum/);
  });
});

describe('026e16b9 · presentation only — no rule, figure or config is touched', () => {
  it('every figure still comes from the shared reads, and prints through the one formatter', () => {
    const rows = read('/app/leave/balance-rows/rows.ts');
    expect(rows.includes('deriveBalanceRow')).toBe(true);
    expect(rows.includes('leaveEntitlementBreakdown')).toBe(true);
    const overview = read(OVERVIEW);
    expect(overview).toContain("from '@/lib/day-format'");
    expect(overview, 'no per-column rounding beside the shared formatter').not.toContain('toFixed(');
  });
});

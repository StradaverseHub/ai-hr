/**
 * Board 99da8d42 — My Attendance > "My Request" is now "Approval Status", narrowed by SUBMITTED dates and listed
 * latest submitted first. This file holds the parts that need no database: the shared `from` / `to` parser, the
 * links that carry it, the labels in six languages, and the screen / export wiring. The read itself is exercised in
 * test/approval-status-submitted-99da8d42.test.ts.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseSubmittedWindow, requestStatusQuery, submittedWindowRead } from '../app/attendance/request-status/rows';

const LOCALES = ['en', 'ms', 'zh', 'vi', 'ta', 'th'] as const;
type Catalogue = { nav: Record<string, string>; me: Record<string, string> };
const cat = (loc: string) => JSON.parse(readFileSync(`messages/${loc}.json`, 'utf8')) as Catalogue;
const read = (p: string) => readFileSync(p, 'utf8');
/** Source without comments, so a guard is never satisfied by prose. */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\{\/\*[\s\S]*?\*\/\}/g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
const PAGE = code(read('app/attendance/request-status/page.tsx'));
const EXPORT = code(read('app/attendance/request-status/export/route.ts'));

describe('99da8d42 — the submitted-date window', () => {
  it('both empty: every request, latest submitted first', () => {
    const w = parseSubmittedWindow(undefined, '');
    expect(w).toEqual({ from: null, to: null, problem: null });
    expect(submittedWindowRead(w)).toEqual({ order: 'submitted' });
  });
  it('From only, To only and both are passed through as inclusive days', () => {
    expect(submittedWindowRead(parseSubmittedWindow('2026-11-01', null))).toEqual({ submittedFrom: '2026-11-01', order: 'submitted' });
    expect(submittedWindowRead(parseSubmittedWindow(null, '2026-11-30'))).toEqual({ submittedTo: '2026-11-30', order: 'submitted' });
    expect(parseSubmittedWindow('2026-11-01', '2026-11-01')).toEqual({ from: '2026-11-01', to: '2026-11-01', problem: null });
  });
  it('From later than To is reported and nothing is swapped', () => {
    expect(parseSubmittedWindow('2026-12-02', '2026-12-01')).toEqual({ from: '2026-12-02', to: '2026-12-01', problem: 'reversed' });
  });
  it('a value that is not a real day is ignored and reported; the other bound still applies', () => {
    expect(parseSubmittedWindow('2026-02-30', '2026-03-31')).toEqual({ from: null, to: '2026-03-31', problem: 'invalid' });
    expect(parseSubmittedWindow('yesterday', '')).toEqual({ from: null, to: null, problem: 'invalid' });
    expect(parseSubmittedWindow("2026-01-01' or 1=1", null).from).toBeNull();
  });
  it('every link carries the status and the dates it was drawn with', () => {
    expect(requestStatusQuery({})).toBe('');
    expect(requestStatusQuery({ status: 'pending', from: '2026-11-01', to: null })).toBe('?status=pending&from=2026-11-01');
    expect(requestStatusQuery({ from: '2026-11-01', to: '2026-11-30' })).toBe('?from=2026-11-01&to=2026-11-30');
  });
});

describe('99da8d42 — "Approval Status" in every language', () => {
  it('the menu row and the page title read the same new words, with the link and the help article', () => {
    expect(cat('en').nav.myAttendanceRequestStatus).toBe('Approval Status');
    expect(cat('en').me.maSeeRequestStatus).toBe('See approval status');
    for (const loc of LOCALES) {
      const c = cat(loc);
      expect(c.nav.myAttendanceRequestStatus, loc).toBe(c.me.myAttendanceRequestStatus);
      for (const old of ['My Request', 'Permohonan Saya', '我的申请', 'Đề nghị của tôi', 'எனது கோரிக்கை', 'คำขอของฉัน'])
        expect(c.nav.myAttendanceRequestStatus, `${loc} still reads ${old}`).not.toBe(old);
      for (const k of ['maColAttendanceDate', 'maSubmittedFrom', 'maSubmittedTo', 'maSubmittedSearch', 'maSubmittedClear', 'maSubmittedReversed', 'maSubmittedInvalid', 'maNoRequestsInRange', 'maSortedBySubmitted'])
        expect(c.me[k]?.trim(), `${loc}: me.${k}`).toBeTruthy();
      expect(c.me.maTooManyRequests, `${loc}: the refusal still names the ceiling`).toContain('{ceiling}');
    }
    expect(cat('en').me.maSubmittedReversed).toBe('Submitted from cannot be later than Submitted to.');
    // The page's own date column gets its own key; maColDate is shared with the Exception Request screen and stays.
    expect(cat('en').me.maColDate).toBe('Date');
    const guide = read('content/guides/employee-attendance.md');
    expect(guide).toContain('[Approval Status](/attendance/request-status)');
    expect(guide).not.toContain('[Request status]');
    // Key, route and glyph unchanged, so saved links keep working.
    expect(read('packs/attendance/index.ts')).toContain("{ href: '/attendance/request-status', labelKey: 'myAttendanceRequestStatus', icon: ClipboardList }");
  });
});

describe('99da8d42 — the screen and the file read the same window, order and columns', () => {
  it('the screen is a plain GET form above the list; a reversed range is not read', () => {
    expect(PAGE).toMatch(/<form method="GET" action="\/attendance\/request-status"/);
    expect(PAGE).toContain('name="from"');
    expect(PAGE).toContain('name="to"');
    expect(PAGE).toContain('parseSubmittedWindow(sp.from, sp.to)');
    expect(PAGE).toMatch(/reversed \? Promise\.resolve\(\[\][\s\S]{0,120}: myAttendanceCorrections\(/);
    expect(PAGE).toContain('...submittedWindowRead(dates)');
    expect(PAGE).toContain("t('maSubmittedReversed')");
    expect(PAGE, 'the buttons count over the same dates').toMatch(/myAttendanceCorrectionCounts\(s, me\.employmentId, \{[\s\S]{0,120}submittedFrom/);
    expect(PAGE, 'no browser API: the page stays server-rendered').not.toMatch(/\buseState\b|\buseEffect\b|\bmatchMedia\b|\bwindow\./);
  });
  it('Submitted is the first column and Attendance date the second, on screen and in the file', () => {
    const heads = [...PAGE.matchAll(/<th className=\{thCls\}(?: aria-sort="descending")?>\s*\{t\('([^']+)'\)\}/g)].map((m) => m[1]);
    expect(heads.slice(0, 2)).toEqual(['maColSubmitted', 'maColAttendanceDate']);
    expect(EXPORT).toContain("const COLUMNS = ['Submitted', 'Attendance date', 'Type',");
    expect(EXPORT).toMatch(/shown\.map\(\(r\) => \[\s*dmy\(todayInKualaLumpur\(r\.createdAt\)\),\s*dmy\(r\.attendanceDate\),/);
  });
  it('the export narrows by the same parser and order, and refuses a reversed range', () => {
    expect(EXPORT).toContain("parseSubmittedWindow(url.searchParams.get('from'), url.searchParams.get('to'))");
    expect(EXPORT).toContain('...submittedWindowRead(dates)');
    expect(EXPORT).toMatch(/problem === 'reversed'\) return new Response\(t\('maSubmittedReversed'\), \{ status: 400 \}\)/);
    expect(PAGE, 'the export link carries the window').toContain('requestStatusQuery({ status: statusFilter, from: dates.from, to: dates.to })');
  });
  it('the sorted column says so, the order is stated under the list, and Search is the primary action', () => {
    expect(PAGE).toMatch(/<th className=\{thCls\} aria-sort="descending">\s*\{t\('maColSubmitted'\)\} <span aria-hidden="true">↓<\/span>/);
    expect(PAGE).toContain("{t('maSortedBySubmitted')}");
    expect(cat('en').me.maSortedBySubmitted).toBe('Sorted by submitted date, latest first.');
    expect(PAGE).toMatch(/<Button type="submit" size="sm">\{t\('maSubmittedSearch'\)\}<\/Button>/);
  });
});

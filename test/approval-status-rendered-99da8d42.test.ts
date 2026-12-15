/**
 * Board 99da8d42 — My Attendance > Approval Status, RENDERED against a real database as the employee who filed
 * the requests (their own session, not an admin's), and its CSV file read back from the real route.
 *
 * What the reader sees is pinned on rendered markup rather than on source text: the new title, the Submitted
 * column first with the latest submitted on top, the status buttons counting over the dates on screen, a range
 * narrowing the list (nonempty, in order), From later than To read as a sentence with no list, the order stated
 * under the list, another employee's request never drawn, and the export holding the screen's rows in the
 * screen's order. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, adminCtx, type Base } from './harness';

const MESSAGES = {
  en: JSON.parse(readFileSync('messages/en.json', 'utf8')),
  ms: JSON.parse(readFileSync('messages/ms.json', 'utf8')),
} as const;
let LOCALE: keyof typeof MESSAGES = 'en';
let SESSION: SessionContext;

vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => SESSION,
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async (ns?: string | { namespace?: string }) =>
    createTranslator({ locale: LOCALE, messages: MESSAGES[LOCALE], namespace: (typeof ns === 'string' ? ns : ns?.namespace) as never }),
  getLocale: async () => LOCALE,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => '/attendance/request-status',
  useSearchParams: () => new URLSearchParams(),
  redirect: (p: string) => {
    throw new Error(`NEXT_REDIRECT:${p}`);
  },
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));

import ApprovalStatusPage from '../app/attendance/request-status/page';
import { GET as exportGet } from '../app/attendance/request-status/export/route';

let b: Base;
let subjectCtx: SessionContext;
let otherCtx: SessionContext;
let subjectEmployment: string;
let otherEmployment: string;

const hire = (name: string) =>
  hireEmployee(adminCtx(b), {
    person: { fullName: name, primaryEmail: `asr99_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2024-01-01',
  });
const sessionFor = async (personId: string): Promise<SessionContext> => {
  const userId = await createAppUser(b.tenantId, personId, 'employee');
  return { tenantId: b.tenantId, userId, personId, roles: ['employee'], grants: [{ role: 'employee', companyId: b.companyId }], entitlements: harnessSnapshot(b.tenantId) };
};
const file = (employmentId: string, attendanceDate: string, createdAt: string, status: 'pending' | 'approved' | 'rejected' | 'cancelled') =>
  owner.db.insert(schema.attendanceCorrection).values({
    tenantId: b.tenantId, employmentId, attendanceDate, proposedCheckIn: '09:00', proposedCheckOut: '18:00',
    reason: `Fictional reason for ${attendanceDate}`, status, createdAt: new Date(createdAt),
  });

/** Visible markup: no scripts, and no comment markers (text-node separators, boundary marks) React writes. */
const visible = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<!--[\s\S]*?-->/g, '');
async function render(sp: Record<string, string> = {}): Promise<string> {
  const tree = await ApprovalStatusPage({ searchParams: Promise.resolve(sp) });
  // A streamed render, awaited to completion: the page holds async server components (Pager,
  // AttendanceWorkflowProgress), which the synchronous renderToStaticMarkup cannot wait for.
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, {
    locale: LOCALE, timeZone: 'Asia/Kuala_Lumpur', messages: MESSAGES[LOCALE], children: tree as never,
  }), { onError: (err) => void console.error(err) });
  await stream.allReady;
  return visible(await new Response(stream).text());
}
const strip = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
/** The wide table's body rows, as [submitted, attendance date, …] cell texts. Nonempty is asserted by callers. */
function wideRows(html: string): string[][] {
  const body = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/);
  if (!body) return [];
  return [...body[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((r) => [...r[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => strip(c[1])));
}
/** The phone face's first line per request: the submitted date. */
const narrowSubmitted = (html: string) => {
  const list = html.match(/<ul class="divide-y divide-border lg:hidden">([\s\S]*?)<\/ul>/);
  return list ? [...list[1].matchAll(/<span class="font-semibold tabular-nums">(\d{4}-\d{2}-\d{2})<\/span>/g)].map((m) => m[1]) : [];
};
/** The status buttons, as "label count" texts in their drawn order. */
const links = (html: string) => [...html.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({ attrs: m[1], text: strip(m[2]), href: /href="([^"]*)"/.exec(m[1])?.[1] ?? '' }));
const pills = (html: string) => links(html).filter((l) => l.attrs.includes('rounded-full') && l.href.startsWith('/attendance/request-status')).map((l) => l.text);
/** A date field by name, whatever order React writes its attributes in. */
const dateField = (html: string, name: string) =>
  [...html.matchAll(/<input [^>]*>/g)].map((m) => m[0]).find((f) => f.includes('type="date"') && f.includes(`name="${name}"`));
const clearHref = (html: string) => links(html).find((l) => l.text === 'Clear')?.href;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  LOCALE = 'en';
  await resetDb();
  b = await seedBase();
  const subject = await hire('Fictional Applicant');
  const other = await hire('Fictional Colleague');
  subjectEmployment = subject.employmentId;
  otherEmployment = other.employmentId;
  subjectCtx = await sessionFor(subject.personId);
  otherCtx = await sessionFor(other.personId);
  SESSION = subjectCtx;
  // Attendance dates run the OTHER way from submission, so attendance-date order and submitted order differ.
  await file(subjectEmployment, '2026-11-28', '2026-11-02T02:00:00Z', 'approved'); // submitted 2 Nov, 10:00 KL
  await file(subjectEmployment, '2026-11-20', '2026-11-09T23:30:00Z', 'pending'); //  submitted 10 Nov, 07:30 KL
  await file(subjectEmployment, '2026-11-05', '2026-11-15T04:00:00Z', 'rejected'); // submitted 15 Nov, 12:00 KL
  await file(subjectEmployment, '2026-10-30', '2026-11-20T01:00:00Z', 'cancelled'); // submitted 20 Nov, 09:00 KL
  await file(otherEmployment, '2026-11-12', '2026-11-12T03:00:00Z', 'pending'); // someone else's: never drawn
});

describe('99da8d42 — Approval Status, rendered as the employee', () => {
  it('opens on every request, latest submitted first, Submitted as the first column', async () => {
    const html = await render();
    expect(html).toContain('>Approval Status<');
    const rows = wideRows(html);
    expect(rows.length).toBe(4);
    expect(rows.map((r) => r[0])).toEqual(['2026-11-20', '2026-11-15', '2026-11-10', '2026-11-02']);
    expect(rows.map((r) => r[1]), 'the attendance date is the second column').toEqual(['2026-10-30', '2026-11-05', '2026-11-20', '2026-11-28']);
    expect(narrowSubmitted(html), 'the phone face leads with the same dates in the same order').toEqual(['2026-11-20', '2026-11-15', '2026-11-10', '2026-11-02']);
    expect(html).toMatch(/<th[^>]*aria-sort="descending"[^>]*>Submitted <span aria-hidden="true">↓<\/span><\/th>/);
    expect(html.match(/aria-sort=/g) ?? [], 'only the sorted column says it is sorted').toHaveLength(1);
    expect(html).toContain('Attendance date</th>');
    expect(html).toContain('Sorted by submitted date, latest first.');
    expect(pills(html)).toEqual(['All 4', 'Pending 1', 'Approved 1', 'Rejected 1', 'Cancelled / Withdrawn 1']);
    expect(html, "another employee's request is never drawn").not.toContain('2026-11-12');
    // Both date fields empty by default; no Clear link until something is narrowed.
    // (React omits an empty value attribute, so "empty" is: the field is drawn and carries no value.)
    for (const name of ['from', 'to']) {
      const field = dateField(html, name);
      expect(field, `the ${name} field is drawn`).toBeTruthy();
      expect(field, `the ${name} field starts empty`).not.toMatch(/value="[^"]/);
    }
    expect(clearHref(html)).toBeUndefined();
  });

  it('a submitted range narrows the list (inclusive, Malaysian days), keeps the order, and the buttons count over it', async () => {
    const html = await render({ from: '2026-11-10', to: '2026-11-15' });
    const rows = wideRows(html);
    expect(rows.map((r) => r[0])).toEqual(['2026-11-15', '2026-11-10']);
    expect(dateField(html, 'from')).toContain('value="2026-11-10"');
    expect(dateField(html, 'to')).toContain('value="2026-11-15"');
    expect(pills(html)).toEqual(['All 2', 'Pending 1', 'Approved 0', 'Rejected 1', 'Cancelled / Withdrawn 0']);
    // Every status button and Clear carry the right query: buttons keep the dates, Clear keeps the status (none here).
    expect(html).toContain('href="/attendance/request-status?status=pending&amp;from=2026-11-10&amp;to=2026-11-15"');
    expect(clearHref(html)).toBe('/attendance/request-status');
    expect(html).toContain('href="/attendance/request-status/export?format=xlsx&amp;from=2026-11-10&amp;to=2026-11-15"');
    // From only: from that day onwards. To only: up to that day.
    expect(wideRows(await render({ from: '2026-11-15' })).map((r) => r[0])).toEqual(['2026-11-20', '2026-11-15']);
    expect(wideRows(await render({ to: '2026-11-10' })).map((r) => r[0])).toEqual(['2026-11-10', '2026-11-02']);
    // 07:30 in Kuala Lumpur on 10 Nov is 9 Nov in UTC: it belongs to the 10th.
    expect(wideRows(await render({ from: '2026-11-10', to: '2026-11-10' })).map((r) => r[0])).toEqual(['2026-11-10']);
  });

  it('dates and a status combine; Clear then keeps the status', async () => {
    const html = await render({ status: 'pending', from: '2026-11-01' });
    expect(wideRows(html).map((r) => r[0])).toEqual(['2026-11-10']);
    expect(clearHref(html)).toBe('/attendance/request-status?status=pending');
    expect(html, 'searching dates keeps the pressed button').toContain('<input type="hidden" name="status" value="pending"/>');
  });

  it('From later than To is said and nothing is listed; an empty range says none were submitted then', async () => {
    const reversed = await render({ from: '2026-11-20', to: '2026-11-01' });
    expect(reversed).toContain('Submitted from cannot be later than Submitted to.');
    expect(wideRows(reversed)).toEqual([]);
    expect(reversed).not.toContain('Export to Excel');
    const empty = await render({ from: '2026-12-01' });
    expect(wideRows(empty)).toEqual([]);
    expect(empty).toContain('No requests were submitted in these dates.');
    const invalid = await render({ from: '2026-02-30' });
    expect(invalid).toContain('A date that is not a real day was ignored.');
    expect(wideRows(invalid).length, 'the list is still shown').toBe(4);
  });

  it('reads "Approval Status" in another language too', async () => {
    LOCALE = 'ms';
    const html = await render();
    expect(html).toContain(`>${MESSAGES.ms.me.myAttendanceRequestStatus}<`);
    expect(MESSAGES.ms.me.myAttendanceRequestStatus).not.toBe('Permohonan Saya');
    expect(wideRows(html).length).toBe(4);
  });

  it('the other employee sees only their own request', async () => {
    SESSION = otherCtx;
    const rows = wideRows(await render());
    expect(rows.map((r) => r[0])).toEqual(['2026-11-12']);
  });
});

describe('99da8d42 — the file holds what the screen holds', () => {
  it('same dates, same status, same order, Submitted first', async () => {
    const sp = { from: '2026-11-02', to: '2026-11-15' };
    const screen = wideRows(await render(sp)).map((r) => r[0]);
    expect(screen).toEqual(['2026-11-15', '2026-11-10', '2026-11-02']);
    const res = await exportGet(new Request(`http://local/attendance/request-status/export?format=csv&from=${sp.from}&to=${sp.to}`));
    expect(res.status).toBe(200);
    const text = (await res.text()).replace(/^\uFEFF/, '');
    const lines = text.split(/\r?\n/).filter(Boolean);
    const header = lines.findIndex((l) => l.startsWith('Submitted,Attendance date,'));
    expect(header, text.slice(0, 400)).toBeGreaterThanOrEqual(0);
    const firstCells = lines.slice(header + 1).map((l) => l.split(',')[0]).filter((c) => /^\d{2}\/\d{2}\/\d{4}$/.test(c));
    const iso = firstCells.map((d) => `${d.slice(6)}-${d.slice(3, 5)}-${d.slice(0, 2)}`);
    expect(iso).toEqual(screen);
    expect(res.headers.get('content-disposition') ?? '').toContain('ApprovalStatus_');
    const refused = await exportGet(new Request('http://local/attendance/request-status/export?format=csv&from=2026-11-20&to=2026-11-01'));
    expect(refused.status).toBe(400);
  });
});

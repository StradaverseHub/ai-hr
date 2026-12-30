/** Board ff39792c — fictional people and stored leave for the Leave Calendar tests. The dates are fixed (January 2027): the calendar reads the dates
 * a request holds, and only who reports to whom depends on the day it is read. Leave is written as rows, the shapes the product stores,
 * so one test can hold many of them; the flows that make the two unusual shapes are run for real in leave-calendar-records. */
import { eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import type { SessionContext } from '../../db/client';
import { leaveCalendar, type LeaveCalendarCompanies, type LeaveCalendarScreen } from '../../core/leave-calendar';
import { allowedCompanies } from '../../core/read';
import { calendarWeeks, parseLeaveCalendarQuery } from '../../lib/leave-calendar';
import { owner, type Base } from '../harness';
import type { OutsideApproverFixture, Person } from './outside-approver-fixture';

export const TODAY = '2027-01-13';
/** HR of the whole group, with the grant a signed-in session carries. */
export const groupHr = (f: Pick<OutsideApproverFixture, 'hr'>): SessionContext => ({ ...f.hr, grants: [{ role: 'hr_admin', companyId: null }] });
type Values = typeof schema.leaveRequest.$inferInsert;
export type DateRow = { date: string; status?: 'pending' | 'approved' | 'rejected' | 'cancelled'; days?: string };

/** One stored request, approved unless told otherwise, with its own date rows when `dates` says so. */
export async function storeLeave(b: Base, who: Pick<Person, 'employmentId'>, from: string, to = from, over: Partial<Values> = {}, dates: DateRow[] = []): Promise<string> {
  const [row] = await owner.db.insert(schema.leaveRequest).values({ tenantId: b.tenantId, employmentId: who.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: from, endDate: to,
    days: String((Date.parse(to) - Date.parse(from)) / 86_400_000 + 1), status: 'approved', reason: 'A private reason', ...over }).returning({ id: schema.leaveRequest.id });
  if (dates.length > 0) await owner.db.insert(schema.leaveRequestDate).values(dates.map((d) => ({ tenantId: b.tenantId, leaveRequestId: row!.id, subjectEmploymentId: who.employmentId, leaveDate: d.date, days: d.days ?? '1', status: d.status ?? 'approved' as const })));
  return row!.id;
}

export async function leaveTypeOf(b: Base, code: string, name: string, color: string | null = null): Promise<string> {
  const [row] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code, name, paid: true, allowNegativeBalance: true, color }).returning({ id: schema.leaveType.id });
  return row!.id;
}

export const setHead = (departmentId: string, head: Pick<Person, 'employmentId'>) => owner.db.update(schema.department).set({ headEmploymentId: head.employmentId }).where(eq(schema.department.id, departmentId));

/** The companies the page would pass for this session: every one its header offers, and the ones chosen in it. */
export const companiesOf = async (ctx: SessionContext, chosen?: readonly string[]): Promise<LeaveCalendarCompanies> => {
  const allowedIds = (await allowedCompanies(ctx)).map((c) => c.id);
  return { allowedIds, scopeIds: chosen ? allowedIds.filter((id) => chosen.includes(id)) : allowedIds };
};

/** The screen of one address, as the page reads it. */
export async function screenOf(ctx: SessionContext, params: Record<string, string> = {}, chosen?: readonly string[]): Promise<LeaveCalendarScreen> {
  return leaveCalendar(ctx, await companiesOf(ctx, chosen), parseLeaveCalendarQuery(params, TODAY), 'en');
}

/** Everybody away on a day, page by page: the names in order, and the total the panel says. */
export async function dayPanelOf(ctx: SessionContext, day: string, params: Record<string, string> = {}, chosen?: readonly string[]): Promise<{ names: string[]; total: number }> {
  const names: string[] = [];
  let after: string | undefined, total = 0;
  for (let page = 0; page < 40; page++) {
    const panel = (await screenOf(ctx, { ...params, day, ...(after ? { dayPage: String(page), dayAfter: after } : {}) }, chosen)).dayPanel!;
    names.push(...panel.rows.map((r) => r.name));
    total = panel.total;
    if (!panel.read.hasNext) return { names, total };
    after = panel.rows.at(-1)!.personId;
  }
  throw new Error('The day panel does not end');
}

/** What Month draws on a day: the people of its bars, and the number in "+X more". */
export function drawnOn(screen: LeaveCalendarScreen, day: string): { names: string[]; more: number } {
  for (const week of calendarWeeks(screen.days!)) {
    const column = week.days.findIndex((d) => d.day === day);
    if (column >= 0) return { names: week.bars.filter((b) => b.column <= column && column < b.column + b.span).sort((a, b) => a.lane - b.lane).map((b) => b.name), more: week.days[column]!.more };
  }
  throw new Error(`${day} is not in the month`);
}

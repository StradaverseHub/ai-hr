import 'server-only';

/** Board 77cc26d7 — the companies of Attendance Payroll Results: those where the reader is HR Admin or Super Admin, with what the header's
 * company choice keeps of them. Other admin screens take every company that any role covers (scopedAdmin), so somebody who is HR in one company
 * and manager or payroll partner in another sees both there and only the first one here
 * (docs/adr/2026-12-22-hr-role-counts-in-its-own-companies.md). The service keeps to the same companies by itself (attendancePayCompaniesTx). */
import {redirect} from 'next/navigation';
import {listCompanies} from '@/core/read';
import type {SessionContext} from '@/db/client';
import {getScopeIds} from '@/lib/scope';

export async function attendancePayCompanies(s: SessionContext) {
  const own = await listCompanies(s, {adminOnly: true, includeArchived: true}), scopeIds = [...await getScopeIds(own.map((one) => one.id))];
  return {own, scopeIds};
}
/** The same for a page or its button. Without one such company there is no page, as for a manager. */
export async function attendancePayScope(s: SessionContext) {
  const {own, scopeIds} = await attendancePayCompanies(s);
  if (!own.length) redirect('/');
  const companies = own.filter((one) => scopeIds.includes(one.id));
  return {scopeIds, nameOf: new Map(companies.map((one) => [one.id, one.name])), choices: companies.filter((one) => !one.archivedAt).map(({id, name}) => ({id, name}))};
}

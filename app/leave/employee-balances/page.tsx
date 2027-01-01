import { redirect } from 'next/navigation';

import { formerBalancesHref } from '@/lib/leave-management-link';

/**
 * Employee Balances, of Employee Leave Inquiry, until board 0c66303a. The balances of one employee are Leave Management › Leave
 * Entitlement, and those of all employees its file, Export Balances. This address stays for bookmarks and chat links, and reads
 * nothing: Leave Management asks who is signed in and which employees they may see.
 *
 * A temporary redirect, as app/leave/history: a browser may keep a permanent one, and then the next move does not reach it.
 */
export default async function EmployeeBalancesRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(formerBalancesHref(await searchParams));
}

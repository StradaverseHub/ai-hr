import { redirect } from 'next/navigation';

import { formerRecordsHref } from '@/lib/leave-management-link';

/**
 * Employee Leave Record, of Employee Leave Inquiry, until board 0c66303a. The applications of one employee are Leave Management › Leave
 * History, and those of all employees Application History, where HR also cancels leave and downloads the file of leave records. This
 * address stays for bookmarks and chat links, and reads nothing: both ask who is signed in and which employees they may see.
 *
 * A temporary redirect, as app/leave/history: a browser may keep a permanent one, and then the next move does not reach it.
 */
export default async function EmployeeLeaveRecordRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(formerRecordsHref(await searchParams));
}

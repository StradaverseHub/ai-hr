import { redirect } from 'next/navigation';

import { leaveHistoryRedirect } from '@/lib/own-leave-list';

/**
 * Leave Request Status until c507f512, which moved its list onto Leave Request (/leave); c7655244 gave the list its own
 * screen, Leave › Approval Status (/leave/approval-status), and this address opens it. It stays for bookmarks, chat links
 * and the phone's screen map, and reads nothing: the list asks who is signed in and what they may see.
 *
 * A temporary redirect, not a permanent one: from c507f512 this answered with a permanent redirect to /leave, which
 * browsers may keep. Those land on Leave Request, which forwards any address carrying the list's parameters, and shows a
 * line with the way to Approval Status. A second permanent answer would make the next move just as sticky.
 */
export default async function LeaveHistoryRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(leaveHistoryRedirect(await searchParams));
}

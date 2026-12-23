import { permanentRedirect } from 'next/navigation';

import { leaveHistoryRedirect } from '@/lib/own-leave-list';

/**
 * c507f512 — Leave Request Status, now the Leave Application History on Leave Request (`/leave`). The address stays
 * for bookmarks, notifications, chat links and the phone's screen map. It reads nothing: `/leave` asks who is
 * signed in and what they may see, as it does for everyone.
 */
export default async function LeaveHistoryRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  permanentRedirect(leaveHistoryRedirect(await searchParams));
}

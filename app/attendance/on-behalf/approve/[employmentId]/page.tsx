import { redirect } from 'next/navigation';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { ON_BEHALF_APPROVE_PATH } from '@/lib/attendance-on-behalf-query';

/** 1d8bcf8e — the earlier address of one approver's requests (96a54ed2). It opens that approver on the one page there is now,
 *  which decides what the signed-in person may see of it. */
export default async function ApproveOnBehalfListPage({ params }: { params: Promise<{ employmentId: string }> }) {
  await requireModule('attendance');
  await scopedSession();
  redirect(`${ON_BEHALF_APPROVE_PATH}?open=${encodeURIComponent((await params).employmentId)}`);
}

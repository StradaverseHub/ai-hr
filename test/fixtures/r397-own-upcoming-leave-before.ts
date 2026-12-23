/**
 * r397 TEST-ONLY FIXTURE — how My Leave's UPCOMING LEAVE rows were read and labelled at b6b2abb8 (pre-r397), in the
 * statements and the order components/leave/own-leave-history.tsx had them, so test/r397-my-leave-equivalence.test.ts
 * compares old code against new. Never import it from app code.
 *
 * The same function also built the history of that day. The fixture kept it while /leave discarded the result; c507f512
 * replaced that history with a different list, which has its own tests (test/own-leave-applications-c507f512.test.ts),
 * so only the Upcoming rows are left here.
 */
import { getTranslations } from 'next-intl/server';
import type { SessionContext } from '../../db/client';
import { myEmploymentIdsAll } from '../../core/read';
import { todayInKualaLumpur } from '../../packs/leave/service';
import { myUpcomingLeave, ownLeaveApprovalTrails } from '../../core/my-leave';
import type { UpcomingLeaveRow } from '../../components/leave/upcoming-leave';
import { isPartiallyApproved } from '../../lib/my-leave-history';

export async function loadOwnUpcomingLeaveBefore({ session, me }: { session: SessionContext; me: { employmentId: string } }): Promise<UpcomingLeaveRow[]> {
  const t = await getTranslations('leave');
  const tMe = await getTranslations('me');
  const today = todayInKualaLumpur();
  const myEmploymentIds = (await myEmploymentIdsAll(session)).map((e) => e.employmentId);
  const historyEmploymentIds = myEmploymentIds.length > 0 ? myEmploymentIds : [me.employmentId];
  const upcomingRows = await myUpcomingLeave(session, historyEmploymentIds, today);
  const approvalTrails = await ownLeaveApprovalTrails(session, upcomingRows.map((r) => r.id));
  return upcomingRows.map((r) => {
    const pendingCancel = r.status === 'approved' && r.pendingCancellationId != null;
    const isPartial = isPartiallyApproved(r, approvalTrails.get(r.id));
    const st = pendingCancel
      ? { key: 'pendingCancellation', label: t('pendingCancellationStatus') }
      : isPartial
        ? { key: 'partial', label: tMe('leaveStatus.partiallyApproved') }
        : { key: r.status, label: t(`status.${r.status}`) };
    return {
      id: r.id,
      leaveType: r.leaveType,
      startDate: r.startDate,
      endDate: r.endDate,
      days: Number(r.days),
      statusKey: st.key,
      statusLabel: st.label,
    };
  });
}

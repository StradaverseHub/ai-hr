'use client';

import { useRouter } from 'next/navigation';
import { useFreshAfterReturn } from '@/components/use-fresh-after-return';
import { LEAVE_TYPE_HREF } from '@/lib/leave-configuration-tabs';
import { LeaveTypeDeleteButton, LeaveTypeDuplicateButton, LeaveTypeStatusSwitch, type LeaveTypeControlData } from './leave-type-controls';

/**
 * a32e894e revision 4 — the right side of a leave type's header: the parts the list draws on every row, without Edit (this
 * is the screen Edit opens). After Delete there is nothing left to show here, so it goes to the list.
 */
export function LeaveTypeHeaderControls({ type, duplicateNow }: { type: LeaveTypeControlData; duplicateNow?: boolean }) {
  const router = useRouter();
  useFreshAfterReturn(type);
  return (
    <div className="flex w-full flex-wrap items-center gap-x-5 gap-y-2 sm:w-auto" data-testid="leave-type-header-controls">
      <LeaveTypeStatusSwitch type={type} />
      <div className="grid w-full max-w-56 grid-cols-2 gap-2 sm:w-56">
        <LeaveTypeDuplicateButton type={type} openNow={duplicateNow} />
        <LeaveTypeDeleteButton type={type} onDeleted={() => router.replace(LEAVE_TYPE_HREF)} />
      </div>
    </div>
  );
}

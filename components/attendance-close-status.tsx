import {useTranslations} from 'next-intl';
import {Badge} from '@/components/ui';
import type {AttendanceCloseState, CloseStatus} from '@/lib/attendance-close';
import {closeStateLines} from '@/lib/attendance-close-text';
import type {AttendancePaySay} from '@/lib/attendance-pay-text';

const TONE = {open: 'default', pending: 'warning', closed: 'info', unlocked: 'danger'} as const satisfies Record<CloseStatus, string>;
/** The word of an Attendance Status, in the colour of the approved sketch and in the letters of the text itself. */
export function AttendanceCloseBadge({status, wrap = false}: {status: CloseStatus; wrap?: boolean}) {
  const t = useTranslations('attendance.closing');
  return <Badge variant={TONE[status]} className={`normal-case ${wrap ? 'min-w-0' : 'whitespace-nowrap'}`} data-close-status={status}>{t(`status.${status}`)}</Badge>;
}
/** The closing status of an employee's period (`to`: its last date) or of one date, with what waits and when it was closed below it. */
export function AttendanceCloseStatus({state, to}: {state: AttendanceCloseState | null; to?: string}) {
  const say = useTranslations('attendance.closing');
  if (!state) return <span>-</span>;
  return (
    <span className="block">
      <AttendanceCloseBadge status={state.status} />
      {closeStateLines(state, say as unknown as AttendancePaySay, to).map(({text, warn}) => <span key={text} className={`mt-0.5 block text-xs ${warn ? 'text-amber-800 dark:text-amber-400' : 'text-muted-foreground'}`}>{text}</span>)}
    </span>
  );
}

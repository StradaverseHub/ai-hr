import { Fragment } from 'react';
import { getTranslations } from 'next-intl/server';
import type { EarnedLeaveCreditRow } from '@/packs/leave/service';
import { DAY_DASH, formatDays } from '@/lib/day-format';
import { formatDmy as date, formatDmyTime as instant } from '@/lib/date-display';
import { EmployeeName, tableDateCls } from '@/components/ui';

/** Identical display projection for HR and the employee's eight-column register. */
export async function EarnedCreditCells({row,includeEmployee=false}:{row:EarnedLeaveCreditRow;includeEmployee?:boolean}) {
  const t=await getTranslations('admin.leaveCredit'), tr=await getTranslations('admin.leaveCreditRegister'),td=await getTranslations('replacementRequest.formulaReview');
  const labels={available:tr('available'),partially_used:tr('partiallyUsed'),fully_used:tr('fullyUsed'),expired:tr('expired'),reversed:tr('reversed'),paid_out:tr('paidOut')};
  const kinds={workday:t('dayKind.workday'),rest_day:t('dayKind.restDay'),off_day:t('dayKind.offDay'),holiday:t('dayKind.holiday')};
  const cls=row.status==='available'?'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400':row.status==='partially_used'?'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300':row.status==='expired'?'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-400':'bg-muted text-muted-foreground';
  // The narrow column may put the time on its own line. It must not break the date at a hyphen ("06-Oct-" / "2026").
  const recorded=instant(row.recordedAt).split(' ');
  return <>
    <td className="px-3 py-3 whitespace-nowrap">{date(row.workedDate)}{row.workedDayKind&&<span className="block text-xs text-muted-foreground">{kinds[row.workedDayKind]}</span>}{row.datedCredits?.length?<ul className="mt-1 space-y-1 whitespace-normal text-xs text-muted-foreground" aria-label={td('datedBreakdown')}>
      {row.datedCredits.map(part=><li key={part.sequence}>{date(part.date)} · {td(`datedClasses.${part.dayClass}`)}
        <span className="block">{tr('earned')}: {formatDays(part.earned)} · {tr('used')}: {formatDays(part.used)} · {tr('availableBalance')}: {formatDays(part.available)}</span>
      </li>)}
    </ul>:null}</td>
    {includeEmployee&&<td className="px-3 py-3"><EmployeeName code={row.employeeCode} name={row.employeeName}/></td>}
    <td className="px-3 py-3 tabular-nums">{formatDays(row.earned)}</td>
    <td className="px-3 py-3 tabular-nums">{row.used===0?DAY_DASH:formatDays(row.used)}{row.usage.map((use,i)=><div className="mt-1 text-xs text-muted-foreground" key={use.requestId+use.date+i}>{tr('usageOn',{days:formatDays(use.days),date:date(use.date)})}</div>)}{row.unattributedUsed>0&&<p className="mt-1 text-xs text-muted-foreground">{tr('legacyUsage',{days:formatDays(row.unattributedUsed)})}</p>}</td>
    <td className="px-3 py-3 tabular-nums">{formatDays(row.available)}</td>
    <td className="px-3 py-3 whitespace-nowrap">{date(row.expiresOn)}</td>
    <td className="max-w-xs break-words px-3 py-3 text-muted-foreground">{row.reason??DAY_DASH}{row.reversalReason&&<p>{row.reversalReason}</p>}</td>
    <td className="px-3 py-3">{row.actorName??(row.actorIsSystem?t('bySystem'):DAY_DASH)}<span className="block text-xs text-muted-foreground">{recorded.map((part,i)=><Fragment key={part}>{i>0&&' '}<span className={tableDateCls}>{part}</span></Fragment>)}</span></td>
    <td className="px-3 py-3"><span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>{labels[row.status]}</span></td>
  </>;
}

import { Fragment, type ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import type { EarnedLeaveCreditRow } from '@/packs/leave/service';
import { DAY_DASH, formatDays } from '@/lib/day-format';
import { formatDmy as date, formatDmyTime as instant } from '@/lib/date-display';
import { EmployeeName, tableDateCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { ColumnMinimum, employeeInColumnCls } from '@/components/ui/column-minimum';

/**
 * HR's list of Replacement Credits, ten columns with the actions last. ALL TEN ARE ON THE SCREEN from a 1280 pixel window with
 * the side menu open, in six languages: the cells stand closer than in other tables, and a heading, a name and a status may take a
 * second line. Every column has a share of the table and a least width of its own, whatever is in its rows, so a filter or another
 * page does not move a heading (939767d3, ColumnMinimum). A smaller window scrolls the table sideways. Measured in
 * test/earned-credit-table-fits.browser.test.tsx and, on the page, in test/replacement-credit-screen-rendered-939767d3.test.ts.
 */
export async function EarnedCreditTable({rows,action}:{rows:readonly EarnedLeaveCreditRow[];action:(row:EarnedLeaveCreditRow)=>ReactNode}) {
  const [t,tr]=await Promise.all([getTranslations('admin.leaveCredit'),getTranslations('admin.leaveCreditRegister')]);
  const cells=await Promise.all(rows.map(row=>EarnedCreditCells({row,includeEmployee:true})));
  const day='min-w-[5rem]',figure=['000.00'];
  const headings:[heading:string,share:string,least:string,words?:readonly string[]][]=[
    [t('col.dateWorked'),'w-[10.5%]',`${day} text-xs`,Object.values(KIND_KEY).map(key=>t(key))],[t('col.employee'),'w-[13%]','min-w-[6.4rem]'],
    [tr('earned'),'w-[7%]','text-sm',figure],[tr('used'),'w-[9%]','min-w-[4.5rem] text-sm',figure],[tr('availableBalance'),'w-[8.5%]','text-sm',figure],[t('col.expires'),'w-[10.5%]',day],
    [t('col.reason'),'w-[11%]','min-w-[4.3rem]'],[tr('addedBy'),'w-[10%]','min-w-[5.1rem] text-sm',[t('bySystem')]],
    [t('col.status'),'w-[13.5%]','max-w-[9.6rem] px-2 text-xs font-medium',Object.values(STATUS_KEY).map(key=>tr(key))],
    [t('col.action'),'w-[7%]','text-sm font-medium',[t('details.button'),t('reverse.button')]]];
  return <div className={tableWrapCls}>
    <table className={`w-full min-w-[56rem] text-sm [&_td]:px-1.5! [&_td]:[overflow-wrap:anywhere] [&_td:first-child>span]:whitespace-normal [&_th]:px-1.5! ${employeeInColumnCls}`} data-testid="earned-leave-credits" data-wrap-headings="">
      <thead className={theadCls}><tr>{headings.map(([heading,share,least,words])=><th key={heading} scope="col" className={`${thCls} ${share}`}>{heading}<ColumnMinimum words={words} className={least}/></th>)}</tr></thead>
      <tbody className={tbodyCls}>
        {rows.length===0?<tr><td colSpan={headings.length} className="px-3 py-6 text-center text-muted-foreground">{t('empty')}</td></tr>
          :rows.map((row,i)=><tr key={row.accrualId} className="align-top">{cells[i]}<td className="px-3 py-2">{action(row)}</td></tr>)}
      </tbody>
    </table>
  </div>;
}

const STATUS_KEY={available:'available',partially_used:'partiallyUsed',fully_used:'fullyUsed',expired:'expired',reversed:'reversed',paid_out:'paidOut'} as const satisfies Record<EarnedLeaveCreditRow['status'],string>;
const KIND_KEY={workday:'dayKind.workday',rest_day:'dayKind.restDay',off_day:'dayKind.offDay',holiday:'dayKind.holiday'} as const satisfies Record<NonNullable<EarnedLeaveCreditRow['workedDayKind']>,string>;

/** A sentence in which only the words may go to the next line, never the parts of its date. */
const wholeDate=(sentence:string,written:string)=>{
  const at=sentence.indexOf(written);
  return at<0?sentence:<>{sentence.slice(0,at)}<span className={tableDateCls}>{written}</span>{sentence.slice(at+written.length)}</>;
};

/** Identical display projection for HR and the employee's eight-column register. */
export async function EarnedCreditCells({row,includeEmployee=false}:{row:EarnedLeaveCreditRow;includeEmployee?:boolean}) {
  const t=await getTranslations('admin.leaveCredit'), tr=await getTranslations('admin.leaveCreditRegister'),td=await getTranslations('replacementRequest.formulaReview');
  const cls=row.status==='available'?'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400':row.status==='partially_used'?'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300':row.status==='expired'?'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-400':'bg-muted text-muted-foreground';
  // The narrow column may put the time on its own line. It must not break the date at a hyphen ("06-Oct-" / "2026").
  const recorded=instant(row.recordedAt).split(' ');
  return <>
    <td className="px-3 py-3 whitespace-nowrap">{date(row.workedDate)}{row.workedDayKind&&<span className="block text-xs text-muted-foreground">{t(KIND_KEY[row.workedDayKind])}</span>}{row.datedCredits?.length?<ul className="mt-1 space-y-1 whitespace-normal text-xs text-muted-foreground" aria-label={td('datedBreakdown')}>
      {row.datedCredits.map(part=><li key={part.sequence}>{date(part.date)} · {td(`datedClasses.${part.dayClass}`)}
        <span className="block">{tr('earned')}: {formatDays(part.earned)} · {tr('used')}: {formatDays(part.used)} · {tr('availableBalance')}: {formatDays(part.available)}</span>
      </li>)}
    </ul>:null}</td>
    {includeEmployee&&<td className="px-3 py-3"><EmployeeName code={row.employeeCode} name={row.employeeName}/></td>}
    <td className="px-3 py-3 tabular-nums">{formatDays(row.earned)}</td>
    <td className="px-3 py-3 tabular-nums">{row.used===0?DAY_DASH:formatDays(row.used)}{row.usage.map((use,i)=><div className="mt-1 whitespace-normal text-xs text-muted-foreground" key={use.requestId+use.date+i}>{wholeDate(tr('usageOn',{days:formatDays(use.days),date:date(use.date)}),date(use.date))}</div>)}{row.unattributedUsed>0&&<p className="mt-1 whitespace-normal text-xs text-muted-foreground">{tr('legacyUsage',{days:formatDays(row.unattributedUsed)})}</p>}</td>
    <td className="px-3 py-3 tabular-nums">{formatDays(row.available)}</td>
    <td className="px-3 py-3 whitespace-nowrap">{date(row.expiresOn)}</td>
    <td className="max-w-xs break-words px-3 py-3 text-muted-foreground">{row.reason??DAY_DASH}{row.reversalReason&&<p>{row.reversalReason}</p>}</td>
    <td className="px-3 py-3">{row.actorName??(row.actorIsSystem?t('bySystem'):DAY_DASH)}<span className="block text-xs text-muted-foreground">{recorded.map((part,i)=><Fragment key={part}>{i>0&&' '}<span className={tableDateCls}>{part}</span></Fragment>)}</span></td>
    <td className="px-3 py-3"><span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-medium ${cls}`}>{tr(STATUS_KEY[row.status])}</span></td>
  </>;
}

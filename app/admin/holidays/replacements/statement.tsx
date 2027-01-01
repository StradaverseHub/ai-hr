/** 274894d1 — what always happens, and how far the check of existing records is: one line each, whatever the check finds, so that the list
 *  below never moves while the page is drawn again. */
import {useTranslations} from 'next-intl';
import {BulkJobWatch} from '@/components/bulk-job-watch';
import type {ReplacementCheck} from '@/core/replacement-holiday-check';
import {formatDmy} from '@/lib/date-display';
import {cn} from '@/lib/utils';

/** The check of a large organisation takes many minutes: its page is drawn again less often than a job's. */
const CHECK_WATCH_MS=15_000;

export function AlwaysOnStatement({since,progress}:{since:string;progress:Pick<ReplacementCheck['progress'],'active'|'checked'|'employees'>}){
 const t=useTranslations('replacementHoliday');
 return <div className="space-y-1" data-replacement-statement="">
  <p className="text-sm">{t('alwaysOn',{date:formatDmy(since)})}</p>
  {/* Both lines have their room from the start, also where one of them takes two lines on a phone: the end of the check moves nothing. */}
  <p className="grid text-xs tabular-nums text-muted-foreground" data-replacement-check={progress.active?'running':'done'}>{[true,false].map(running=><span key={String(running)} aria-hidden={running!==progress.active||undefined} className={cn('[grid-area:1/1]',running!==progress.active&&'invisible')}>{t(running?'check.title':'check.done')}: {t('check.count',{checked:progress.active&&!running?progress.employees:progress.checked,employees:progress.employees})}</span>)}</p>
  <BulkJobWatch running={progress.active} everyMs={CHECK_WATCH_MS}/>
 </div>;
}

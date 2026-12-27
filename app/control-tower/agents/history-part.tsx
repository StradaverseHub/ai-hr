import Link from 'next/link';
import { isGroupAdmin } from '@/lib/authz';
import { AI_RUN_STATE_FILTERS, type AiRunFilter } from '@/core/ai-management';
import { aiRunHistory } from '@/core/ai-inventory';
import { AI_FEATURES, isAiFeature } from '@/lib/ai/features';
import { ActionButton } from '@/components/ui/action-button';
import { Card, SectionHeader, btnGhost, inputCls } from '@/components/ui';
import { AiHelperRunsSection } from './helpers-section';
import { AI_SETTINGS_PAGE, aiSettingsHref } from './sections';
import type { AiManagementSearch, PartInput } from './parts';

export const runFilterOf = (sp:AiManagementSearch):AiRunFilter => ({state:AI_RUN_STATE_FILTERS.find(v=>v===sp.runs),feature:isAiFeature(sp.feature)?sp.feature:undefined});

/** AI settings › History: what AI did, one page at a time between two dates (group administrators), then the AI helpers'
 * runs for the companies the administrator looks after. The provider's own figures wait under each run. */
export async function HistoryPart({session:s,search:sp,words}:PartInput) {
  const {t,ts,f,numbers} = words, groupAdmin = isGroupAdmin(s), runFilter = runFilterOf(sp), filtered = !!(runFilter.state||runFilter.feature);
  const history = groupAdmin ? await aiRunHistory(s,{from:sp.from,to:sp.to,page:sp.page},runFilter) : null;
  const zone = {timeZone:'Asia/Kuala_Lumpur'} as const;
  const day = (value:string) => f.dateTime(new Date(`${value}T00:00:00+08:00`),{dateStyle:'medium',...zone});
  const pageHref = (page:number) => { const p = new URLSearchParams({show:'history'}); if(history){p.set('from',history.range.from);p.set('to',history.range.to);} if(runFilter.state)p.set('runs',runFilter.state); if(runFilter.feature)p.set('feature',runFilter.feature); if(page>1)p.set('page',String(page)); return `${AI_SETTINGS_PAGE}?${p.toString()}#ai-runs`; };
  return <div className="space-y-4" data-settings-part="history">
    {history&&<Card id="ai-runs" className="scroll-mt-24 overflow-hidden"><div className="p-4"><SectionHeader title={ts('history.title')}/>
      <p className="mt-1 text-xs text-muted-foreground">{ts('history.note')}</p>
      <form method="get" action={`${AI_SETTINGS_PAGE}#ai-runs`} className="mt-3 flex flex-wrap items-end gap-3 text-xs"><input type="hidden" name="show" value="history"/>
        <label>{t('inv.rangeFrom')}<input type="date" name="from" defaultValue={history.range.from} max={history.range.to} className={`${inputCls} mt-1`}/></label>
        <label>{t('inv.rangeTo')}<input type="date" name="to" defaultValue={history.range.to} className={`${inputCls} mt-1`}/></label>
        <label>{t('runFilter')}<select name="runs" defaultValue={runFilter.state??''} className={`${inputCls} mt-1`}><option value="">{t('runAll')}</option><option value="blocked">{t('runBlocked')}</option><option value="failed">{t('runFailed')}</option></select></label>
        <label className="min-w-0">{ts('history.feature')}<select name="feature" defaultValue={runFilter.feature??''} className={`${inputCls} mt-1`}><option value="">{ts('history.allFeatures')}</option>{AI_FEATURES.map(feature=><option key={feature.id} value={feature.id}>{t(`features.${feature.id}`)}</option>)}</select></label>
        <ActionButton type="submit" className={btnGhost}>{t('applyFilter')}</ActionButton>
        {filtered&&<Link href={aiSettingsHref('history',{anchor:'#ai-runs'})} className="inline-flex min-h-11 items-center font-medium text-primary hover:underline">{t('clearFilter')}</Link>}
      </form></div>
      {history.rows.length===0?<p className="px-4 pb-4 text-sm text-muted-foreground">{ts(filtered?'history.noMatch':'history.none',{from:day(history.range.from),to:day(history.range.to)})}</p>
      :<ul className="divide-y divide-border border-t border-border">{history.rows.map(run=><li key={run.id} data-ai-run={run.state} className="px-4 py-2 text-sm">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <span className="w-36 shrink-0 tabular-nums text-muted-foreground">{f.dateTime(run.startedAt,{dateStyle:'short',timeStyle:'short',...zone})}</span>
          <span className="min-w-0 flex-1 basis-48 break-words font-medium">{t.has(`features.${run.feature}`)?t(`features.${run.feature}`):run.feature}</span>
          <span className="min-w-0 break-words">{run.actor?<Link className="text-primary hover:underline" href={aiSettingsHref('people',{q:run.actor,anchor:'#user-limits'})}>{run.actor}</Link>:t('scheduledActor')}</span>
          <span className={run.state==='failed'||run.state==='blocked'?'text-destructive':'text-muted-foreground'}>{t(`runStates.${run.state}`)}{run.reason&&` · ${t(`reasons.${run.reason}`)}`}</span>
        </div>
        <details className="text-xs text-muted-foreground"><summary className="w-fit cursor-pointer pointer-coarse:min-h-11 pointer-coarse:py-3">{ts('history.details')}</summary>
          <p className="mt-1">{run.provider} · {run.model} · {t(`operations.${run.operation}`)}</p>
          <p>{t('tokens')}: {run.state==='blocked'?(run.reason==='monthly_limit'?t('required',{tokens:numbers(run.reserved)}):'—'):run.actual==null?t('held',{tokens:numbers(run.reserved)}):numbers(run.actual)}</p>
          <p>{t('reportedCredits')}: {run.reportedCredits==null?t('unknownObservation'):f.number(Number(run.reportedCredits),{maximumSignificantDigits:15})} · {t('roundTrip')}: {run.roundTripMs==null?t('unknownObservation'):t('milliseconds',{value:numbers(run.roundTripMs)})} · {t(`observationStates.${run.observationStatus??'missing'}`)}</p>
        </details>
      </li>)}</ul>}
      {(history.range.page>1||history.hasMore)&&<nav aria-label={t('inv.paging')} className="flex flex-wrap items-center justify-between gap-3 border-t border-border p-4 text-sm">
        {history.range.page>1?<Link href={pageHref(history.range.page-1)} className={btnGhost}>{t('inv.previous')}</Link>:<span/>}
        <span className="text-muted-foreground">{t('inv.pageOf',{page:history.range.page})}</span>
        {history.hasMore?<Link href={pageHref(history.range.page+1)} className={btnGhost}>{t('inv.next')}</Link>:<span/>}
      </nav>}
    </Card>}
    {await AiHelperRunsSection({session:s,searchParams:Promise.resolve(sp)})}
    <p className="text-sm"><Link href={aiSettingsHref('list')} className="inline-flex min-h-11 items-center font-medium text-primary hover:underline">{ts('list.open')}</Link></p>
  </div>;
}

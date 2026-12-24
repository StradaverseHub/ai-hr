import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button,Field,inputCls} from '@/components/ui';
import {HR_LOCAL_TZ} from '@/lib/hr-date';
import {HomePill} from '@/app/rewards/home/pills';
import {REWARD_DATA_CHANGES_OUTCOMES,rewardDataChangesTotal,type RewardDataChangeRun,type RewardDataChanges} from '@/packs/rewards/data-sync-model';
import type {RewardDataCheck} from '@/packs/rewards/data-check-model';
import type {RewardDataCorrectionPreview} from '@/packs/rewards/service';
import {rewardRefreshCategories} from '@/packs/rewards/source-changes';
import {applyDataCorrectionAction} from './actions';
import {dataCentreHref,type DataCentreSearch} from './href';

const OUTCOME_TONE={applied:'ok',pending:'warn',failed:'block'} as const;

/** Board 182c7136 — Data Centre › What changed (whole-group Group Rewards): what the nightly sync, the 31 December final
 * data and each late refresh changed, by company (each review updated, only compared because it was approved for payroll,
 * or not updated) or by person (each changed person and what changed), newest first, one keyset page at a time
 * (app.reward_data_changes). Names, counts and categories only: no pay. After the final data, "Refresh 31 Dec data"
 * previews one review's changes and applies them with a reason (applyDataCorrectionAction). */
export async function DataChangesView({changes,sp,tag,companies,canCorrect,correction}:{changes:RewardDataChanges|null;sp:DataCentreSearch;tag:string;
 companies:RewardDataCheck['companies'];canCorrect:boolean;correction:{preview:RewardDataCorrectionPreview|null;error:string|null}|null}){
 const t=await getTranslations('rewardDataCentre');
 const at=(iso:string)=>new Intl.DateTimeFormat(tag,{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false,timeZone:HR_LOCAL_TZ}).format(new Date(iso));
 const day=(d:string)=>new Intl.DateTimeFormat(tag,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${d.slice(0,10)}T00:00:00Z`));
 const runLabel=(run:Pick<RewardDataChangeRun,'mode'|'at'|'asOf'>)=>`${t(`changes.mode.${run.mode}`)} · ${at(run.at)} · ${t('changes.asOf',{date:day(run.asOf)})}`;
 const category=(key:string)=>(rewardRefreshCategories as readonly string[]).includes(key)?t(`refresh.categories.${key}`):t('refresh.categories.other');
 const th='px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground';
 const by=changes?.by??'company',total=changes?rewardDataChangesTotal(changes.total):null;
 const last=changes?.rows.at(-1)?.key??null;

 const correctPanel=canCorrect&&<section id="dc-correct" aria-labelledby="dc-correct-title" className="space-y-3 rounded-xl border border-border bg-card p-5">
  <h2 id="dc-correct-title" className="text-lg font-semibold">{t('correct.title')}</h2>
  <p className="text-sm text-muted-foreground">{t('correct.help')}</p>
  <form action="/admin/rewards/data-centre" className="flex flex-wrap items-end gap-2 text-sm">
   <input type="hidden" name="tab" value="changes"/>{sp.cycle&&<input type="hidden" name="cycle" value={sp.cycle}/>}<input type="hidden" name="panel" value="correct"/>
   <Field label={t('correct.review')}><select name="unit" defaultValue={sp.unit??''} required className={inputCls}>
    <option value="" disabled>{t('correct.pick')}</option>
    {companies.map(c=><option key={c.unitId} value={c.unitId}>{c.company} · {c.businessUnit}</option>)}</select></Field>
   <Button type="submit" size="sm" variant="outline">{t('correct.preview')}</Button>
  </form>
  {correction?.error&&<p role="alert" className="text-sm text-destructive">{correction.error}</p>}
  {correction?.preview&&(()=>{const p=correction.preview,company=companies.find(c=>c.unitId===p.unitId);
   return <div className="space-y-3 rounded-lg border border-border p-4" data-testid="dc-correct-preview" data-stage={p.stage}>
    <p className="text-sm font-semibold">{t('correct.previewTitle',{company:company?.company??'',date:day(p.asOf)})}</p>
    <p className="text-sm text-muted-foreground">{t(`correct.stage.${p.stage}`)}</p>
    {p.people.length+p.hidden===0?<p className="text-sm">{t('correct.nothing')}</p>:<>
     <ul className="flex flex-wrap gap-2 text-sm">{Object.entries(p.counts).filter(([,n])=>n>0).map(([key,n])=><li key={key}><HomePill tone="info">{category(key)} · {n}</HomePill></li>)}</ul>
     <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-md border border-border text-sm">{p.people.map(person=><li key={person.employmentId} className="flex flex-wrap justify-between gap-2 px-3 py-1.5">
      <span>{person.name} <span className="text-muted-foreground">· {person.employeeCode}</span></span><span className="text-muted-foreground">{person.categories.map(category).join(' · ')}</span></li>)}</ul>
     {p.hidden>0&&<p className="text-xs text-muted-foreground">{t('correct.hidden',{count:p.hidden})}</p>}
    </>}
    {p.people.length+p.hidden>0&&<ActionNavigateForm action={applyDataCorrectionAction} className="grid max-w-3xl gap-3">
     <input type="hidden" name="back" value={dataCentreHref(sp,{tab:'changes',panel:null,unit:null,after:null})}/><input type="hidden" name="unitId" value={p.unitId}/>
     <input type="hidden" name="revision" value={p.revision}/><input type="hidden" name="digest" value={p.digest}/>
     <Field label={t('correct.reason')}><textarea name="reason" required minLength={10} maxLength={4000} rows={3} className={inputCls}/></Field>
     <p className="text-xs text-muted-foreground">{t('correct.applyHelp')}</p>
     <div className="flex gap-2"><Button type="submit" size="sm">{t('correct.apply')}</Button>
      <Link href={dataCentreHref(sp,{tab:'changes',panel:null,unit:null})} className="inline-flex items-center rounded-md border border-border px-3 text-sm font-semibold">{t('cancel')}</Link></div>
    </ActionNavigateForm>}
   </div>;})()}
 </section>;

 if(!changes)return<div className="space-y-4">{correctPanel}<p className="text-sm text-muted-foreground">{t('changes.none')}</p></div>;
 return<div className="space-y-4">
  <div className="rounded-lg bg-muted px-4 py-3 text-sm">{t('changes.note')}</div>
  <form action="/admin/rewards/data-centre" className="flex flex-wrap items-end gap-2 text-sm" aria-label={t('changes.filters')}>
   <input type="hidden" name="tab" value="changes"/>{sp.cycle&&<input type="hidden" name="cycle" value={sp.cycle}/>}
   <Field label={t('changes.by')}><select name="by" defaultValue={by} className={inputCls}>
    <option value="company">{t('changes.byCompany')}</option><option value="person">{t('changes.byPerson')}</option></select></Field>
   <Field label={t('changes.outcome')}><select name="outcome" defaultValue={sp.outcome??'all'} className={inputCls}>
    {REWARD_DATA_CHANGES_OUTCOMES.filter(o=>by==='company'||o!=='failed').map(o=><option key={o} value={o}>{t(`changes.outcomes.${o}`)}</option>)}</select></Field>
   <Field label={t('changes.run')}><select name="run" defaultValue={sp.run??''} className={inputCls}>
    <option value="">{t('changes.allRuns')}</option>{changes.runs.map(run=><option key={run.id} value={run.id}>{runLabel(run)}</option>)}</select></Field>
   <Button type="submit" size="sm" variant="outline">{t('show')}</Button>
  </form>
  <p className="text-sm text-muted-foreground" data-testid="dc-changes-total">{total!.capped?t('changes.totalCapped'):t('changes.total',{count:total!.count})}</p>
  {changes.rows.length===0?<p className="text-sm">{t('changes.empty')}</p>
  :<div className="relative overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[52rem] text-sm">
   <caption className="sr-only">{t(by==='company'?'changes.captionCompany':'changes.captionPerson')}</caption>
   {changes.by==='company'?<>
    <thead className="bg-muted/50"><tr><th scope="col" className={th}>{t('changes.columns.company')}</th><th scope="col" className={th}>{t('changes.columns.run')}</th>
     <th scope="col" className={th}>{t('changes.columns.outcome')}</th><th scope="col" className={`${th} text-right`}>{t('changes.columns.people')}</th>
     <th scope="col" className={th}>{t('changes.columns.what')}</th><th scope="col" className={th}><span className="sr-only">{t('changes.columns.open')}</span></th></tr></thead>
    <tbody className="divide-y divide-border">{changes.rows.map(row=><tr key={row.key} className="align-top" data-testid="dc-change-row" data-outcome={row.outcome}>
     <th scope="row" className="px-3 py-2 text-left font-semibold">{row.company}</th>
     <td className="px-3 py-2 text-muted-foreground">{runLabel(row)}</td>
     <td className="px-3 py-2"><HomePill tone={OUTCOME_TONE[row.outcome]}>{t(`changes.outcomes.${row.outcome}`)}</HomePill>
      {row.outcome==='failed'&&<span className="mt-1 block text-xs text-muted-foreground">{t(`sync.reasons.${row.reason==='structure_pending'||row.reason==='overlapping_assignment'||row.reason==='review_changed'?row.reason:'other'}`)}</span>}
      {row.needsAccept&&<span className="mt-1 block text-xs text-muted-foreground">{row.acceptedAt?t('changes.accepted',{at:at(row.acceptedAt)}):t('changes.awaitingAccept')}</span>}</td>
     <td className="px-3 py-2 text-right tabular-nums">{row.outcome==='failed'?'—':row.changed}</td>
     <td className="px-3 py-2">{Object.entries(row.counts??{}).filter(([,n])=>Number(n)>0).map(([key,n])=>`${category(key)} ${n}`).join(' · ')||'—'}</td>
     <td className="px-3 py-2 text-right whitespace-nowrap"><Link href={`/rewards/${row.unitId}`} className="font-semibold text-primary hover:underline">{t('changes.open')}</Link>
      {canCorrect&&<Link href={dataCentreHref(sp,{tab:'changes',panel:'correct',unit:row.unitId},'#dc-correct')} className="ml-3 font-semibold text-primary hover:underline">{t('correct.link')}</Link>}</td>
    </tr>)}</tbody></>
   :<>
    <thead className="bg-muted/50"><tr><th scope="col" className={th}>{t('changes.columns.person')}</th><th scope="col" className={th}>{t('changes.columns.company')}</th>
     <th scope="col" className={th}>{t('changes.columns.run')}</th><th scope="col" className={th}>{t('changes.columns.what')}</th><th scope="col" className={th}>{t('changes.columns.outcome')}</th></tr></thead>
    <tbody className="divide-y divide-border">{changes.rows.map(row=><tr key={row.key} className="align-top" data-testid="dc-change-row" data-outcome={row.applied?'applied':'pending'}>
     <th scope="row" className="px-3 py-2 text-left font-semibold">{row.name}<span className="block text-xs font-normal text-muted-foreground">{row.employeeCode}</span></th>
     <td className="px-3 py-2"><Link href={`/rewards/${row.unitId}`} className="hover:text-primary hover:underline">{row.company}</Link></td>
     <td className="px-3 py-2 text-muted-foreground">{runLabel(row)}</td>
     <td className="px-3 py-2">{row.categories.map(category).join(' · ')||'—'}</td>
     <td className="px-3 py-2"><HomePill tone={row.applied?'ok':'warn'}>{t(`changes.outcomes.${row.applied?'applied':'pending'}`)}</HomePill></td>
    </tr>)}</tbody></>}
  </table></div>}
  {(sp.after||changes.more)&&<nav aria-label={t('pages')} className="flex gap-3 text-sm">
   {sp.after&&<Link href={dataCentreHref(sp,{tab:'changes',after:null})} className="font-semibold text-primary hover:underline">{t('changes.first')}</Link>}
   {changes.more&&last&&<Link href={dataCentreHref(sp,{tab:'changes',after:last})} className="font-semibold text-primary hover:underline">{t('next')}</Link>}
  </nav>}
  {correctPanel}
 </div>;
}

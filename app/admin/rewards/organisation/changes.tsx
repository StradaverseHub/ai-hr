'use client';
/** Board 3ce28eef — Organisation & route: the "Organisation changes" notice (changes since the oldest one nobody has
 * reviewed, counted by kind, each with a Review link to its row; Group Rewards marks them reviewed for the whole team),
 * the flags under a company row, and the "apply to this review?" decision for a review past Draft (Apply or Keep with a
 * reason). Everything is decided by the owner (packs/rewards/organisation.ts and the 8170 definers); this only shows
 * it and posts the choice. */
import {useTranslations} from 'next-intl';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button,Card,inputCls} from '@/components/ui';
import {rewardOrgChangeCounts,type RewardOrgChange,type RewardOrgChanges} from '@/packs/rewards/organisation-model';
import {decideOrgChangeAction,markOrgChangesReviewedAction} from './actions';

const iso=(v:string|null|undefined)=>v?String(v).slice(0,10):'';
function useDay(locale:string){
 return (v:string|null|undefined)=>{const d=iso(v);return d?new Intl.DateTimeFormat(locale==='en'?'en-GB':locale,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${d}T00:00:00Z`)):'';};
}
const hidden=(fields:Record<string,string>)=>Object.entries(fields).map(([k,v])=><input key={k} type="hidden" name={k} value={v}/>);

export function OrgChangesNotice({year,cycleId,changes,canEdit,locale}:{year:number;cycleId:string;changes:RewardOrgChanges;canEdit:boolean;locale:string}){
 const t=useTranslations('rewardOrganisation.sync'),day=useDay(locale);
 const open=changes.items.filter(c=>!c.reviewed);
 if(!changes.total&&!changes.pending)return null;
 const counts=rewardOrgChangeCounts(changes.counts);
 const describe=(c:RewardOrgChange)=>{
  const company=c.company??c.after.company??c.before?.company??'';
  switch(c.kind){
   case 'new':return t('item.new',{company,unit:c.after.businessUnit??t('noBusinessUnit')});
   case 'moved':return t('item.moved',{company,from:c.before?.businessUnit??t('noBusinessUnit'),to:c.after.businessUnit??t('noBusinessUnit'),date:day(c.effectiveOn)});
   case 'renamed':return t('item.renamed',{company,from:c.before?.company??''});
   case 'bu_renamed':return t('item.bu_renamed',{company,from:c.before?.businessUnit??'',to:c.after.businessUnit??''});
   default:return t('item.not_listed',{company,date:day(c.effectiveOn)});
  }
 };
 return<Card id="org-changes" className="space-y-2 border-amber-300 p-4 dark:border-amber-800" role="status" data-testid="org-changes">
  <div className="flex flex-wrap items-baseline justify-between gap-2">
   <h2 className="text-sm font-semibold">{t('title')}</h2>
   {canEdit&&open.length>0&&<ActionNavigateForm action={markOrgChangesReviewedAction}>{hidden({cycleId,year:String(year)})}<Button type="submit" size="sm" variant="outline">{t('markAll')}</Button></ActionNavigateForm>}
  </div>
  {changes.total>0&&<p className="text-sm">{t('summary',{count:changes.total,date:day(changes.since)})}{counts.length?': ':''}{counts.map(c=>t(`kinds.${c.kind}`,{count:c.count})).join(', ')}</p>}
  {changes.pending>0&&<p className="text-sm font-semibold text-amber-700 dark:text-amber-400">{t('pending',{count:changes.pending})}</p>}
  <ul className="divide-y divide-border text-[13px]">{open.map(c=><li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
   <span>{describe(c)}</span>
   <span className="flex items-center gap-3">
    <a href={c.kind==='not_listed'?'#org-not-listed':`#org-${c.companyId}`} className="font-semibold text-primary hover:underline">{t('review')}</a>
    {canEdit&&<ActionNavigateForm action={markOrgChangesReviewedAction}>{hidden({cycleId,year:String(year),changeId:c.id})}<button type="submit" className="text-xs text-muted-foreground hover:underline">{t('markOne')}</button></ActionNavigateForm>}
   </span>
  </li>)}</ul>
  {changes.total>open.length&&<p className="text-xs text-muted-foreground">{t('more',{count:changes.total-open.length})}</p>}
 </Card>;
}

/** The flags under one company row, and the Apply / Keep decision for a review past Draft. */
export function OrgRowFlags({cycleId,companyId,flags,next,hasReview,canEdit,locale}:{cycleId:string;companyId:string;flags:readonly RewardOrgChange[];
 next:{businessUnit:string|null;effectiveOn:string}|null;hasReview:boolean;canEdit:boolean;locale:string}){
 const t=useTranslations('rewardOrganisation.sync'),day=useDay(locale);
 const shown=flags.filter(f=>!f.reviewed||f.pending);
 return<div className="mt-1 space-y-1 text-[11px] font-semibold">
  {shown.map(f=><div key={f.id} className="text-amber-700 dark:text-amber-400" data-flag={f.kind}>
   {f.kind==='new'?t('flags.new'):f.kind==='moved'?t('flags.moved',{from:f.before?.businessUnit??t('noBusinessUnit'),date:day(f.effectiveOn)})
    :f.kind==='renamed'?t('flags.renamed',{from:f.before?.company??''}):f.kind==='bu_renamed'?t('flags.bu_renamed',{from:f.before?.businessUnit??''}):null}
   {f.unitFollow==='blocked'&&<div>{t('flags.blocked',{unit:f.after.businessUnit??''})}</div>}
   {f.pending&&<OrgDecision cycleId={cycleId} companyId={companyId} change={f} canEdit={canEdit}/>}
  </div>)}
  {next&&<div className="text-muted-foreground">{t('flags.next',{unit:next.businessUnit??t('noBusinessUnit'),date:day(next.effectiveOn)})}</div>}
  {!hasReview&&<div className="font-normal text-muted-foreground">{t('flags.noReview')}</div>}
 </div>;
}

function OrgDecision({cycleId,companyId,change,canEdit}:{cycleId:string;companyId:string;change:RewardOrgChange;canEdit:boolean}){
 const t=useTranslations('rewardOrganisation.sync');
 return<div className="mt-1 space-y-1 rounded-md border border-amber-300 p-2 font-normal text-foreground dark:border-amber-800" data-testid="org-decision">
  <p className="font-semibold">{t('decide.question')}</p>
  <p className="text-muted-foreground">{t('decide.detail',{from:change.before?.businessUnit??t('noBusinessUnit'),to:change.after.businessUnit??t('noBusinessUnit')})}</p>
  {canEdit&&<ActionNavigateForm action={decideOrgChangeAction} className="flex flex-wrap items-end gap-2">
   {hidden({cycleId,companyId,changeId:change.id})}
   <label className="flex items-center gap-1"><input type="radio" name="decision" value="apply" required/>{t('decide.apply')}</label>
   <label className="flex items-center gap-1"><input type="radio" name="decision" value="keep" required/>{t('decide.keep')}</label>
   <input name="reason" required minLength={10} maxLength={2000} aria-label={t('decide.reason')} placeholder={t('decide.reason')} className={`${inputCls} h-8 w-[260px]`}/>
   <Button type="submit" size="sm">{t('decide.submit')}</Button>
  </ActionNavigateForm>}
 </div>;
}

import {getLocale,getTranslations} from 'next-intl/server';
import {requireModule} from '@/lib/authz';
import {scopedSession} from '@/lib/scope';
import {Button,Card,Field,PageHeader,inputCls} from '@/components/ui';
import {rewardBudgetExemptions,rewardExemptionOf} from '@/packs/rewards/limit-controls';
import {REWARD_HOME_STAGE_TONE,rewardHomeStage} from '@/packs/rewards/home-model';
import {ExemptionsEditor,type ExemptionView} from './editor';
import {SharingEditor,type SharingView} from './sharing-editor';
import {rewardBudgetSharingOf} from '@/packs/rewards/budget-sharing';

/** Board ce856fee — Reward Desk › Configuration › Exemptions, as v42 cfg 'general': "Companies exempt from the budget
 * limits · n of n" for the year-end cycle, v42's four-point note and the EXEMPT COMPANIES table (company, business unit,
 * status, reason, last change) with the add and remove buttons. The owner is reward_budget_exemption (migration 7980):
 * one row per company and cycle with a required reason; every change is logged (Activity). An exempt company's overspend
 * on its pools and the 100% bonus cap becomes a note instead of blocking submission; every other guardrail applies.
 * Group Rewards edits, CTRO and EC view, everyone else (a direct link included) sees "You don't have access". One
 * statement for the whole page. */
export default async function ExemptionsPage({searchParams}:{searchParams:Promise<{cycle?:string}>}){
 await requireModule('rewards');const {s}=await scopedSession(),t=await getTranslations('rewardDeskExemptions'),home=await getTranslations('rewardHome'),sp=await searchParams;
 const data=await rewardBudgetExemptions(s,sp.cycle??null);
 if(!data)return<div className="space-y-3"><PageHeader title={t('title')}/><Card className="space-y-2 p-5"><h2 className="font-semibold">{t('noAccess')}</h2><p className="text-sm text-muted-foreground">{t('noAccessHelp')}</p></Card></div>;
 if(!data.cycle)return<div className="space-y-4"><PageHeader title={t('title')} description={t('description')}/><Card className="p-5 text-sm text-muted-foreground">{t('noCycle')}</Card></div>;
 const locale=await getLocale(),tag=locale==='en'?'en-GB':locale;
 const day=(iso:string)=>iso?new Intl.DateTimeFormat(tag,{day:'2-digit',month:'short',timeZone:'Asia/Kuala_Lumpur'}).format(new Date(iso)):'';
 const pct=(bp:number|null|undefined,fallback:number)=>((bp??fallback)/100).toLocaleString(tag,{maximumFractionDigits:2});
 const rows:ExemptionView[]=data.companies.flatMap(c=>{const x=rewardExemptionOf(data,c.id);if(!x?.active)return[];
  const stage=rewardHomeStage(c.status,c.returned,c.released);
  return[{companyId:c.id,company:c.name,businessUnits:c.businessUnits,stage:stage?home(`stage.${stage}`):c.status,tone:stage?REWARD_HOME_STAGE_TONE[stage]:'mute',
   reason:x.reason,revision:x.revision,legacy:!!x.legacy,lastChange:x.legacy?t('legacyChange',{date:day(x.changedAt)}):t('lastChange',{name:x.changedBy??t('groupRewards'),date:day(x.changedAt)})}];});
 const exemptIds=new Set(rows.map(r=>r.companyId));
 const choices=data.companies.filter(c=>!exemptIds.has(c.id)).map(c=>({id:c.id,name:c.name,revision:data.exemptions.find(e=>e.companyId===c.id)?.revision??0}));
 // Board 189d139a: the second exemption type, budget sharing within a Business Unit (same statement, section `sharing`).
 const sharing=rewardBudgetSharingOf(data);
 const sharingUnits:SharingView[]=(sharing?.businessUnits??[]).map(b=>{const r=sharing?.rows.find(x=>x.businessUnitId===b.id)??null;
  return{businessUnitId:b.id,businessUnit:b.name,companies:b.companies.map(c=>({id:c.id,name:c.name})),row:r&&{id:r.id,active:r.active,salary:r.salary,bonus:r.bonus,companyIds:r.companies,
   approvedBy:r.approvedBy,approvalDate:r.approvalDate,approvalReference:r.approvalReference,reason:r.reason,revision:r.revision,
   lastChange:t('lastChange',{name:r.changedBy??t('groupRewards'),date:day(r.changedAt)}),evidence:r.evidence.map(e=>({id:e.id,name:e.name}))}};});
 return<div className="w-full space-y-4">
  <PageHeader title={t('title')} description={t('description')}/>
  <div className="border-b border-border"/>
  {data.cycles.length>1&&<form className="flex flex-wrap items-end gap-3">
   <Field label={t('cycle')}><select name="cycle" defaultValue={data.cycle.id} className={inputCls}>{data.cycles.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
   <Button variant="outline">{t('show')}</Button></form>}
  <div className="flex flex-wrap items-baseline justify-between gap-2 px-1 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
   <h2>{t('heading',{count:rows.length,total:data.companies.length})}</h2><span>{t('appliesTo')}</span></div>
  <div role="note" className="rounded-lg bg-muted px-4 py-3 text-sm"><ul className="list-disc space-y-1 pl-5">
   <li>{t('notes.standard')}</li><li>{t('notes.only')}</li><li>{t('notes.note')}</li>
   <li>{t('notes.other',{without:pct(data.limits?.withoutPromotion,1000),with:pct(data.limits?.withPromotion,3000)})}</li></ul></div>
  <ExemptionsEditor cycleId={data.cycle.id} canEdit={data.access==='edit'} rows={rows} choices={choices}/>
  {sharing&&<SharingEditor cycleId={data.cycle.id} cycleName={data.cycle.name} canEdit={data.access==='edit'} units={sharingUnits}/>}
  {data.access!=='edit'&&<p role="note" className="rounded-lg bg-muted px-3.5 py-3 text-sm text-muted-foreground">{t('viewOnly')}</p>}
 </div>;
}

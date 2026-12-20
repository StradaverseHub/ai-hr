import Link from 'next/link';
import {getLocale,getTranslations} from 'next-intl/server';
import {scopedSession} from '@/lib/scope';
import {requireModule} from '@/lib/authz';
import {dateTimeFormatter} from '@/lib/date-time-formatter';
import {formatMoney} from '@/lib/money';
import {rewardActivity,rewardActivityActorRole,rewardActivityFilter,rewardActivityQuery,type RewardActivityParams,type RewardActivityRow} from '@/packs/rewards/team-review';
import {HomePill} from '../home/pills';
import type {RewardHomeTone} from '@/packs/rewards/home-model';

const TONE:Record<RewardActivityRow['kind'],RewardHomeTone>={submission:'info',approval:'ok',return:'block',override:'exc',figures:'mute',configuration:'warn',access:'info',decision:'mute',transfer:'warn'};
const CHIPS=['submission','approval','return','override','configuration','access','figures','transfer'] as const;

/**
 * Boards efe64e48 and f156ce40 — Reward Desk › Activity: the audit trail nobody can edit. Every submission, approval, return,
 * CTRO override, figure change and configuration or access change, newest first, 50 at a time, with who, when, before and
 * after values and the reason. What each reader sees is decided in app.reward_activity_page (Group Rewards, CTRO and EC:
 * their whole group; PBP: their companies; Payroll: approvals of packs approved for payroll; never entries about the reader's
 * own record). Replaces /admin/rewards/change-log.
 */
export default async function RewardActivityPage({searchParams}:{searchParams:Promise<RewardActivityParams>}){
 await requireModule('rewards');
 const {s}=await scopedSession(),sp=await searchParams,filter=rewardActivityFilter(sp);
 const t=await getTranslations('rewardActivity'),roles=await getTranslations('rewardHome'),locale=await getLocale();
 const data=await rewardActivity(s,filter);
 if(!data.allowed)return <div className="space-y-3"><h1 className="text-2xl font-semibold">{t('title')}</h1><p role="status">{t('noAccess')}</p></div>;
 const tag=locale==='en'?'en-GB':locale;
 const when=(iso:string)=>dateTimeFormatter(tag,{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Asia/Kuala_Lumpur'}).format(new Date(iso));
 const count=(value:{count:number;capped:boolean})=>`${new Intl.NumberFormat(locale).format(value.count)}${value.capped?'+':''}`;
 const value=(field:string,raw:unknown)=>{
  if(raw==null)return '—';
  if(typeof raw==='number'){
   if(field==='bonusCents'||field==='lumpCents')return formatMoney(raw/100,'MYR',locale);
   if(field==='multiplierBp')return new Intl.NumberFormat(locale,{minimumFractionDigits:2,maximumFractionDigits:2}).format(raw/10000);
   if(field.endsWith('Bp'))return `${new Intl.NumberFormat(locale,{maximumFractionDigits:2}).format(raw/100)}%`;
  }
  if((field==='promotionGrade'||field==='currentGrade')&&typeof raw==='string')return t('grade',{grade:raw});
  if((field==='erDecision'||field==='pipDecision')&&typeof raw==='string')return t(`case.${field}.${raw}`);
  return typeof raw==='string'?raw:'';
 };
 const headline=(row:RewardActivityRow)=>{
  const role=rewardActivityActorRole(row);
  const who=[role?roles(`roles.${role}`):null,row.actorName].filter(Boolean).join(' · ')||(row.config?.system?t('system'):t('someone'));
  // 6ea6a6fc: a review cancelled or restored (by itself or with its plan's removal) is a change-log row of its own.
  // 189d139a: a budget transfer step between two companies of a Business Unit.
  if(row.kind==='transfer'&&row.transfer){const x=row.transfer,action=['raised','approved','returned','reversed'].includes(row.action??'')?row.action!:'raised';
   return <><b>{who}</b> {t(`what.transfer.${action}`,{amount:formatMoney(x.amountCents/100,'MYR',locale),part:t(x.pool?`transferPart.${x.pool}`:'transferPart.bonus',{plan:t(`transferPlan.${x.plan}`)}),
    from:x.fromCompany??'—',to:x.toCompany??'—'})}</>;}
  const what=row.kind==='configuration'&&(row.action==='review-cancelled'||row.action==='review-restored')?t(row.action==='review-cancelled'?'what.reviewCancelled':'what.reviewRestored',{item:row.subjectName??''})
   :row.kind==='configuration'||row.kind==='access'?t(row.config?.system?'what.system':'what.config',{item:row.subjectName??''})
   :row.kind==='override'?t('what.override',{person:row.subjectName??''})
   :row.kind==='figures'?t('what.figures',{person:row.subjectName??''})
   :row.action==='return'||row.action==='reject'||row.action==='withdraw'?t(`what.return.${row.toStage==='bg'?'bg':'bu'}`)
   :row.action==='submit'?t('what.submit')
   :row.action==='approve'?t(`what.approve.${row.fromStage==='ec'?'ec':row.fromStage==='ctro'?'ctro':row.fromStage==='gr'?'gr':'bg'}`)
   :t('what.decision');
  return <><b>{who}</b> {what}</>;
 };
 const changeList=(row:RewardActivityRow)=>{
  if(row.kind==='transfer'){const b=row.transfer?.balances,m=(n:number|undefined)=>n==null?'—':formatMoney(n/100,'MYR',locale);
   const sides=([['from',row.transfer?.fromCompany],['to',row.transfer?.toCompany]] as const).flatMap(([side,company])=>{const s=b?.[side];if(!s?.before&&!s?.after)return[];
    return[{label:t('transferAvailable',{company:company??'—'}),before:m(s.before?.availableCents),after:m(s.after?.availableCents)}];});
   return sides.length?<ul className="mt-1 flex flex-wrap gap-1.5">{sides.map((item,i)=><li key={i} className="rounded bg-muted px-2 py-0.5 text-xs" data-activity-transfer-balance>{item.label} <s className="text-destructive">{item.before}</s> → <b className="text-emerald-700 dark:text-emerald-300">{item.after}</b></li>)}</ul>:null;}
  const items=row.kind==='configuration'||row.kind==='access'?(row.config?.lines??[]).map(line=>({label:line.label,before:line.before??'—',after:line.after??'—'}))
   :row.changes.map(change=>({label:t.has(`field.${change.field}`)?t(`field.${change.field}`):change.field,before:value(change.field,change.before),after:value(change.field,change.after),
    // 045cfc16 rev 2: the person's current grade beside a nomination is a fact, not a change.
    fact:change.field==='currentGrade'}));
  if(!items.length)return null;
  return <ul className="mt-1 flex flex-wrap gap-1.5">{items.map((item,i)=><li key={i} className="rounded bg-muted px-2 py-0.5 text-xs" data-activity-field={'fact' in item&&item.fact?'currentGrade':undefined}>{item.label} {'fact' in item&&item.fact?<b>{item.after}</b>:item.before||item.after?<><s className="text-destructive">{item.before}</s> → <b className="text-emerald-700 dark:text-emerald-300">{item.after}</b></>:t('changed')}</li>)}</ul>;
 };
 const params:RewardActivityParams={type:sp.type,company:sp.company,bu:sp.bu,person:sp.person,user:sp.user,from:sp.from,to:sp.to};
 const kept=Object.fromEntries(Object.entries(params).filter(([key,v])=>v&&key!=='type')) as Record<string,string>;
 return <div className="w-full space-y-5" data-reward-activity>
  <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
   <div><h1 className="text-2xl font-semibold">{t('title')}</h1><p className="text-sm text-muted-foreground">{t('subtitle')}</p></div>
   {/* The configuration change log's own bounded, audited export (packs/rewards/config-change.ts) keeps its reader rule. */}
   {(data.counts.configuration.count>0||data.counts.access.count>0)&&<a href={`/admin/rewards/change-log/export?${new URLSearchParams(Object.entries({company:filter.companyId,actor:filter.actor,from:filter.from,to:filter.to}).flatMap(([k,v])=>v?[[k,v]]:[])).toString()}`} download className="rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-accent">{t('exportConfig')}</a>}
  </header>
  <form className="flex flex-wrap items-end gap-3">
   {sp.type&&<input type="hidden" name="type" value={sp.type}/>}
   <label className="space-y-1 text-xs font-medium">{t('filters.businessUnit')}<select name="bu" defaultValue={filter.businessUnitId??''} className="block h-9 rounded-md border border-border bg-background px-2 text-sm font-normal"><option value="">{t('filters.allBusinessUnits')}</option>{data.businessUnits.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
   <label className="space-y-1 text-xs font-medium">{t('filters.company')}<select name="company" defaultValue={filter.companyId??''} className="block h-9 rounded-md border border-border bg-background px-2 text-sm font-normal"><option value="">{t('filters.allCompanies')}</option>{data.companies.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
   <label className="space-y-1 text-xs font-medium">{t('filters.person')}<input name="person" defaultValue={filter.subject??''} maxLength={120} placeholder={t('filters.searchName')} className="block h-9 rounded-md border border-border bg-background px-2 text-sm font-normal"/></label>
   <label className="space-y-1 text-xs font-medium">{t('filters.user')}<input name="user" defaultValue={filter.actor??''} maxLength={120} placeholder={t('filters.anyone')} className="block h-9 rounded-md border border-border bg-background px-2 text-sm font-normal"/></label>
   <label className="space-y-1 text-xs font-medium">{t('filters.from')}<input type="date" name="from" defaultValue={filter.from??''} className="block h-9 rounded-md border border-border bg-background px-2 text-sm font-normal"/></label>
   <label className="space-y-1 text-xs font-medium">{t('filters.to')}<input type="date" name="to" defaultValue={filter.to??''} className="block h-9 rounded-md border border-border bg-background px-2 text-sm font-normal"/></label>
   <button type="submit" className="h-9 rounded-md border border-border px-3 text-sm font-medium hover:bg-accent">{t('filters.apply')}</button>
  </form>
  <nav aria-label={t('filters.types')} className="flex flex-wrap gap-1.5">
   <Link href={`/rewards/activity${rewardActivityQuery(kept)}`} aria-current={!filter.kind?'true':undefined} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${!filter.kind?'border-primary bg-primary/5 font-semibold text-primary':'border-border hover:bg-accent'}`}>{t('kinds.all')}<span className="text-xs text-muted-foreground">{count(data.counts.all)}</span></Link>
   {CHIPS.map(kind=><Link key={kind} href={`/rewards/activity${rewardActivityQuery(kept,{type:kind})}`} aria-current={filter.kind===kind?'true':undefined} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${filter.kind===kind?'border-primary bg-primary/5 font-semibold text-primary':'border-border hover:bg-accent'}`}>{t(`kinds.${kind}`)}<span className="text-xs text-muted-foreground">{count(data.counts[kind])}</span></Link>)}
  </nav>
  <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_18rem]">
   <div className="min-w-0 space-y-3">
    <p role="note" className="rounded-md bg-muted/60 px-3 py-2 text-sm">{t('readOnly')}</p>
    {data.rows.length?<ol className="divide-y divide-border overflow-hidden rounded-lg border border-border">{data.rows.map(row=><li key={`${row.kind}:${row.id}`} className="grid gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[9rem_minmax(0,1fr)_auto]">
     <time dateTime={row.at} className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{when(row.at)}</time>
     <div className="min-w-0 text-sm">
      <p>{headline(row)}{(row.company||row.businessUnit)&&<span className="text-xs text-muted-foreground"> · {[row.company,row.kind==='override'||row.kind==='figures'?null:row.businessUnit].filter(Boolean).join(' · ')}</span>}</p>
      {changeList(row)}
      {row.reason&&<p className="mt-1 text-xs text-muted-foreground">{t('reason',{reason:row.reason})}</p>}
     </div>
     <span className="justify-self-start sm:justify-self-end"><HomePill tone={TONE[row.kind]}>{t(`kinds.${row.kind}`)}</HomePill></span>
    </li>)}</ol>:<p className="rounded-lg border border-border p-6 text-sm text-muted-foreground">{t('empty')}</p>}
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
     <span className="text-muted-foreground">{t('showingOf',{shown:data.rows.length,total:count(filter.kind?data.counts[filter.kind]:data.counts.all)})}</span>
     <span className="flex gap-3">{filter.before&&<Link href={`/rewards/activity${rewardActivityQuery(params)}`} className="text-primary hover:underline">{t('newest')}</Link>}
      {data.next&&<Link href={`/rewards/activity${rewardActivityQuery(params,{before:data.next.id,at:data.next.at})}`} className="rounded-md border border-border px-3 py-1.5 font-medium hover:bg-accent">{t('older')}</Link>}</span>
    </div>
   </div>
   <aside className="space-y-2 rounded-lg border border-border p-4 text-sm" aria-labelledby="activity-who"><h2 id="activity-who" className="font-semibold">{t('who.title')}</h2>
    <ul className="list-disc space-y-1 pl-5 text-muted-foreground">{['group','pbp','payroll','own','ec'].map(k=><li key={k}>{t(`who.${k}`)}</li>)}</ul></aside>
  </div>
 </div>;
}

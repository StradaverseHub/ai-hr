import Link from 'next/link';
import {getLocale,getTranslations} from 'next-intl/server';
import {requireModule} from '@/lib/authz';
import {scopedSession} from '@/lib/scope';
import {rewardRulesPage} from '@/packs/rewards/limit-controls';
import {Button,Card,Field,PageHeader,inputCls,tableWrapCls,tbodyCls,thCls,theadCls} from '@/components/ui';
import {REWARD_RULE_CATEGORIES,rewardRulesValues,type RewardRuleControl} from './rules-model';

const CONTROL_TONE:Record<RewardRuleControl,string>={
 hard:'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
 soft:'bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300',
 note:'bg-primary/10 text-primary',
 rule:'bg-muted text-muted-foreground',
};

/** Board efe64e48 — Reward Desk › Configuration › Rules, as v42's Rules view: "What the engine applies this cycle", the
 * note pointing to Matrices, and "Rules and limits by category" (rule, what it does, limit or control, reference) in v42's
 * seven categories. The limit values and eligibility dates are the cycle's own: the year's Limit Controls version
 * (Budgets & limits) and the cycle's review dates, read in one statement (app.reward_rules_page). Visible to Group
 * Rewards, CTRO, Executive Chairman and the PBP team, as v42 shows it, each narrowed by the Role permissions row
 * "Rules"; everyone else, a direct link included, sees "You don't have access". */
export default async function RewardRulesPage({searchParams}:{searchParams:Promise<{cycle?:string}>}){
 await requireModule('rewards');const {s}=await scopedSession(),sp=await searchParams,t=await getTranslations('rewardDeskRules');
 const data=await rewardRulesPage(s,sp.cycle??null);
 if(!data)return<div className="space-y-3"><PageHeader title={t('title')}/><Card className="space-y-2 p-5"><h2 className="font-semibold">{t('noAccess')}</h2><p className="text-sm text-muted-foreground">{t('noAccessHelp')}</p></Card></div>;
 const locale=await getLocale(),tag=locale==='en'?'en-GB':locale;
 const number=(n:number,digits?:number)=>n.toLocaleString(tag,digits===undefined?{maximumFractionDigits:2}:{minimumFractionDigits:digits,maximumFractionDigits:digits});
 const day=(iso:string|null)=>iso?new Intl.DateTimeFormat(tag,{day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(`${iso.slice(0,10)}T00:00:00Z`)):'—';
 const values=rewardRulesValues(data.values,data.cycle.year,{joinedBefore:day(data.dates.joinedBefore),confirmedBy:day(data.dates.confirmedBy),blockedFrom:day(data.dates.blockedFrom),blockedTo:day(data.dates.blockedTo)},number);
 return<div className="w-full space-y-4">
  <PageHeader title={t('title')} description={t('description')}/>
  {data.cycles.length>1&&<form className="flex flex-wrap items-end gap-3">
   <Field label={t('cycle')}><select name="cycle" defaultValue={data.cycle.id} className={inputCls}>{data.cycles.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
   <Button variant="outline">{t('show')}</Button></form>}
  <p role="note" className="rounded-lg bg-muted px-3.5 py-3 text-sm text-muted-foreground">{t('matricesNote')}</p>
  {/* Board 44c00a5d: the full set-up authority edits every rule that is not fixed, at the rule's single owner. */}
  {data.edit&&<div role="note" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border px-3.5 py-3 text-sm">
   <Link href="/admin/rewards/budgets-limits" className="font-semibold text-primary hover:underline">{t('editLimits')} ›</Link>
   <Link href={`/admin/rewards/eligibility?cycle=${data.cycle.id}`} className="font-semibold text-primary hover:underline">{t('editDates')} ›</Link>
   <span className="text-muted-foreground">{t('fixedRules')}</span></div>}
  <div className="flex flex-wrap items-baseline justify-between gap-2 px-1 pt-2 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
   <h2>{t('heading')}</h2><span>{t('legend')}</span></div>
  <div className={`${tableWrapCls} bg-card`}><table className="w-full min-w-[860px] table-fixed text-sm">
   <colgroup><col className="w-[190px]"/><col/><col className="w-[190px]"/><col className="w-[96px]"/></colgroup>
   <thead className={theadCls}><tr>{(['rule','what','limit','ref'] as const).map(k=><th key={k} scope="col" className={thCls}>{t(`columns.${k}`)}</th>)}</tr></thead>
   <tbody className={tbodyCls}>{REWARD_RULE_CATEGORIES.map(category=>[
    <tr key={category.key} className="bg-muted/60"><th colSpan={4} scope="colgroup" className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-[0.08em]">
     {t(`categories.${category.key}.title`)}{category.key!=='data'&&<span className="font-medium normal-case tracking-normal text-muted-foreground"> · {t(`categories.${category.key}.sub`,values)}</span>}</th></tr>,
    ...category.rows.map(row=><tr key={`${category.key}:${row.key}`} id={`${category.key}-${row.key}`} className="align-top">
     <th scope="row" className="px-3 py-3 text-left font-bold">{t(`rows.${row.key}.title`,values)}</th>
     <td className="px-3 py-3 leading-6 [overflow-wrap:anywhere]">{t(`rows.${row.key}.what`,values)}</td>
     <td className="px-3 py-3"><span className={`inline-block rounded-full px-2.5 py-1 text-xs font-semibold leading-snug ${CONTROL_TONE[row.control]}`}>{t(`rows.${row.key}.limit`,values)}</span></td>
     <td className="whitespace-nowrap px-3 py-3 font-mono text-[13px]">{row.ref}</td>
    </tr>)])}</tbody></table></div>
  <p className="text-xs text-muted-foreground">{data.revision!==null?t('versionLine',{version:data.revision,year:data.cycle.year}):t('baselineLine',{year:data.cycle.year})}</p>
 </div>;
}

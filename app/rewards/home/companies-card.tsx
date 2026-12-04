import Link from 'next/link';
import {useTranslations} from 'next-intl';
import {REWARD_HOME_STAGE_TONE,rewardHomeDue,rewardHomeGroups,sortRewardHomeRows,type RewardHome,type RewardHomeSort} from '@/packs/rewards/home-model';
import {rewardDataAsAt} from '@/packs/rewards/data-sync-model';
import {DuePill,HomePill,useHomeDate} from './pills';

/** v42 homeCompanies: one row per review in view, grouped under its business unit, with its reward year and data date
 * (182c7136: 31 December of the year, provisional until the final data is taken), its stage, the due date of the current
 * step, the visible headcount, whether it waits on the viewer and the company form. */
export function RewardHomeCompaniesCard({home,flat,sort=null,dir='asc',query={}}:{home:RewardHome;flat:boolean;sort?:RewardHomeSort|null;dir?:'asc'|'desc';query?:Record<string,string>}){
 const t=useTranslations('rewardHome'),date=useHomeDate();
 const th='px-4 py-2.5 text-left text-[11px] font-medium uppercase tracking-[0.06em] text-muted-foreground';
 // 182c7136: every column sorts (a sorted table is one flat list) and Export downloads this table, with the same scope.
 const rows=sortRewardHomeRows(home.rows,sort,dir),groups=flat||sort?[{id:'all',label:'',rows}]:rewardHomeGroups(rows);
 const href=(patch:Record<string,string|null>,path='/rewards')=>{const q=new URLSearchParams(query);for(const [k,v] of Object.entries(patch)){if(v===null)q.delete(k);else q.set(k,v);}const text=q.toString();return `${path}${text?`?${text}`:''}`;};
 const sortable=(key:RewardHomeSort,label:string,right=false)=>{const active=sort===key,next=active&&dir==='asc'?'desc':'asc';
  return <th scope="col" aria-sort={active?(dir==='asc'?'ascending':'descending'):undefined} className={`${th}${right?' text-right':''}`}>
   <Link href={href({sort:key,dir:next})} scroll={false} className="inline-flex items-center gap-1 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{label}
    <span aria-hidden className={active?'text-foreground':'opacity-40'}>{active?(dir==='asc'?'↑':'↓'):'↕'}</span></Link></th>;};
 const year=home.cycle?.year??0,state=home.yearData?.state??'provisional',yearEnd=date.long(`${year}-12-31`);
 return <section aria-labelledby="reward-home-companies" className="min-w-0 overflow-hidden rounded-xl border border-border bg-card">
  <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
   <h2 id="reward-home-companies" className="flex flex-wrap items-center gap-2 text-lg font-semibold">{t('companies',{count:rows.length})}
    {home.waiting>0&&<HomePill tone="info" className="text-[11px]">{t('waitingBadge',{count:home.waiting})}</HomePill>}</h2>
   <div className="flex flex-wrap items-center gap-3"><p className="text-sm text-muted-foreground" data-testid="reward-home-approved">{t('approvedOf',{approved:home.approved,total:rows.length})}</p>
    {rows.length>0&&<a href={href({},'/rewards/home/export')} download data-testid="reward-home-export"
     className="inline-flex min-h-9 items-center rounded-md border border-input bg-background px-3 text-sm font-semibold hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t('export')}</a>}</div>
  </div>
  {rows.length?<div className="overflow-x-auto border-t border-border">
   <table className="w-full min-w-[58rem] border-collapse text-sm">
    <caption className="sr-only">{t('caption')}</caption>
    <thead className="bg-muted/50"><tr>
     {sortable('company',t('columns.company'))}{sortable('year',t('columns.year'))}
     {sortable('dataAsAt',t('columns.dataAsAt'))}{sortable('status',t('columns.status'))}
     {sortable('due',t('columns.due'))}{sortable('headcount',t('columns.headcount'),true)}
     {sortable('waiting',t('columns.waiting'))}<th scope="col" className={`${th} text-right`}>{t('columns.form')}</th>
    </tr></thead>
    {groups.map(group=><tbody key={group.id} className="divide-y divide-border border-t border-border">
     {/* v42: Company CEO and BU CEO see one flat list; every wider view is grouped under business-unit headings. */}
     {!flat&&!sort&&<tr className="bg-muted/40"><th scope="colgroup" colSpan={8} className="px-4 py-2.5 text-left text-[11.5px] font-medium uppercase tracking-[0.04em] text-muted-foreground">{group.label}</th></tr>}
     {group.rows.map(row=>{const due=rewardHomeDue(row.due,home.today),asAt=rewardDataAsAt(year,row.dataDate??null,state);return <tr key={row.id} data-testid="reward-home-row" data-stage={row.stage}>
      <th scope="row" className="px-4 py-3 text-left align-top font-semibold">{row.company}
       {row.exempt&&<HomePill tone="mute" className="ml-2 align-middle text-[10.5px]">{t('exempt')}</HomePill>}</th>
      <td className="px-4 py-3 align-top tabular-nums">{year}</td>
      <td className="px-4 py-3 align-top whitespace-nowrap" data-testid="reward-home-data-as-at" data-state={asAt.state}
       title={asAt.state==='provisional'?(asAt.using?t('dataAsAtHint',{date:date.long(asAt.using),final:yearEnd}):t('dataAsAtHintNone',{final:yearEnd})):undefined}>
       {date.long(asAt.date)}{asAt.state!=='legacy'&&<span className="text-muted-foreground"> · {t(asAt.state==='final'?'final':'provisional')}</span>}
       {row.dataUpdate&&<span className="ml-2" data-testid="reward-home-data-updated"><HomePill tone={row.dataUpdate.pendingAccept?'warn':'info'} className="align-middle text-[10.5px]">
        {t('dataUpdated',{count:row.dataUpdate.changed})}{row.dataUpdate.pendingAccept?` · ${t('dataUpdatedAccept')}`:''}</HomePill></span>}</td>
      <td className="px-4 py-3 align-top"><HomePill tone={REWARD_HOME_STAGE_TONE[row.stage]}>{t(`stage.${row.stage}`)}</HomePill></td>
      <td className="px-4 py-3 align-top">{due?<DuePill due={due}/>
       :row.stage==='posted'&&row.payrollDue?<HomePill tone="mute" title={date.long(row.payrollDue)}>{t('payrollChip',{date:date.day(row.payrollDue)})}</HomePill>
       :row.stage==='preparing'&&row.expectedRelease?<span className="text-muted-foreground">{t('expected',{date:date.day(row.expectedRelease)})}</span>
       :<span className="text-muted-foreground" aria-label={t('noDue')}>—</span>}</td>
      <td className="px-4 py-3 text-right align-top tabular-nums">{row.headcount??<span className="text-muted-foreground" aria-label={t('noHeadcount')}>—</span>}</td>
      <td className="px-4 py-3 align-top">{row.waiting?<HomePill tone="info">{t('waitingChip')}</HomePill>:<span className="text-muted-foreground" aria-label={t('notWaiting')}>—</span>}</td>
      <td className="px-4 py-3 text-right align-top"><Link href={`/rewards/${row.id}`} aria-label={t('openFormLabel',{company:row.company,unit:row.businessUnit})}
       className="inline-flex min-h-9 items-center whitespace-nowrap rounded-md border border-input bg-background px-3 text-sm font-semibold hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11">{t('openForm')}</Link></td>
     </tr>;})}
    </tbody>)}
   </table>
  </div>:<p className="border-t border-border px-5 py-4 text-sm text-muted-foreground">{t('empty.noRows')}</p>}
  <p className="px-5 pb-4 pt-2 text-xs text-muted-foreground">{t('note')}</p>
 </section>;
}

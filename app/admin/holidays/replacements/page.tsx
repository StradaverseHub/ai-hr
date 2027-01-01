/** 274894d1 — Replacement public holidays: the rule, the check of existing records after it was saved, and the list of every public holiday
 *  that falls on a rest day. Administrators only; each reader checks the caller again and answers for the employees they administer. */
import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import {AttendanceSettingsNavigation} from '@/components/attendance-settings-navigation';
import {BulkJobWatch} from '@/components/bulk-job-watch';
import {DatabaseErrorText} from '@/components/database-error-text';
import {Pager} from '@/components/pager';
import {Card,EmployeeCode,PageHeader,pageWideCls} from '@/components/ui';
import {isRoleCovered} from '@/core/admin-company-scope';
import {allowedCompanies} from '@/core/read';
import {replacementCaseHistory,replacementCasesPage} from '@/core/replacement-holiday-cases';
import {replacementRuleView,type ReplacementRuleView} from '@/core/replacement-holiday-rule';
import {formatDmy} from '@/lib/date-display';
import {DEFAULT_PAGE_SIZE,keysetPageState,parseKeysetPageQuery} from '@/lib/pagination';
import {replacementHistoryId,replacementListFilters,replacementListParams,replacementListYears} from '@/lib/replacement-holiday-list';
import {REPLACEMENT_LIST_PATH} from '@/lib/roster-replacement';
import {scopedAdmin} from '@/lib/scope';
import {adjustReplacementAction,saveReplacementPolicyAction} from './actions';
import {ReplacementCases} from './case-list';
import {ReplacementRulePanel} from './rule-panel';

/** The check of a large organisation takes many minutes: its page is drawn again less often than a job's. */
const CHECK_WATCH_MS=15_000;

export default async function ReplacementHolidayPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
 const {s,scopeIds}=await scopedAdmin(),sp=await searchParams,t=await getTranslations('replacementHoliday');
 const allowed=(await allowedCompanies(s)).filter(isRoleCovered),companies=allowed.filter(company=>scopeIds.includes(company.id)).map(company=>({value:company.id,label:company.name}));
 const header=<><AttendanceSettingsNavigation/><PageHeader title={t('title')} description={t('description')} back={{href:'/admin/holidays',label:t('back')}}/></>;
 if(!companies.length)return <div className={pageWideCls}>{header}<Card className="p-6 text-sm text-muted-foreground">{t('noCompany')}</Card></div>;
 const {company,...rest}=replacementListFilters(sp),filters={...rest,...(companies.some(own=>own.value===company)?{company}:{})};
 const one=(key:string)=>typeof sp[key]==='string'?sp[key]:undefined;
 const query=parseKeysetPageQuery({page:one('page'),size:one('size'),after:one('after'),before:one('before'),last:one('last'),count:one('count')});
 const asked=replacementHistoryId(sp);
 const [view,list,history]=await Promise.all([
  replacementRuleView(s),
  replacementCasesPage(s,{search:filters.q,result:filters.result,year:filters.year,companyIds:filters.company?[filters.company]:companies.length===allowed.length?null:companies.map(own=>own.value)},query),
  asked?replacementCaseHistory(s,asked):null,
 ]);
 const starts=view?[...view.organisation.versions,...view.own.flatMap(own=>own.state.versions)].map(version=>version.effectiveFrom):[];
 return <div className={pageWideCls}>{header}
  {view&&<><ReplacementRulePanel view={view} companies={companies} save={saveReplacementPolicyAction}/><ExistingRecords progress={view.progress} shown={starts.length>0}/></>}
  <ReplacementCases rows={list.rows} filters={filters} companies={companies} years={view?replacementListYears(view.today,starts,filters.year):[]} size={query.size===DEFAULT_PAGE_SIZE?'':String(query.size)} history={history} adjust={adjustReplacementAction}>
   <Pager basePath={REPLACEMENT_LIST_PATH} params={replacementListParams(filters)} state={keysetPageState(query,list,list.rows.map(row=>row.id))}/>
  </ReplacementCases>
 </div>;
}

/** How far the check of existing records is, and the employees somebody has to look at. */
async function ExistingRecords({progress,shown}:{progress:ReplacementRuleView['progress'];shown:boolean}){
 const t=await getTranslations('replacementHoliday.check');
 return <>
  {shown&&<Card className="space-y-3 p-4" data-replacement-check={progress.active?'running':'done'}>
   <BulkJobWatch running={progress.active} everyMs={CHECK_WATCH_MS}/>
   <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"><h2 id="replacement-check" className="text-base font-semibold">{t(progress.active?'title':'done')}</h2>
    <p className="text-sm tabular-nums text-muted-foreground">{t('count',{checked:progress.checked,employees:progress.employees})}</p></div>
   <progress aria-labelledby="replacement-check" max={Math.max(1,progress.employees)} value={progress.employees?progress.checked:1} className="block h-2.5 w-full overflow-hidden rounded-full accent-primary"/>
   <p className="text-xs text-muted-foreground">{t('hint')}</p>
  </Card>}
  {progress.attention.length>0&&<Card className="p-4" data-replacement-attention=""><h2 className="text-base font-semibold">{t('attention')}</h2>
   <ul className="mt-2 divide-y divide-border text-sm">{progress.attention.map(row=><li key={row.employmentId} className="space-y-1 py-2"><p className="font-medium">{row.name} <EmployeeCode code={row.code}/></p>
    {row.error&&<p className="text-destructive">{t('failed')} <DatabaseErrorText message={row.error}/></p>}
    {row.days.length>0&&<p className="text-muted-foreground">{t('conflict')} {row.days.map((day,index)=><span key={day}>{index>0?', ':''}<Link href={`/attendance/individual/${day}?emp=${encodeURIComponent(row.employmentId)}`} prefetch={false} className="whitespace-nowrap font-medium text-primary underline underline-offset-4">{formatDmy(day)}</Link></span>)}</p>}</li>)}</ul>
   {progress.unsettled>progress.attention.length&&<p className="mt-2 text-sm text-muted-foreground">{t('moreEmployees',{count:progress.unsettled-progress.attention.length})}</p>}</Card>}
 </>;
}

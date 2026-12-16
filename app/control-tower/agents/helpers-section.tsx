import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import type {SessionContext} from '@/db/client';
import {isGroupAdmin} from '@/lib/authz';
import {AGENT_SKILL_CEILINGS,listAgents,readAgentRunsAdmin,readAgentSkillEnablement,type AgentRunsCursor} from '@/core/agent-run';
import {Card,SectionHeader,btnGhost,inputCls} from '@/components/ui';
import {AdminRunsList,AgentSkillsCard,LeaveAgentCard,type LeaveAgentView} from '@/components/agent-helpers/admin-panel';
import {HELPER_RUNS_PAGE,LEAVE_AGENT_KEY,helperRunCompanyChoices,runViewOf,runsCursorOf} from '@/components/agent-helpers/reads';
import {aiManagementHref} from './sections';
import type {AiManagementSearch} from './screen';

/** AI-native S7 (ADR 2026-12-14, S7 addendum section 5): AI helpers in AI Centre's existing administration pages, under
 * their requireAdmin guard. No new page: key 1 for agent skills is a row beside the other job types' keys (Workers), and
 * helper runs sit on Runs.
 *  - AiHelpersAdminCards (Workers, group administrators only, as the AI controls beside it): key 1 with its limits, and
 *    the Leave agent set up or retired. Two reads side by side, one statement each. Each action checks again
 *    (./helper-actions.ts), and so does its owner.
 *  - AiHelperRunsSection (Runs, any administrator): one page of helper runs, newest first, filtered by company. The runs
 *    reader (`ai_agent_run_admin`) decides which runs each administrator sees; the filter only narrows. Two reads side by
 *    side, one statement each.
 * A read that fails shows a plain "unavailable" note: the page around it still draws. */

const GUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const one=(value:unknown):string|undefined=>typeof value==='string'?value:undefined;

export async function AiHelpersAdminCards({session}:{session:SessionContext}){
 if(!isGroupAdmin(session))return null;
 const [t,read]=await Promise.all([getTranslations('agentHelpers'),
  Promise.all([readAgentSkillEnablement(session),listAgents(session)]).catch(()=>null)]);
 if(!read)return <Card id="ai-helpers" className="scroll-mt-4 p-5"><SectionHeader title={t('admin.title')}/>
  <p role="status" className="mt-2 text-sm text-muted-foreground">{t('admin.unavailable')}</p></Card>;
 const [skills,agents]=read;
 const leave=agents.find(agent=>agent.key===LEAVE_AGENT_KEY);
 const agent:LeaveAgentView={state:!leave?.agentId?'none':leave.retired?'retired':'active'};
 return <div id="ai-helpers" className="scroll-mt-4 space-y-4" data-agent-helpers-admin>
  <AgentSkillsCard mayChange bounds={AGENT_SKILL_CEILINGS}
   skills={{enabled:skills.enabled,maxValidityDays:skills.maxValidityDays,maxRunsPerDay:skills.maxRunsPerDay,maxStepsPerRun:skills.maxStepsPerRun,
    maxChangesPerDay:skills.maxChangesPerDay}}/>
  <LeaveAgentCard agent={agent} mayChange/>
 </div>;
}

/** The address of a page of helper runs on Runs: the company filter, then the keyset cursor. */
export function helperRunsHref(companyId:string|null,cursor:AgentRunsCursor|null):string{
 const query=new URLSearchParams();
 if(companyId)query.set('helperCompany',companyId);
 if(cursor){query.set('helpersBefore',cursor.createdAt);query.set('helpersBeforeId',cursor.id);}
 const text=query.toString();
 return `${aiManagementHref('runs')}${text?`?${text}`:''}#ai-helper-runs`;
}

export async function AiHelperRunsSection({session,searchParams}:{session:SessionContext;searchParams:Promise<AiManagementSearch>}){
 const sp=await searchParams;
 const asked=one(sp.helperCompany);
 const companyId=asked&&GUID.test(asked)?asked.toLowerCase():null;
 const cursor=runsCursorOf({before:one(sp.helpersBefore),beforeId:one(sp.helpersBeforeId)});
 const [t,read]=await Promise.all([getTranslations('agentHelpers'),Promise.all([
  helperRunCompanyChoices(session),
  readAgentRunsAdmin(session,{companyId,before:cursor,limit:HELPER_RUNS_PAGE}).catch(error=>{
   // A cursor the reader refuses (edited by hand) is the first page instead.
   if(error instanceof RangeError)return readAgentRunsAdmin(session,{companyId,limit:HELPER_RUNS_PAGE});
   throw error;
  }),
 ]).catch(()=>null)]);
 const names=new Map((read?.[0]??[]).map(company=>[company.companyId,company.name]));
 return <Card id="ai-helper-runs" className="scroll-mt-4 space-y-3 p-5" data-agent-runs-admin-section>
  <SectionHeader title={t('admin.runs.title')}/>
  <p className="text-sm text-muted-foreground">{t('admin.runs.help')}</p>
  {!read?<p role="status" className="text-sm text-muted-foreground">{t('admin.unavailable')}</p>:<>
   <form method="get" action={aiManagementHref('runs',{anchor:'#ai-helper-runs'})} className="flex flex-wrap items-end gap-2" data-agent-runs-filter>
    <label className="flex flex-col gap-1.5 text-sm">
     <span className="font-medium text-muted-foreground">{t('admin.runs.company')}</span>
     <select name="helperCompany" defaultValue={companyId??''} className={`${inputCls} min-w-56 pointer-coarse:min-h-11`}>
      <option value="">{t('admin.runs.all')}</option>
      {read[0].map(company=><option key={company.companyId} value={company.companyId}>{company.name}</option>)}
     </select>
    </label>
    <button type="submit" className={`${btnGhost} pointer-coarse:min-h-11`}>{t('admin.runs.show')}</button>
   </form>
   <AdminRunsList runs={read[1].rows.map(row=>runViewOf(row,names))}/>
   {(cursor||read[1].next)&&<nav aria-label={t('runs.pages')} className="flex flex-wrap gap-3 text-sm">
    {cursor&&<Link href={helperRunsHref(companyId,null)} className="font-medium underline underline-offset-4">{t('runs.newest')}</Link>}
    {read[1].next&&<Link href={helperRunsHref(companyId,read[1].next)} className="font-medium underline underline-offset-4">{t('runs.more')}</Link>}
   </nav>}
  </>}
 </Card>;
}

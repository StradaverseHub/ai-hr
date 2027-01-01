import { ActionButton } from '@/components/ui/action-button';
import {PerformanceGuide} from './performance-guide';
import { settingNumbersComplete } from '@/packs/performance/onehr/setting-default-model';
import { resolveWorkspaceSelection,workspaceModules,workspaceViews,type WorkspaceModule,type WorkspaceView } from '@/packs/performance/onehr/workspace-model';
import { moduleTabs,stageOrder } from '@/packs/performance/onehr/journey-tabs-model';
import { JourneyTabs } from '../journey/journey-tabs';
import { JourneyList } from '../journey/journey-list';
import { JourneyViews } from '../journey/journey-views';
import { listGroups } from '@/packs/performance/onehr/journey-list-model';
import { TODO_SLOT } from './workspace-rail';
import { ItemNavigator } from './item-navigator';
import { PersonalRecord } from './personal-record';
import { RecordDrawer } from './record-drawer';
import { JourneyPanel,JourneyProgressProvider,JourneySteps } from './journey-panel';
import { AssessmentCalibrationView } from '../onehr/calibration-view';
import { ReviewConversation } from './review-conversation';
import { TeamChat } from '../onehr/team-chat';
import { teamChatStart } from '@/packs/performance/onehr/team-chat-service';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import type { scopedSession } from '@/lib/scope';
import { workspaceTabItems, type WorkspaceTabScope } from '@/packs/performance/onehr/tab-route-model';
import { hasDepartmentView, performanceWorkspace, getAssessmentPersonalRecord, getOnehrReview, getOnehrFeedback, getOnehrCalibration, getReviewConversation, getFeedbackConversation, getCalibrationConversation, type ConversationStage, type PerformanceWorkspaceItem } from '@/packs/performance/service';
import { ErrorBanner, inputCls } from '@/components/ui';
import { OnehrReviewView } from '../onehr/review-view';
import { CompetencyJourneyView } from '../onehr/competency-journey';
import { ownCompetencyPart } from './competency-part';
import { ownKpiPart } from './kpi-part';
import { KpiJourneyView } from '../onehr/kpi-journey';
import type { ReviewMessage } from '@/packs/performance/onehr/conversation';
import { FeedbackView } from '../onehr/feedback-view';
import { WorkspaceRail } from './workspace-rail';

import { pageGreeting } from '@/packs/performance/onehr/greeting-world';
import { Greeting } from './greeting';
export type WorkspaceQuery={cycle?:string;view?:string;module?:string;review?:string;feedback?:string;calibration?:string;stage?:string;record?:string;recordTab?:string;planYear?:string;error?:string;intro?:string};
/**
 * The review workspace: worklist rail, module journey and the selected item's widget. /performance/workspace
 * renders it whole. A D-P1-32 tab route (PT-X2) passes `scope`: the worklist is narrowed to that tab's items
 * (tab-route-model.ts), the view and module are fixed, and every link and return path stays on the tab's
 * route. The selection, widgets, actions and authority are the same code either way.
 */
export async function PerformanceWorkspaceScreen({s,query,scope}:{s:Awaited<ReturnType<typeof scopedSession>>['s'];query:WorkspaceQuery;scope?:WorkspaceTabScope}) {
 // WP-C — the department view link shows only to a live head of department in an open or calibrating cycle.
 const [worklist,t,department]=await Promise.all([performanceWorkspace(s),getTranslations('onehr'),hasDepartmentView(s)]);
 const items=scope?workspaceTabItems(worklist,scope):worklist,basePath=scope?.path??'/performance/workspace';
 // One resolver for cycle, view and module: a locked plan or a module the viewer does not hold is never selected.
 const {cycleIds,cycle,availableViews,view,module}=resolveWorkspaceSelection(items,scope?{...query,view:scope.view,module:scope.module}:query);
 const inView=items.filter(i=>i.cycleId===cycle&&i.view===view);
 const order={open:0,waiting:1,later:2,done:3};
 const moduleItems=inView.filter(i=>i.module===module);
 const parts=[...new Set(moduleItems.map(i=>i.stage))].sort(stageOrder);
 const part=module==='tm'||module==='cal'?(parts.find(p=>p===query.stage)??(parts.includes('feedback')?'feedback':parts[0])):undefined;
 const cards=moduleItems.filter(i=>!part||i.stage===part).sort((a,b)=>order[a.state]-order[b.state]||a.title.localeCompare(b.title));
 const requested=query.review??query.feedback??query.calibration;
 const selected=cards.find(i=>i.id===requested&&!i.locked)??cards.find(i=>!i.locked)??cards[0];
 function href(changes:Record<string,string|undefined>={},item?:PerformanceWorkspaceItem){
  // A tab route fixes the view, module and part, so its links carry only the cycle and the item.
  const params=new URLSearchParams({...(cycle?{cycle}:{}),...(scope?{}:{view,module,...(part?{stage:part}:{})})});
  for(const [key,value] of Object.entries(changes)){if(value===undefined)params.delete(key);else params.set(key,value);}
  if(item)params.set(item.kind,item.id);
  return `${basePath}?${params}`;
 }
 const returnTo=href({},selected);
 const review=selected?.kind==='review'?await getOnehrReview(s,selected.id):null;
 const openNote=review?.manager?review.managerOpen[module==='idp'?'idp_review':module==='tm'?'tc_approve':selected?.stage==='setting'?'':'pm_approve']:undefined;
 const openWhen=openNote?new Intl.DateTimeFormat(await getLocale(),{timeZone:'Asia/Kuala_Lumpur',dateStyle:'medium',timeStyle:'short'}):null;
 const calibration=selected?.kind==='calibration'?await getOnehrCalibration(s,selected.id,selected.axis??'both','roster'):null;
 const feedback=selected?.kind==='feedback'?await getOnehrFeedback(s,selected.id):null;
 if(selected?.kind==='review'&&!review)notFound();
 const stage=query.stage==='record'?'record':query.stage==='evidence'&&review?.policy.modules.evidence?'evidence':module;
 const personalRecord=stage==='record'&&review?.self?await getAssessmentPersonalRecord(s,review.reviewId,query.record,query.planYear?Number(query.planYear):undefined):null;
 const conversationStage:ConversationStage|'calibration'=calibration?'calibration':feedback?'feedback':stage==='evidence'?'evidence':module==='tm'?'competency':module==='idp'?'career':selected?.stage==='setting'?'setting':selected?.stage==='moderation'?'moderation':'results';
 const conversation=calibration&&calibration.modules.review!==false?await getCalibrationConversation(s,calibration.session.id,selected?.axis??'both'):review&&review.policy.modules.review!==false&&(review.self||review.manager||review.moderator||review.reviewer&&(conversationStage==='competency'||conversationStage==='career'))&&stage!=='record'&&!selected?.locked?await getReviewConversation(s,review.reviewId,conversationStage as ConversationStage):feedback&&feedback.guidedReview!==false?await getFeedbackConversation(s,feedback.reviewId,feedback.requestId):null;
 const conversationAiEnabled=(review?review.aiFeatures[conversationStage==='competency'?'tc':conversationStage==='career'?'idp':'pm']:undefined)??(!!conversation&&'aiEnabled' in conversation&&conversation.aiEnabled===true);
 const conversationLabels=Object.fromEntries(['title','you','draft','guide','action','message','next','preparing','help','updated','send','starter','starterHelp','saveReflection','reflectionSaved'].map(key=>[key,t(`conversation.${key}`)]));
 if(review&&(review.manager||review.moderator||review.reviewer))conversationLabels.help=t('conversation.managerHelp');
 if(calibration)conversationLabels.help=t('conversation.calibrationHelp');
 conversationLabels.starterQuota=t('conversation.starterQuota',{remaining:'{remaining}',limit:'{limit}'});
 const listTitle=t(module==='cal'&&view==='dept'?'workspace.departmentReview':module==='tm'&&part?`workspace.stages.${part}`:`workspace.modules.${module}`);
 const listRail=<JourneyList title={listTitle} items={cards} current={selected?.key} href={item=>href({},item)} relationships={Object.fromEntries((['line_manager','matrix_manager','peer','direct_report'] as const).map(r=>[r,t(`relationships.${r}`)]))}/>;
 const privateResults=review?.drafts.find(d=>d.kind==='results')?.payload;
 const privateCompetencies=review?.drafts.find(d=>d.kind==='competency_self')?.payload;
 const navigation=review?.self?(module==='pm'?review.kpis.map(k=>({id:`kpi-${k.id}`,title:k.title,meta:`${k.weightBp/100}%`,done:selected?.stage==='setting'?settingNumbersComplete(k.scoring):!!k.hrOwned||review.resultsSubmitted||!!k.checkIn||(privateResults?.kind==='results'&&privateResults.lines.some(l=>l.id===k.id&&l.actual!=null))})):module==='tm'?[...new Set(review.competencies.map(c=>c.principle))].map((p,i)=>({id:`competency-category-${i}`,title:p,meta:'',done:review.competencies.filter(c=>c.principle===p).every(c=>!!c.self||privateCompetencies?.kind==='competency_self'&&!!privateCompetencies.answers[c.id]?.answer)})):[{id:'career-aspiration',title:t('aspiration'),meta:'',done:[review.careerProfile?.career.aspiration,review.careerProfile?.career.aspirationNow,review.careerProfile?.career.aspirationLong].some(s=>!!s?.trim())},{id:'career-mobility',title:t('mobility'),meta:'',done:!!review.careerProfile?.career.mobility},...review.plans.flatMap(p=>(p.goals as {id:string;area:string}[]).map(g=>({id:`goal-${g.id}`,title:g.area,meta:'',done:p.status!=='draft'})))]):[];
 if(calibration)navigation.push(...calibration.rows.map(r=>({id:`assessment-${r.entry.reviewId}`,title:r.name,meta:r.grade,done:!!(selected?.axis==='performance'?r.entry.performanceLockedAt:selected?.axis==='potential'?r.entry.potentialLockedAt:r.entry.lockedAt)})));
 if(review?.self&&module==='pm'&&selected?.stage!=='setting'&&review.policy.kind!=='quarterly')navigation.push({id:'assessment-overall-remark',title:t('overallRemark'),meta:'',done:!!(privateResults?.remark??review.selfRemark)},{id:'assessment-submit-results',title:t('submitResults'),meta:'',done:review.resultsSubmitted});
 const partSwitcher=module==='cal'&&parts.length>1?<nav aria-label={t('workspace.parts')} className="flex gap-1 border-b border-border p-2">{parts.map(p=><Link key={p} href={href({stage:p})} className={`flex min-h-11 flex-1 items-center justify-center rounded-md px-2 text-xs ${part===p?'bg-primary/10 font-semibold text-primary':'hover:bg-muted'}`}>{t(`workspace.stages.${p}`)}</Link>)}</nav>:null;
 const activeDraft=review?.drafts.find(d=>d.kind===(module==='tm'?(review.manager||review.reviewer?'competency_manager':'competency_self'):review.manager||review.moderator?'moderation':'results'))?.payload??feedback?.draft?.payload;
 const activeStatements=feedback?.statements??review?.competencies??[];
 const activeKpis=review?.kpis.filter(k=>!k.hrOwned&&(review.self||review.canModerateIds.includes(k.id)))??[];
 const total=module==='tm'?activeStatements.length:activeKpis.length;
 const answered=module==='tm'?activeStatements.filter(s=>activeDraft&&'answers' in activeDraft?(activeDraft.kind==='feedback'?!!activeDraft.answers[s.id]:!!activeDraft.answers[s.id]?.answer):feedback?!!feedback.answers?.[s.id]:review?.competencyStatus!=='pending').length:activeKpis.filter(k=>activeDraft&&'lines' in activeDraft?activeDraft.lines.some(l=>l.id===k.id&&l.actual!=null):k.actual!=null).length;
 const stepProgress={answered,total,remark:!!(activeDraft?.remark??(feedback?.remark??(module==='tm'?review?.competencySelfRemark:review?.selfRemark))),submitted:feedback?.submitted??(module==='tm'?review?.competencyStatus!=='pending':review?.self?!!review.resultsSubmitted:!!review?.managerPerformance)};
 const widget=selected?.locked?<p className="p-6 text-sm text-muted-foreground">{t('workspace.planLocked')}</p>:review?<OnehrReviewView key={`${review.reviewId}.${module}.${stage}.${review.revision}.${review.drafts.map(d=>`${d.kind}:${d.revision}`).join(".")}`} v={review} section={stage==='cal'?'admin':personalRecord&&module!=='cal'?module:stage} returnTo={returnTo}/>:feedback?<FeedbackView key={feedback.requestId} v={feedback} returnTo={returnTo}/>:calibration?<AssessmentCalibrationView v={calibration} embedded axis={selected?.axis??'both'} returnTo={returnTo}/>:null;
 const team=view==='team'?await teamChatStart(s):null;
 const journeyLabels:[string,string,string]=[t(module==='tm'?'workspace.steps.rate':'workspace.steps.results'),t(module==='tm'?'workspace.steps.remark':'workspace.steps.justification'),t('workspace.steps.confirm')];
 const tabs=moduleTabs(inView);
 const viewNames=Object.fromEntries(workspaceViews.map(v=>[v,t(`workspace.views.${v}`)])) as Record<WorkspaceView,string>;
 const moduleNames=Object.fromEntries(workspaceModules.map(m=>[m,t(m==='cal'&&view==='dept'?'workspace.departmentReview':`workspace.modules.${m}`)])) as Record<WorkspaceModule,string>;
 const journeyWidget=(review?.self||feedback)&&['pm','tm'].includes(stage)&&selected?.stage!=='setting'&&review?.policy.kind!=='quarterly'?<JourneyPanel key={`${selected?.key}.${stage}.${review?.drafts.map(d=>`${d.kind}:${d.revision}`).join(".")}`} initial={stepProgress} labels={journeyLabels}>{widget}</JourneyPanel>:widget;
 const navigatorItems=navigation.map(n=>({...n,setting:selected?.stage==='setting'&&module==='pm'&&n.id.startsWith('kpi-'),fields:module==='pm'?(n.id.startsWith('kpi-')?review?.kpis.find(k=>`kpi-${k.id}`===n.id)?.hrOwned?[]:[`${n.id.slice(4)}.actual`]:n.id==='assessment-overall-remark'?['overallRemark']:[]):module==='tm'&&review?review.competencies.filter(c=>c.principle===n.title).map(c=>`answer.${c.id}`):[]}));
 const rail=<>{partSwitcher}{navigation.length>0?<ItemNavigator key={`${review?.reviewId}.${module}`} title={selected?t(`workspace.stages.${selected.stage}`):''} items={navigatorItems}/>:listRail}</>;

 const recordTools=cycleIds.length>1||review?<div className="flex flex-col gap-2">{cycleIds.length>1&&<form className="flex flex-col gap-2" action={basePath}><label><span className="sr-only">{t('workspace.cycle')}</span><select name="cycle" defaultValue={cycle} className={`${inputCls} w-full`}>{cycleIds.map(id=>{const first=items.find(i=>i.cycleId===id)!;return <option key={id} value={id}>{first.cycle}</option>;})}</select></label><ActionButton type="submit" className="min-h-11 w-full rounded-md border border-border px-3 text-sm hover:bg-muted">{t('workspace.openCycle')}</ActionButton></form>}{review&&<nav aria-label={t('workspace.recordsLabel')} className="flex flex-wrap gap-x-4 gap-y-1 text-sm"><Link href={href({stage:'record'},selected)} className="text-primary hover:underline">{t('workspace.record')}</Link>{review.policy.modules.evidence&&<Link href={href({stage:'evidence'},selected)} className="text-primary hover:underline">{t('evidence')}</Link>}{!review.self&&<Link href={scope?.tabId==='pm.team'?`/performance/team/${review.reviewId}`:`/performance/review/${review.reviewId}`} className="text-muted-foreground hover:underline">{t('workspace.fullView')}</Link>}</nav>}</div>:undefined;
 const own=review?.self&&stage==='tm'&&selected?.stage==='competency'&&!selected.locked?await ownCompetencyPart(s,review.reviewId,inView,item=>href({module:item.module,stage:item.module==='tm'?item.stage:undefined},item),conversation&&'revision' in conversation?conversation as {revision:number|null;messages:ReviewMessage[]}:null,items.filter(i=>i.cycleId===cycle&&i.view!==view),item=>href({view:item.view,module:undefined,stage:undefined}),item=>viewNames[item.view]):null;
const kpi=review?.self&&stage==='pm'&&selected?.stage!=='setting'&&!selected?.locked?await ownKpiPart(s,review.reviewId,conversationStage==='results'&&conversation&&'revision' in conversation?conversation as {revision:number|null;messages:ReviewMessage[]}:null):null;
 const greeting=selected&&stage!=='record'&&stage!=='evidence'?pageGreeting({items,inView,cards,selected,landing:!scope&&!query.module&&!query.stage&&!requested,
  untouched:!conversation?.messages.length&&!review?.drafts.length&&!feedback?.draft,policy:review?.policy??null,now:new Date(),replay:query.intro==='1',
  review:review&&selected.module==='pm'?{buOnly:review.kpis.length>0&&review.kpis.every(k=>!!k.hrOwned),answered:stepProgress.answered,total:stepProgress.total,remark:stepProgress.remark,submitted:review.resultsSubmitted,nextKpi:navigation.find(n=>n.id.startsWith('kpi-')&&!n.done)?.title}:null,
  hrefOf:item=>href({view:item.view,module:item.module,stage:item.module==='tm'?item.stage:undefined},item),composerHref:own||kpi?'':'#review-assistant-message'}):null;
 const greeted=greeting?.lines.length&&!own&&!kpi?<><Greeting lines={greeting.lines} links={greeting.links}/>{journeyWidget}</>:journeyWidget;
 return <JourneyProgressProvider key={own||kpi?`${selected?.key}.own`:`${selected?.key}.${stage}.${review?.revision}.${review?.drafts.map(d=>d.revision).join(".")}`} initial={stepProgress} labels={journeyLabels}><div className="mx-auto max-w-[100rem] space-y-3 max-sm:-mx-2">
  <h1 className="sr-only">{t('workspace.title')}</h1>
  <ErrorBanner message={query.error}/><div className="flex flex-wrap items-center justify-end gap-x-6">{department&&<Link href="/performance/department" className="inline-flex min-h-11 items-center text-sm text-primary underline">{t('department.link')}</Link>}{review?.policy.kind==='year_end'&&<Link lang="en" href={`${basePath}?${new URLSearchParams({...(cycle?{cycle}:{}),intro:'1'})}`} className="inline-flex min-h-11 items-center text-sm text-primary underline">Show the welcome</Link>}<PerformanceGuide key={`${s.tenantId}.${s.userId}`}/></div>
  {!items.length?<section className="rounded-lg border border-border p-8"><h2 className="font-semibold">{t('workspace.empty')}</h2><p className="mt-2 text-sm text-muted-foreground">{t('workspace.emptyHelp')}</p><Link href="/me/performance" className="mt-4 mr-6 inline-flex min-h-11 items-center text-sm text-primary underline">{t('workspace.record')}</Link><Link href="/performance" className="mt-4 inline-flex min-h-11 items-center text-sm text-primary underline">{t('workspace.manageCycles')}</Link></section>:<>
   {team&&<TeamChat opening={team} locked={team.locked} fixed={scope?{path:scope.path,module:scope.module}:null}/>}
   <div className="grid gap-3 lg:grid-cols-[224px_minmax(0,1fr)]">
    <div className="flex items-start gap-2"><div className="min-w-0 flex-1"><JourneyViews views={availableViews} view={view} names={viewNames} href={v=>href({view:v,module:undefined,stage:undefined})}/></div><div id={TODO_SLOT} className="flex-none empty:hidden"/></div>
    <JourneyTabs tabs={tabs} module={module} stage={part} department={view==='dept'} names={moduleNames} href={(m,stage)=>href({module:m,stage:m==='tm'||m==='cal'?stage:undefined})} steps={own||kpi||journeyWidget!==widget?<JourneySteps/>:undefined}/>
   </div>
   {own?<CompetencyJourneyView key={own.reviewId} {...own} welcome={greeting?.welcome?greeting:undefined} switcher={partSwitcher} foot={recordTools}/>:kpi?<KpiJourneyView key={kpi.reviewId} {...kpi} welcome={greeting?.welcome?greeting:undefined} switcher={partSwitcher} foot={recordTools}/>:<div className="grid items-start gap-4 lg:grid-cols-[224px_minmax(0,1fr)]">
    <WorkspaceRail beside foot={recordTools} label={t('workspace.toDo')} count={navigation.length>0?navigatorItems.filter(n=>!n.done&&!['assessment-overall-remark','assessment-submit-results'].includes(n.id)).length:listGroups(cards).turn.length}>{rail}</WorkspaceRail>
    <main className="min-w-0 rounded-lg border border-border bg-card lg:overflow-hidden">
     <h2 className="sr-only">{selected?.title}</h2>
     {openNote&&openWhen&&<p role="status" className="border-b border-border bg-muted px-4 py-2 text-sm">{t('workspace.managerOpen',{until:openWhen.format(new Date(openNote.until)),closed:openWhen.format(new Date(openNote.closedAt))})}</p>}
     {conversation&&(review||feedback||calibration)?<ReviewConversation key={`${s.tenantId}.${s.userId}.${feedback?.requestId??review?.reviewId??calibration?.session.id}.${conversationStage}.${selected?.axis??''}`} reviewId={feedback?.reviewId??review?.reviewId??calibration!.session.id} contextId={feedback?.requestId??calibration?.session.id} axis={selected?.axis} stage={conversationStage} initial={conversation} aiEnabled={conversationAiEnabled} labels={conversationLabels}>{greeted}</ReviewConversation>:greeted}
    </main>
   </div>}
  </>}
  {personalRecord&&<RecordDrawer title={t('workspace.record')} closeLabel={t('personalRecord.close')} returnTo={href({stage:module},selected)}><PersonalRecord v={personalRecord} tab={query.recordTab} baseHref={href({stage:'record'},selected)}/></RecordDrawer>}
  <Link href="/" title={t('workspace.dashboard')} aria-label={t('workspace.dashboard')} className="fixed bottom-2.5 left-2.5 z-20 max-sm:bottom-4 inline-flex size-9 items-center justify-center rounded-full bg-foreground text-background shadow-sm"><span aria-hidden="true">←</span></Link>
 </div></JourneyProgressProvider>;
}

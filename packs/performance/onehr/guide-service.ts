import {withAiCentreFunction} from '../../../core/ai-centre-control';
import en from '../../../i18n/filled/en';import ms from '../../../i18n/filled/ms';import zh from '../../../i18n/filled/zh';import vi from '../../../i18n/filled/vi';import ta from '../../../i18n/filled/ta';import th from '../../../i18n/filled/th';
import {withAiAdmissionCheck,preparePrivateAiTask} from '../../../core/ai-governance';
import type {GenerateArgs} from '../../../lib/ai/types';
import {bindAiSpendTaskTx} from '../../../core/ai-spend-task';
import {draftInputDigest} from '../../../lib/ai/draft-input';
import {assertPerformanceProviderSourceTx} from './provider-source-authority';
import {createHash} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import type {SessionContext,Tx} from '../../../db/client';
import {withPerformanceTenant} from '../../../core/module-gate';
import {searchKnowledgeArticlesTx} from '../../../core/knowledge-base';
import {generateDraft,REQUEST_DRAFT_TIMEOUT_CAP_MS,type ResolvedAiConfig} from '../../../lib/ai';
import { toOpenXmlReport } from '../../../lib/report-xlsx';
import {assessmentAiConfigTx,assessmentAiFeatureEnabledTx} from './ai-settings';
import {performanceWorkspaceTx,type PerformanceWorkspaceItem} from './service';
import {loadAccess} from './access-store';
import {workItemAllowed} from './yearend-ask-context';
import {factsLeak,type AskCard} from './midyear-ask-model';
import {getYearendAskContext} from './yearend-ask-service';
import {yearendAskFacts,yearendAskLeak,yearendAskSuggestions,yearendAskTurn,type YearendAskContext} from './yearend-ask-model';
import {performanceGuideContext,performanceGuideMatches,performanceQuestionRefusal,resolvePerformanceGuideSelection,type PerformanceGuideFact} from './guide-model';
import {ORGANISATION_NAME_DEFAULTS} from '../../../lib/organisation-names';

const stageNames:Record<string,string>={setting:'KPI setting',results:'KPI results',moderation:'KPI moderation',competency:'Technical competency',feedback:'360 feedback',career:'Development plan',plan:'Development plan',department_review:'Department performance review',department_potential_review:'Department potential review',calibration:'Performance calibration',potential_calibration:'Potential calibration',talent_box:'Talent Box',group_calibration:'Group calibration'};
const stateNames={open:'waiting on you',waiting:'waiting on someone else',done:'complete',later:'not open yet'};
function itemLink(item:PerformanceWorkspaceItem){return `/performance/workspace?${new URLSearchParams({cycle:item.cycleId,view:item.view,module:item.module,stage:item.stage,[item.kind]:item.id})}`;}
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function configTx(tx:Tx,ctx:SessionContext){try{return await assessmentAiConfigTx(tx,ctx,'review');}catch{return null;}}
/** Where the person's own work stands, in counts, and the guide articles. No result, band, score, rater or anyone's name:
 * a page that shows those has its own reader. A part switched off for their user role is left out. */
export async function getPerformanceGuideFacts(ctx:SessionContext,question:string):Promise<PerformanceGuideFact[]>{
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(g=>({...g}))};return withPerformanceTenant(ctx,tx=>getPerformanceGuideFactsTx(tx,ctx,question));
}
export async function getPerformanceGuideFactsTx(tx:Tx,ctx:SessionContext,question:string):Promise<PerformanceGuideFact[]>{
 await assertPerformanceProviderSourceTx(tx,ctx);
 const access=await loadAccess(tx,ctx),items=(await performanceWorkspaceTx(tx,ctx)).filter(item=>workItemAllowed(item,key=>access.module(key))),facts:PerformanceGuideFact[]=[];
 const open=items.filter(i=>i.state==='open').length;
 facts.push({id:'dashboard',label:'Your Performance workspace',text:items.length?`You have ${open} current ${open===1?'task':'tasks'} waiting on you. Your remaining Performance tasks and dates are listed in your workspace.`:'You have no current Performance tasks. Your previous reviews remain in your record.',href:'/performance/workspace',source:'Your dashboard'});
 for(const key of [...new Set(items.map(i=>`${i.cycleId}:${i.view}:${i.stage}`))]){const group=items.filter(i=>`${i.cycleId}:${i.view}:${i.stage}`===key),first=group[0];facts.push({id:`summary:${key}`,label:`${first.cycle}: ${stageNames[first.stage]??first.stage} progress`,text:`${first.cycle} · ${stageNames[first.stage]??first.stage}: ${group.filter(i=>i.state==='open').length} waiting on you, ${group.filter(i=>i.state==='waiting').length} waiting on someone else, ${group.filter(i=>i.state==='done').length} complete, ${group.filter(i=>i.state==='later').length} not open yet.`,href:itemLink(first),source:'Your dashboard'});}
 // Only their own review is named one by one. A card about anyone else is titled with that person or unit, so it stays in the counts above.
 for(const item of items.filter(i=>i.view==='mine'&&i.kind==='review'))facts.push({id:`task:${item.key}`,label:`${stageNames[item.stage]??item.stage}: your review`,text:`${item.cycle} · ${stageNames[item.stage]??item.stage}: your review is ${stateNames[item.state]}.`,href:itemLink(item),source:'Your dashboard'});
 const articles=await searchKnowledgeArticlesTx(tx,ctx,question,'performance-faq','dashboard');
 for(const article of articles)facts.push({id:`guide:${article.id}`,label:article.title,text:article.body.slice(0,700),href:`/knowledge-base/${article.id}`,source:'Performance guide'});
 return facts.filter(f=>!factsLeak([f.label,f.text]).length);
}
/** Finite own-task grammar only. Keyword hits do not prove a question's subject, polarity or scope.
 * Source-owned shortcuts remain usable in all six locales; human wording stays local. */
export type PrivatePerformanceGuideIntent='status'|'calendar'|'record'|'guide';
const guideNormalize=(value:string)=>value.normalize('NFC').trim().toLocaleLowerCase('en').replace(/[.!?。！？]+$/u,'').replace(/\s+/g,' ');
const privateGuideAliases:Readonly<Record<PrivatePerformanceGuideIntent,readonly string[]>>={
 status:['my review','my review status','my current tasks','what are my current tasks','what is my review status','what is left for me to do'],
 calendar:['my review dates','when does my part close','when is my review due','what are my review deadlines'],
 record:['my performance record','show my performance record','my current result','what is my current result','my previous review','my past performance result','what was my result last cycle','show my previous review'],
 guide:['how does the review work','what happens after i submit','how do i submit my review','where is my performance workspace'],
};
const guideShortcuts=[['todo','status'],['dates','calendar'],['result','record'],['after','guide']]as const;
const guideShortcut=(text:string)=>{for(const dictionary of [en,ms,zh,vi,ta,th])for(const [key,intent]of guideShortcuts)if(text===guideNormalize(dictionary.onehr.ask[key]))return {key,intent};return null;};
export function resolvePrivatePerformanceGuideIntent(question:string):PrivatePerformanceGuideIntent|null{
 const text=guideNormalize(question),shortcut=guideShortcut(text);if(shortcut)return shortcut.intent;
 for(const [intent,phrases]of Object.entries(privateGuideAliases))if(phrases.some(phrase=>guideNormalize(phrase)===text))return intent as PrivatePerformanceGuideIntent;
 return null;
}
export function privatePerformanceGuideContext(question:string,facts:PerformanceGuideFact[],intent:PrivatePerformanceGuideIntent):PerformanceGuideFact[]{
 const kind=(fact:PerformanceGuideFact)=>fact.id.split(':')[0];
 return performanceGuideContext(question,facts.filter(fact=>intent==='status'?fact.id==='dashboard'||['summary','task'].includes(kind(fact)):kind(fact)===intent));
}
/** Their own dates and the ways into their record, as their dashboard already shows them (`_ask_facts`). */
const homeFacts=(home:YearendAskContext):PerformanceGuideFact[]=>yearendAskFacts(home).flatMap(f=>{
 const kind=f.id==='cycle'||f.id.startsWith('part:')?'calendar':['stand','results','report','record'].includes(f.id)?'record':null;
 return kind?[{id:`${kind}:${f.id}`,label:f.source,text:f.text,href:f.href??'/performance',source:kind==='record'?'Your record' as const:'Your dashboard' as const}]:[];
});
const historySchema=z.array(z.object({role:z.enum(['user','agent']),content:z.string().max(600)})).max(10);
export type PerformanceGuideReply={text:string;facts:PerformanceGuideFact[];mode:'answer'|'search'|'declined'|'slowed';unanswered:boolean;
 /** Ways in to open, and questions to offer next. */
 cards?:AskCard[];quickReplies?:string[]};
const CANNOT_TELL='I can’t tell from your record or the guide. Group People can help with this question.';
/** The cards as links, for a panel that lists facts. */
const cardLinks=(cards:readonly AskCard[]):PerformanceGuideFact[]=>cards.flatMap((c,i)=>c.href?[{id:`card:${i}`,label:c.label,text:c.sub||c.title||c.label,href:c.href,source:'Your dashboard' as const}]:[]);
export async function askPerformanceGuide(...args:Parameters<typeof askPerformanceGuideActivity>):Promise<Awaited<ReturnType<typeof askPerformanceGuideActivity>>>{
 args=structuredClone(args);
 return withAiCentreFunction(args[0],'read:operation_performance_guide',()=>askPerformanceGuideActivity(...args));
}
async function askPerformanceGuideActivity(ctx:SessionContext,rawQuestion:string,rawHistory:unknown=[],scopeIds?:string[]):Promise<PerformanceGuideReply>{
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(g=>({...g}))};
 const question=z.string().trim().min(1).max(600).parse(rawQuestion),home=()=>getYearendAskContext(ctx,scopeIds);historySchema.parse(rawHistory);
 if(!ctx.userId)throw Error('Sign in to ask about your Performance record.');
 const requestId=await withPerformanceTenant(ctx,async tx=>{const [row]=await tx.execute<{id:string|null}>(sql`select app.assessment_guide_reserve() as id`);return row?.id;});
 if(!requestId)return {text:'You have asked six questions in a minute. Give it a moment, then ask again.',facts:[],mode:'slowed',unanswered:false};
 // Outcome counters retain no human question text, including unanswered local requests.
 const finish=(status:'answered'|'unanswered'|'declined'|'search')=>withPerformanceTenant(ctx,tx=>tx.execute(sql`select app.assessment_guide_finish(${requestId}::uuid,${status},${null})`));
 // The fixed answers come first, in OneHR's order: raters, scoring, results, a colleague, the screen, then what has one right answer.
 const asked=guideShortcut(guideNormalize(question)),dashboard=await home(),turn=yearendAskTurn({msg:asked?en.onehr.ask[asked.key]:question,recent:0,context:dashboard});
 if(turn.mode!=='open'){
  const text=yearendAskLeak(turn.say,dashboard)??turn,declined=text.mode==='blocked';await finish(declined?'declined':'answered');
  return {text:text.say,facts:cardLinks(text.cards),mode:declined?'declined':'answer',unanswered:false,cards:text.cards,quickReplies:text.quickReplies};
 }
 const refusal=performanceQuestionRefusal(question);
 if(refusal){await finish('declined');return {text:refusal.text,facts:[],mode:'declined',unanswered:false};}
 const intent=resolvePrivatePerformanceGuideIntent(question),quickReplies=yearendAskSuggestions(dashboard);
 if(intent===null){
  // Preserve the fresh native calling-principal authority before a local non-answer. Unknown wording
  // nominates no record source and cannot silently become an answer about the current employee.
  await withPerformanceTenant(ctx,tx=>assertPerformanceProviderSourceTx(tx,ctx));await finish('unanswered');
  return {text:'I can help with your own tasks, your dates and where things are. Choose a suggested question or ask about your own review.',facts:[],mode:'search',unanswered:true,quickReplies};
 }
 const facts=await getPerformanceGuideFacts(ctx,question),mine=homeFacts(dashboard),context=privatePerformanceGuideContext(question,[...facts,...mine],intent);
 if(!context.length){await finish('unanswered');return {text:CANNOT_TELL,facts:[],mode:'answer',unanswered:true,quickReplies};}
 const cfg=await withPerformanceTenant(ctx,tx=>configTx(tx,ctx));
 const fingerprint=(f:PerformanceGuideFact[],c:ResolvedAiConfig|null)=>digest({facts:f,config:c?{provider:c.provider,model:c.model}:null});
 const before=fingerprint(facts,cfg);let selected:ReturnType<typeof resolvePerformanceGuideSelection>=null;
 if(cfg){try{
  let expected:string|undefined;const bound=withAiAdmissionCheck(cfg,'performance_review',async(tx,request)=>{
   if(request.operation!=='draft'||request.inputDigest!==expected||!await assessmentAiFeatureEnabledTx(tx,ctx,'review')||fingerprint(await getPerformanceGuideFactsTx(tx,ctx,question),cfg)!==before)throw Error('Current Performance guide source could not be confirmed.');
  });
  const rooted=await withPerformanceTenant(ctx,async tx=>{if(digest(await getPerformanceGuideFactsTx(tx,ctx,question))!==digest(facts))throw Error('Current Performance guide source could not be confirmed.');return bindAiSpendTaskTx(tx,ctx,bound,{kind:'performance_guide_request',sourceId:requestId});});
  const task=await preparePrivateAiTask(rooted,'performance_fact_selection_v1',async tx=>{if(fingerprint(await getPerformanceGuideFactsTx(tx,ctx,question),cfg)!==before)throw Error('Current Performance guide source could not be confirmed.');return {intent,facts:context.map((fact,index)=>({index,kind:['task','summary','calendar','record','guide'].includes(fact.id.split(':')[0])?fact.id.split(':')[0]:'other'})),source:before};});
  try{if(task.operation!=='draft')throw Error('Protected Performance guide operation unavailable.');expected=draftInputDigest(task.args as GenerateArgs);const choice:unknown=JSON.parse(await generateDraft(task.configuration,{...(task.args as GenerateArgs),timeoutMs:REQUEST_DRAFT_TIMEOUT_CAP_MS}));
   if(!choice||typeof choice!=='object'||Array.isArray(choice)||Object.keys(choice).sort().join(',')!=='items,unanswered'||!Array.isArray((choice as {items:unknown}).items)||typeof(choice as {unanswered:unknown}).unanswered!=='boolean')throw Error('Protected Performance guide selection unavailable.');
   const indices=(choice as {items:unknown[]}).items;if(indices.length>4||new Set(indices).size!==indices.length||indices.some(i=>typeof i!=='number'||!Number.isSafeInteger(i)||i<0||i>=context.length))throw Error('Protected Performance guide selection unavailable.');
   selected=resolvePerformanceGuideSelection({facts:indices.map(i=>context[i as number].id),unanswered:(choice as {unanswered:boolean}).unanswered},context);
  }finally{task.dispose();}
 }catch{/* Search remains usable when the provider is unavailable or its selection fails adjudication. */}}
 // Re-fetch the actual owners after provider latency. Changed authorization/configuration cannot reuse old facts.
 const fresh=await getPerformanceGuideFacts(ctx,question),freshCfg=await withPerformanceTenant(ctx,tx=>configTx(tx,ctx)),freshHome=await home(),freshMine=homeFacts(freshHome);
 if(fingerprint(fresh,freshCfg)!==before||digest(freshMine)!==digest(mine))selected=null;
 const reply:PerformanceGuideReply=selected?{text:selected.unanswered?CANNOT_TELL:selected.facts.map(f=>f.text).join('\n\n'),facts:selected.facts,mode:'answer',unanswered:selected.unanswered}
  :{text:'Here is what matches in your workspace, record and Performance guide.',facts:privatePerformanceGuideContext(question,[...fresh,...freshMine],intent).slice(0,4),mode:'search',unanswered:false};
 const leak=yearendAskLeak([reply.text,...reply.facts.flatMap(f=>[f.label,f.text])].join('\n'),freshHome);
 if(leak){await finish('declined');return {text:leak.say,facts:cardLinks(leak.cards),mode:'declined',unanswered:false,cards:leak.cards,quickReplies:leak.quickReplies};}
 await finish(reply.mode==='search'?'search':reply.unanswered?'unanswered':'answered');
 return {...reply,quickReplies:reply.unanswered?quickReplies:[]};
}
export const performanceGuideFilters=z.object({companyId:z.uuid().optional(),businessGroup:z.string().trim().max(300).optional(),department:z.string().trim().max(300).optional()});
export type PerformanceGuideReport={rows:{at:string;question:string;company:string;businessGroup:string;department:string}[];week:{answered:number;unanswered:number;declined:number;people:number}};
export async function getPerformanceGuideReport(ctx:SessionContext,raw:unknown={}){
 const f=performanceGuideFilters.parse(raw);
 return withPerformanceTenant(ctx,async tx=>{const [row]=await tx.execute<{value:PerformanceGuideReport}>(sql`select app.assessment_guide_report(${f.companyId??null}::uuid,${f.businessGroup||null},${f.department||null}) as value`);return row.value;});
}
export async function exportPerformanceGuideReport(ctx:SessionContext,raw:unknown={}){
 const report=await getPerformanceGuideReport(ctx,raw);
 return toOpenXmlReport({filename:'performance-unanswered-questions',title:'Unanswered questions',columns:['When (Malaysia time)','Question',ORGANISATION_NAME_DEFAULTS.en['groupRoot.one'],ORGANISATION_NAME_DEFAULTS.en['legalEntity.one'],'Department'],rows:report.rows.map(r=>[new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kuala_Lumpur',dateStyle:'medium',timeStyle:'short'}).format(new Date(r.at)),r.question,r.businessGroup,r.company,r.department])});
}

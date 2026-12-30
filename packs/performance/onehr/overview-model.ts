import {todayInKualaLumpur} from '../../../lib/hr-date';
import {partTimes} from './cycle-window-model';
import type {AdminItem} from './access-admin-items';
import type {Policy,WindowCell} from './model';
import type {ProgressModule} from './progress-model';
export const overviewModules=['pm','f360','competency','calibration','idp'] as const;
export type OverviewModule=typeof overviewModules[number];
export type OverviewCounts={id:string;name:string;businessGroup:string;company:string;people:number;counts:Record<OverviewModule,{total:number;done:number}>};
/** The window that decides each module's open / closed state (also read by the admin area's module Overview). */
export const overviewWindows:Record<OverviewModule,WindowCell>={pm:'pm_results',f360:'f360',competency:'tc_self',calibration:'tb_bgceo',idp:'idp_self'};
/** In an Early Year KPI follows the KPI setting dates, the only step it runs. */
const windowOf=(policy:Pick<Policy,'kind'>,k:OverviewModule):WindowCell=>k==='pm'&&policy.kind==='early_year'?'pm_setting':overviewWindows[k];
/** The Review progress module each overview module opens. */
export const overviewProgressModule={pm:'pm',f360:'feedback',competency:'competency',calibration:'calibration',idp:'career'} as const satisfies Record<OverviewModule,ProgressModule>;
/** Whether the cycle's policy has the module on: 360 Feedback and Competency ride the talent switch. */
export function overviewModuleOn(policy:Pick<Policy,'modules'>,k:OverviewModule):boolean{return k==='pm'?policy.modules.pm:k==='f360'||k==='competency'?policy.modules.tm:k==='calibration'?policy.modules.calibration!==false:policy.modules.idp;}
/**
 * Home's one rule for its cycle trackers: the cycle it looks at is open or in calibration AND today (Kuala Lumpur)
 * is not past its end date. A cycle with no readable end date keeps its trackers.
 */
export function homeCycleRunning(cycle:{status:string;periodEnd:string|null},today:string):boolean{
 return (cycle.status==='open'||cycle.status==='calibration')&&!(cycle.periodEnd&&today>cycle.periodEnd.slice(0,10));
}
/** The role tick that opens each module's own pages. A number stays; without the tick it links nowhere. */
export const overviewItem:Record<OverviewModule,AdminItem>={pm:'pm.read',f360:'f360.read',competency:'competency.read',calibration:'calibration.read',idp:'idp.read'};
/** The same for a set-up step, by the heading the step is listed under. */
const stepItem:Record<string,AdminItem>={Foundation:'cycle.read',Performance:'pm.read','360 feedback':'f360.read','Calibration and talent':'calibration.read'};
/** The set-up steps whose pages this admin's role opens. */
export function tickedSteps<T extends {module:string}>(steps:readonly T[],items:ReadonlySet<string>):T[]{return steps.filter(s=>items.has(stepItem[s.module]??'cycle.read'));}
export type OverviewCell={total:number;done:number;pct:number|null;state:'not_open'|'open'|'closed';opens:string|null;href:string|null};
export function buildAssessmentOverview(policy:Policy,cycleId:string,groups:OverviewCounts[],now=new Date()){
 const modules=overviewModules.filter(k=>overviewModuleOn(policy,k));
 const cell=(k:OverviewModule,total:number,done:number,group?:OverviewCounts):OverviewCell=>{
  const w=partTimes(policy,windowOf(policy,k),now),state=w.state==='before'?'not_open' as const:w.state;
  const query=new URLSearchParams({progressModule:overviewProgressModule[k],progressKind:k==='f360'?'assessors':'assessments'});
  if(group?.businessGroup)query.set('progressGroup',group.businessGroup);else if(group?.company)query.set('progressCompany',group.company);
  return {total,done,pct:state==='not_open'&&!done||!total?null:Math.floor(done*100/total),state,opens:state==='not_open'?w.opensAt:null,href:group&&total&&(state!=='not_open'||done>0)?'/performance/'+cycleId+'?'+query+'#progress':null};
 };
 const rows=[...groups].sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id)).map(g=>({...g,cells:Object.fromEntries(modules.map(k=>[k,cell(k,g.counts[k].total,g.counts[k].done,g)])) as Record<OverviewModule,OverviewCell>}));
 const totals={people:rows.reduce((n,r)=>n+r.people,0),cells:Object.fromEntries(modules.map(k=>[k,cell(k,rows.reduce((n,r)=>n+r.counts[k].total,0),rows.reduce((n,r)=>n+r.counts[k].done,0))])) as Record<OverviewModule,OverviewCell>};
 const scored=rows.map(r=>({row:r,open:modules.filter(k=>r.cells[k].state==='open'&&r.cells[k].pct!==null)})).filter(r=>r.open.length);
 const slow=modules.filter(k=>totals.cells[k].state==='open'&&totals.cells[k].pct!==null).sort((a,b)=>totals.cells[a].pct!-totals.cells[b].pct!)[0];
 const behind=scored.length>1?[...scored].sort((a,b)=>a.open.reduce((n,k)=>n+a.row.cells[k].pct!,0)/a.open.length-b.open.reduce((n,k)=>n+b.row.cells[k].pct!,0)/b.open.length)[0]?.row.name:null;
 return {modules,rows,totals,notes:{slowest:slow&&totals.cells[slow].pct!<100?{module:slow,pct:totals.cells[slow].pct!,daysLeft:policy.windows[windowOf(policy,slow)]?.closesAt?Math.floor((Date.parse(policy.windows[windowOf(policy,slow)]!.closesAt!)-now.getTime())/86400000):null}:null,behind,complete:rows.length>1?scored.filter(r=>r.open.every(k=>r.row.cells[k].pct===100)).map(r=>r.row.name):[]}};
}

export type HomeStageKey='emp'|'lm'|'hod'|'bu'|'bg';
/** The stages of a Year-End or Mid-Year, in order, and the windows each one spans. */
const homeStages:readonly [HomeStageKey,readonly WindowCell[]][]=[['emp',['pm_results','tc_self','idp_self','f360']],['lm',['pm_approve','tc_approve','idp_review']],['hod',['pm_hod','pot_hod']],['bu',['pm_buceo','pot_buceo']],['bg',['tb_bgceo']]];
/** A Mid-Year has no plans written and no calibration. */
const midYearUnused:ReadonlySet<WindowCell>=new Set(['pm_setting','pm_setting_approve','idp_self','idp_review','pm_buceo','pot_buceo','tb_bgceo']);
const moduleOfCell=(c:WindowCell):OverviewModule=>c.startsWith('pm_')?'pm':c.startsWith('tc_')?'competency':c==='f360'?'f360':c.startsWith('idp_')?'idp':'calibration';
export type HomeRow={key:HomeStageKey|OverviewModule;state:'on'|'red'|'done'|'';kind:'open'|'closed'|'opens'|'noDates'|'notOpen';at:string|null};
export type HomeOpenNow={stages:boolean;rows:HomeRow[];next:{key:HomeStageKey;verb:'open'|'close';days:number}|null};
/**
 * Home's Open now card: the cycle's stages where it has two or more, else its modules. A stage runs from the earliest
 * opening to the latest close of its windows, and a gap between its own windows still reads open.
 */
export function homeOpenNow(policy:Policy,modules:readonly OverviewModule[],now=new Date()):HomeOpenNow{
 const staged=policy.kind==='year_end'||policy.kind==='mid_year'?homeStages.flatMap(([key,cells])=>{
  const used=cells.filter(c=>policy.kind==='year_end'||!midYearUnused.has(c));
  // The Employees stage carries no calibration column; the others need a column whose module is on.
  if(!used.length||!(key==='emp'?modules.some(k=>k!=='calibration'):used.some(c=>modules.includes(moduleOfCell(c)))))return [];
  const times=used.map(c=>partTimes(policy,c,now));
  const opens=times.flatMap(w=>w.opensAt?[Date.parse(w.opensAt)]:[]),closes=times.flatMap(w=>w.closesAt?[Date.parse(w.closesAt)]:[]);
  const o=opens.length?Math.min(...opens):null,c=closes.length?Math.max(...closes):null,at=now.getTime();
  const state=times.some(w=>w.state==='open')?'open':o!==null&&at<o?'not_open':c!==null&&at>c?'closed':o!==null&&c!==null?'open':'not_open';
  return [{key,state,o,c}];
 }):[];
 const iso=(n:number|null)=>n===null?null:new Date(n).toISOString();
 if(staged.length<2)return {stages:false,next:null,rows:modules.map(key=>{
  const w=partTimes(policy,windowOf(policy,key),now);
  // Only KPI setting says when it closes on a module row.
  if(w.state==='open')return {key,state:'on' as const,kind:'open' as const,at:policy.kind==='early_year'&&key==='pm'?w.closesAt:null};
  return {key,state:'' as const,kind:w.state==='before'&&w.opensAt?'opens' as const:'notOpen' as const,at:w.state==='before'?w.opensAt:null};
 })};
 const rows=staged.map((s):HomeRow=>s.state==='open'?{key:s.key,state:'on',kind:'open',at:iso(s.c)}:s.state==='closed'?{key:s.key,state:'done',kind:'closed',at:iso(s.c)}:{key:s.key,state:s.o===null?'red':'',kind:s.o===null?'noDates':'opens',at:iso(s.o)});
 const day=(n:number)=>Date.parse(todayInKualaLumpur(new Date(n))),today=day(now.getTime());
 const next=staged.flatMap(s=>{const verb=s.state==='open'?'close' as const:'open' as const,d=s.state==='open'?s.c:s.state==='not_open'?s.o:null;return d!==null&&day(d)>=today?[{key:s.key,verb,days:Math.round((day(d)-today)/86400000)}]:[];}).sort((a,b)=>a.days-b.days)[0]??null;
 return {stages:true,rows,next};
}

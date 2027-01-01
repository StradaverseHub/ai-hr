import { letteredGrade,minimumRaters,type KPI,type Policy } from './model';
export const progressModules=['pm','competency','feedback','calibration','career'] as const;
export type ProgressModule=typeof progressModules[number];
export type ProgressState='pending'|'active'|'done';
export type ProgressCell={state:ProgressState;label:string;count:number;completed:number};
/** Every label assessmentProgress can give a module's cell, in the order the work moves: the stages the admin
 * area's module Overview counts (D-P1-32 PT-X4). A Quarterly cycle's Performance is check-ins only. */
export function progressStages(module:ProgressModule,kind:Policy['kind']):readonly string[]{
 switch(module){
  case 'pm':return kind==='quarterly'?['checkin_pending','checked_in']:['not_set','not_submitted','awaiting_approval','approved'];
  case 'competency':return ['not_assigned','not_submitted','awaiting_review','reviewed'];
  case 'feedback':return ['feedback_pending','feedback_started','feedback_enough','feedback_complete'];
  case 'calibration':return ['not_started','under_review','calibrated'];
  case 'career':return ['not_shared','plan_draft','plan_shared','plan_closed'];
 }
}
/** Of a KPI line, only where its setting stands and whether a check-in is there is read here. */
export function assessmentProgress(input:{kpis:ReadonlyArray<{setting?:KPI['setting'];checkIn?:unknown}>;performanceConfirmed:boolean;resultsSubmitted:boolean;competencyStatus:string;competencyCount:number;panelCount:number;panelSubmitted:number;calibration:'none'|'draft'|'locked';planStatus:string|null;grade?:string|null;policy:Policy}):Partial<Record<ProgressModule,ProgressCell>>{
 const {policy}=input,out:Partial<Record<ProgressModule,ProgressCell>>={};
 const cell=(state:ProgressState,label:string,count:number,completed:number):ProgressCell=>({state,label,count,completed});
 if(policy.modules.pm&&policy.kind==='early_year'){
  // KPI setting only: the cell follows the settings, never a result.
  const n=input.kpis.length,complete=input.kpis.filter(k=>k.setting==='approved').length,all=!!n&&complete===n,waiting=input.kpis.some(k=>k.setting==='proposed');
  out.pm=cell(all?'done':waiting?'active':'pending',all?'approved':waiting?'awaiting_approval':n?'not_submitted':'not_set',n,complete);
 }else if(policy.modules.pm){
  const complete=policy.kind==='quarterly'?input.kpis.filter(k=>!!k.checkIn).length:input.performanceConfirmed?input.kpis.length:0;
  out.pm=policy.kind==='quarterly'?cell(input.kpis.length&&complete===input.kpis.length?'done':complete?'active':'pending',input.kpis.length&&complete===input.kpis.length?'checked_in':'checkin_pending',input.kpis.length,complete):cell(input.performanceConfirmed?'done':input.resultsSubmitted?'active':'pending',input.performanceConfirmed?'approved':input.resultsSubmitted?'awaiting_approval':input.kpis.length?'not_submitted':'not_set',input.kpis.length,complete);
 }
 if(policy.modules.tm){
  out.competency=cell(input.competencyStatus==='reviewed'?'done':input.competencyStatus==='submitted'?'active':'pending',input.competencyStatus==='reviewed'?'reviewed':input.competencyStatus==='submitted'?'awaiting_review':input.competencyCount?'not_submitted':'not_assigned',input.competencyCount,input.competencyStatus==='reviewed'?input.competencyCount:0);
  // People being rated only: with nobody asked there is no 360 to count.
  if(input.panelCount){
   const all=input.panelSubmitted>=input.panelCount,enough=!letteredGrade(input.grade)&&input.panelSubmitted>=minimumRaters(input.grade,policy);
   out.feedback=cell(all?'done':input.panelSubmitted?'active':'pending',all?'feedback_complete':enough?'feedback_enough':input.panelSubmitted?'feedback_started':'feedback_pending',input.panelCount,input.panelSubmitted);
  }
 }
 if(policy.kind==='year_end'&&policy.modules.calibration!==false&&(policy.modules.pm||policy.modules.tm))out.calibration=cell(input.calibration==='locked'?'done':input.calibration==='draft'?'active':'pending',input.calibration==='locked'?'calibrated':input.calibration==='draft'?'under_review':'not_started',1,input.calibration==='locked'?1:0);
 if(policy.modules.idp)out.career=cell(input.planStatus==='closed'?'done':input.planStatus==='shared'?'active':'pending',input.planStatus==='closed'?'plan_closed':input.planStatus==='shared'?'plan_shared':input.planStatus==='draft'?'plan_draft':'not_shared',1,input.planStatus==='closed'?1:0);
 return out;
}

/** The two steps each part is read by: the first step and the last, as the stages each one counts. */
export function progressSteps(module:ProgressModule,kind:Policy['kind']):readonly {key:string;stages:readonly string[]}[]{
 const step=(key:string,...stages:string[])=>({key,stages});
 switch(module){
  case 'pm':return kind==='quarterly'?[step('checked_in','checked_in')]:[step('submitted','awaiting_approval','approved'),step('approved','approved')];
  case 'competency':return [step('submitted','awaiting_review','reviewed'),step('reviewed','reviewed')];
  case 'feedback':return [step('enough','feedback_enough','feedback_complete'),step('every','feedback_complete')];
  case 'calibration':return [step('reviewed','under_review','calibrated'),step('calibrated','calibrated')];
  case 'career':return [step('shared','plan_shared','plan_closed'),step('closed','plan_closed')];
 }
}
export type ProgressPerson={name:string;code:string|null;group:string;company:string;department:string;grade:string;jobTitle:string;manager:string;lastChange:string|null;cells:Partial<Record<ProgressModule,ProgressCell>>};
/** 'all', 'notdone', a state (pending, active, done) or one stage. */
export type ProgressFilter={module:ProgressModule;kind:Policy['kind'];state:string;q?:string;businessGroup?:string;company?:string;department?:string};
/** The one read of the list behind the screen and its Excel file, in stage order then name. */
export function filterProgressRows<R extends ProgressPerson>(rows:readonly R[],f:ProgressFilter):R[]{
 const stages=progressStages(f.module,f.kind),q=f.q?.toLocaleLowerCase();
 const wanted=(c:ProgressCell)=>f.state==='all'||(f.state==='notdone'?c.state!=='done':c.state===f.state||c.label===f.state);
 return rows.filter(r=>{const c=r.cells[f.module];return !!c&&wanted(c)&&(!f.businessGroup||r.group===f.businessGroup)&&(!f.company||r.company===f.company)&&(!f.department||r.department===f.department)&&(!q||[r.name,r.code,r.company,r.department].some(v=>v?.toLocaleLowerCase().includes(q)));})
  .sort((a,b)=>stages.indexOf(a.cells[f.module]!.label)-stages.indexOf(b.cells[f.module]!.label)||a.name.localeCompare(b.name));
}
/** One person's row, cell for cell the same on screen and in the file. */
export function progressPersonRow(r:ProgressPerson,module:ProgressModule,status:(label:string)=>string):string[]{
 const c=r.cells[module]!;
 return [r.code??'',r.name,r.group,r.company,r.department,r.grade,r.jobTitle,r.manager,status(c.label),module==='career'||module==='calibration'?'':`${c.completed} / ${c.count}`,r.lastChange??''];
}
export type ProgressLevel='group'|'company'|'department';
export type ProgressGroup<R>={name:string;people:R[];steps:{key:string;people:R[]}[];notYet:R[]};
/** By group: everyone counted, one level down, with a total; `behind` is the row with the most not at the first step. */
export function groupProgress<R extends ProgressPerson>(rows:readonly R[],module:ProgressModule,kind:Policy['kind'],level:ProgressLevel){
 const counted=rows.filter(r=>r.cells[module]),steps=progressSteps(module,kind);
 const make=(name:string,people:R[]):ProgressGroup<R>=>({name,people,steps:steps.map(s=>({key:s.key,people:people.filter(r=>s.stages.includes(r.cells[module]!.label))})),notYet:people.filter(r=>!steps[0]!.stages.includes(r.cells[module]!.label))});
 const by=new Map<string,R[]>();for(const r of counted){const list=by.get(r[level]);if(list)list.push(r);else by.set(r[level],[r]);}
 const groups=[...by].map(([name,people])=>make(name,people)).sort((a,b)=>Number(!a.name)-Number(!b.name)||b.people.length-a.people.length||a.name.localeCompare(b.name));
 const late=groups.filter(g=>g.notYet.length).sort((a,b)=>b.notYet.length/b.people.length-a.notYet.length/a.people.length||b.people.length-a.people.length);
 return {groups,total:make('',counted),behind:late[0]??null};
}

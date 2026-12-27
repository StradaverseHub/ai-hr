/** AI-native rebuild, phase 1 slice P1-4 — where the Payroll team's stages stand this month.
 *
 * A pure reading of one Payroll cycle overview (core/loops/payroll-cycle-views.ts), which the loops recorded and which is
 * already limited to the viewer's companies. It reads nothing and computes no pay. A stage the loops have not recorded is
 * `not_yet`, never `done`; a count is of open items, so it can be added up over companies. */
import type {PayrollCycleOverview} from '../loops/payroll-cycle-views';
import type {PreSalaryCheckKey} from '../loops/pre-salary-checks';
import type {PayrollLoopKey,PayrollStageKey} from './definitions';

export type StageState='done'|'working'|'needs_person'|'not_yet'|'off';
export type StageView=Readonly<{state:StageState;open:number}>;
export type PayrollStages=Readonly<Record<PayrollStageKey,StageView>>;
const stage=(state:StageState,open=0):StageView=>Object.freeze({state,open});
const OFF=stage('off'),NOT_YET=stage('not_yet');

export function payrollStages(view:PayrollCycleOverview):PayrollStages{
 const companies=view.companies,total=companies.length;
 const preOff=total>0&&companies.every(c=>c.preSalary.state==='off'||c.preSalary.state==='paused');
 const checks=companies.flatMap(c=>c.preSalary.checks),checked=total>0&&companies.every(c=>c.preSalary.checks.length>0);
 const sum=(field:'open'|'waiting'|'warnings',keys?:readonly PreSalaryCheckKey[])=>checks.filter(check=>!keys||keys.includes(check.key)).reduce((n,check)=>n+check[field],0);
 /** A pre-salary stage: nothing recorded yet, finished when nothing is left, otherwise as given with its count. */
 const pre=(left:number,state:StageState)=>preOff?OFF:!checks.length?NOT_YET:left?stage(state,left):checked?stage('done'):stage('working');
 const runs=companies.flatMap(c=>c.salary.runs),salaryOff=total>0&&companies.every(c=>c.salary.state==='off'||c.salary.state==='paused');
 const processed=runs.filter(run=>run.status!=='draft'),drafts=runs.length-processed.length;
 const regular=companies.filter(c=>c.salary.runs.some(run=>run.runType==='regular'&&run.status!=='draft')).length;
 const open=processed.filter(run=>run.status!=='closed').length,unstarted=total-companies.filter(c=>c.salary.runs.some(run=>run.runType==='regular')).length;
 const flagged=processed.reduce((n,run)=>n+run.flagged,0),exceptions=processed.reduce((n,run)=>n+run.exceptions,0);
 const unevaluated=processed.filter(run=>!run.evaluated).length,badFiles=processed.filter(run=>run.bank==='total_mismatch'||run.bank==='count_mismatch'||run.bank==='blocked').length;
 const matched=processed.filter(run=>run.bank==='match').length;
 /** A salary stage that starts once every company's regular run is calculated. */
 const salary=(value:()=>StageView)=>salaryOff?OFF:processed.length?value():NOT_YET;
 const settled=total>0&&regular===total&&!unevaluated;
 const audit=view.audit,audited=audit?.companies??[],closed=runs.length>0&&runs.every(run=>run.status==='closed')&&regular===total;
 const auditStage=(value:()=>StageView)=>!audit||!audited.length?NOT_YET:!audit.loop.on?OFF:!closed?NOT_YET:value();
 const unfinished=audit?audited.length-audit.totals.companiesDone:0;
 return Object.freeze({
  collect:preOff?OFF:checked?stage('done'):checks.length?stage('working'):NOT_YET,
  routine:pre(sum('open',['timesheets']),'needs_person'),
  chase:pre(sum('waiting'),'working'),
  readiness:pre(sum('open')-sum('open',['timesheets']),'needs_person'),
  handOver:preOff?OFF:total>0&&companies.every(c=>c.preSalary.state==='done')?stage('done'):NOT_YET,
  calculate:salaryOff?OFF:total>0&&regular===total&&!drafts?stage('done'):runs.length?stage('needs_person',drafts+unstarted):companies.some(c=>c.salary.state==='ready_to_start')?stage('needs_person',unstarted):NOT_YET,
  explain:salary(()=>flagged?stage('needs_person',flagged):settled?stage('done'):stage('working')),
  hold:salary(()=>exceptions?stage('needs_person',exceptions):settled?stage('done'):stage('working')),
  approval:salary(()=>open?stage('needs_person',open):regular===total?stage('done'):stage('working')),
  files:salary(()=>badFiles?stage('needs_person',badFiles):matched===processed.length&&regular===total?stage('done'):stage('working')),
  close:salary(()=>open?stage('needs_person',open):regular===total&&!drafts?stage('done'):stage('working')),
  compare:auditStage(()=>audit!.totals.captures?stage('done'):stage('working')),
  match:auditStage(()=>badFiles?stage('needs_person',badFiles):matched===processed.length?stage('done'):stage('working')),
  report:auditStage(()=>audit!.totals.openFindings?stage('needs_person',audit!.totals.openFindings):unfinished?stage('working'):stage('done')),
 });
}

/** The stage a loop is at: the first that is not done. Null when the loop is off or every stage is done. */
export function currentStage(stages:PayrollStages,keys:readonly PayrollStageKey[]):PayrollStageKey|null{
 const at=keys.find(key=>stages[key].state!=='done');
 return at&&stages[at].state!=='off'?at:null;
}
/** The loop behind each of the team's loops: its switch, its last run and its own page. */
export const PAYROLL_LOOP_CHECK=Object.freeze({preSalary:'loop_payroll_inputs',salary:'loop_salary_payroll',audit:'loop_payroll_audit'} as const satisfies Record<PayrollLoopKey,string>);
/** Where a person does what a stage waits for: the page that owns it. A pre-salary stage has none here, because the page
 * lists what is missing, each with its own owner's page (core/loops/pre-salary-checks.ts PRE_SALARY_CHECK_HREF). */
export const PAYROLL_STAGE_HREF:Readonly<Partial<Record<PayrollStageKey,string>>>=Object.freeze({calculate:'/payroll',explain:'/control-tower/exceptions#pay-changes',
 hold:'/control-tower/exceptions',approval:'/payroll',files:'/payroll',close:'/payroll',match:'/control-tower/loops/loop_payroll_audit',report:'/control-tower/loops/loop_payroll_audit'});

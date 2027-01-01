/** Board e51a0471 — with the monthly limit off, payslips, payroll entries and the export are what they were before it existed.
 *
 * This file imports nothing the change added, so the same file runs on the code before it. It pays one closed run for four
 * employees whose Schedule Group has no limit: a pay item by the hour with a rest day and a public holiday, a pattern that
 * works out the money itself, a Formula ID, and a Payroll Policy that caps paid overtime hours. It then
 *  - compares the overtime of every payslip, its stored lines field by field, and the overtime columns of the export with
 *    literals; and
 *  - prints one digest over the draft view, every column of every payslip, every payroll entry, history row, overtime
 *    settlement and payroll event, and the whole export, with ids, hashes and dates replaced by names and distances
 *    (`E51_LIMIT_OFF {json}`). On one calendar day the digest is the same before and after the change.
 * All names are invented. */
import {createHash} from 'node:crypto';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import * as s from '../db/schema';
import {buildHistoryExport} from '../app/payroll/transaction-view/history-export';
import {savePayFormula} from '../core/pay-formula';
import {pendingBatchMoney,readProcessedPayslipsForExport} from '../core/payroll-view';
import {assignPolicy,closeBatch,createPolicy,generatePayslips} from '../packs/payroll/service';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {PLAIN_RULES,overtimeEarning,pricedEarning,rulesPattern,type FixtureScope} from './helpers/overtime-rules-fixture';
import {hourPattern,limitGroup,limitWorker,openCutOffPeriod,openRun,overtimeDay,overtimeItems,ownRestDay,payslipOf,sendDays,workAndSend,type LimitWindow} from './helpers/overtime-limit-fixture';

let b:Base,ctx:SessionContext,f:FixtureScope,period:LimitWindow;
const hrDay=createPinnedHrDay(),day=hrDay.day;
beforeAll(migrateTestDb);afterAll(closeAll);afterEach(()=>hrDay.release());
beforeEach(async()=>{
 hrDay.pin();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'payroll','active');await setModule(b.tenantId,'typed_pay_components','active');
 await setSetting(b.tenantId,'payroll.individual_txn_pay_enabled',false);
 ctx=await entitledCtx(b);f={b,ctx,day};period=await openCutOffPeriod(f);
 // A Formula ID is worked out in the company's one regular payroll cycle.
 await owner.db.insert(s.payrollCycle).values({tenantId:b.tenantId,companyId:b.companyId,name:'Fictional monthly',code:'MONTHLY',runType:'regular'});
},120_000);

const UUID=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/** Text without the ids, hashes, moments and dates of this one run. */
function plain(value:unknown,names:ReadonlyMap<string,string>):string{
 const days=(iso:string)=>Math.round((Date.parse(iso+'T00:00:00Z')-Date.parse(period.from+'T00:00:00Z'))/86_400_000);
 const months=(ym:string)=>{const [y,m]=ym.split('-').map(Number),[py,pm]=period.period.split('-').map(Number);return (y-py)*12+m-pm;};
 return JSON.stringify(value).replace(UUID,id=>names.get(id.toLowerCase())??'id').replace(/\b[0-9a-f]{64}\b/g,'hash').replace(/RULES_[0-9a-f]{8}/gi,'pattern')
  .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?/g,'moment')
  .replace(/\b\d{4}-\d{2}-\d{2}\b/g,date=>`day${days(date)}`).replace(/\b20\d{2}-(?:0[1-9]|1[0-2])\b(?!-)/g,month=>`month${months(month)}`);
}
async function rowsOf(table:string,names:ReadonlyMap<string,string>,where=''){
 const rows=await owner.client.unsafe<{row:unknown}[]>(`select to_jsonb(t) as row from ${table} t ${where}`);
 return rows.map(row=>plain(row.row,names)).sort();
}

/** What the code before the change paid and stored: its own output for this file, not worked out from the new code. Since 80728604
 * an item on Exact is cut after two decimals, so the 1 h 40 m at 40.00 is 66.66 (66.666…, 66.67 before): 490.00 + 66.66 + 760.00. */
const CASH=["allocation","allocations","hourBasis","order","sourceLines"];
const LINE=["amountMinorUnits","calculationId","date","dayType","earningItemCode","earningItemId","earningItemName","employmentId","evidence","floorEvidence","lineId","payableMinutes","settlementId","sourceId","sourceRevision","treatment"];
const FIRST={"date":"day1","lineId":"id:id:id:0:policy:0:1080:1180/ot_ranges/ot_ranges_0/0/0","dayType":"workday","evidence":{"id":"id:id:id:0:policy:0:1080:1180/ot_ranges/ot_ranges_0/0/0","gross":{"unit":"money","numerator":"0","denominator":"1"},"rateId":"ot_ranges","source":{"date":"day1","tenantId":"tenant","inputDigest":"hash","attendanceId":"id","employmentId":"hourly","approvalDigest":"hash"},"tierId":"ot_ranges_0","mapping":{"currency":"MYR","earningItemId":"item hourly"},"adjusted":{"unit":"money","numerator":"0","denominator":"1"},"quantity":{"unit":"hours","numerator":"5","denominator":"3"},"segmentId":"id:id:id:0:policy:0:1080:1180","sessionId":"id:id","rawMinutes":{"state":"known","value":{"unit":"minutes","numerator":"100","denominator":"1"}},"payableMinutes":{"unit":"minutes","numerator":"100","denominator":"1"},"approvedMinutes":{"state":"known","value":{"unit":"minutes","numerator":"100","denominator":"1"}},"eligibleMinutes":{"state":"known","value":{"unit":"minutes","numerator":"100","denominator":"1"}},"amountMinorUnits":"0"},"sourceId":"id","treatment":{"epf":false,"pcb":true,"hrdf":false,"socso":true},"employmentId":"hourly","settlementId":"id","calculationId":"id","earningItemId":"item hourly","floorEvidence":{"minimumMinorUnits":"0","countryMinimumApplicable":false},"payableMinutes":{"unit":"minutes","numerator":"100","denominator":"1"},"sourceRevision":2,"earningItemCode":"OTN","earningItemName":"Fictional Normal Overtime","amountMinorUnits":"6666"};
const BEFORE={
 pay:{
  A:["1316.66",{"OTN":{"qty":null,"unit":null,"amount":"1316.66","lines":5}}],
  B:["109.50",{"RULES_OT":{"qty":null,"unit":null,"amount":"109.50","lines":2}}],
  C:["182.50",{"OTF":{"qty":6.08,"unit":"hours","amount":"182.50","lines":2}}],
  D:["120.00",{"OTN":{"qty":null,"unit":null,"amount":"120.00","lines":2}}],
 },
 cash:{A:CASH,B:CASH,C:CASH,D:CASH},
 line:{A:[LINE],B:[LINE],C:[[...LINE,'posted'].sort()],D:[LINE]},
 first:FIRST,
 file:{columns:["Fictional Formula Overtime","Fictional Normal Overtime","Fictional rules overtime"],rows:{"Fictional capped worker":["","120.00",""],"Fictional formula worker":["182.50","",""],"Fictional hourly worker":["","1316.66",""],"Fictional money worker":["","","109.50"]}},
};

describe('e51a0471 · without a monthly limit nothing changes',()=>{
 it('payslips, payroll entries, history and the export are those of the code before it',async()=>{
  const names=new Map<string,string>(),named=(id:string,name:string)=>{names.set(id.toLowerCase(),name);return id;};
  named(b.companyId,'company');named(b.tenantId,'tenant');
  const hourly=named(await pricedEarning(f,{code:'OTN',name:'Fictional Normal Overtime',rule:{kind:'per_hour',rate:40}}),'item hourly'),money=named(await overtimeEarning(f),'item money');
  await savePayFormula(ctx,{formulaId:'FICTIONAL_OFF',description:'Fictional formula',method:'write',source:'Return {#Input} * 30'});
  const formula=named(await pricedEarning(f,{code:'OTF',name:'Fictional Formula Overtime',rule:{kind:'formula_builder',formulaId:'FICTIONAL_OFF',dependencies:[]}}),'item formula');
  const byHour=await hourPattern(f,{name:'Fictional by the hour',itemId:hourly}),byFormula=await hourPattern(f,{name:'Fictional by formula',itemId:formula}),
   byMoney=await rulesPattern(f,{earningId:money,name:'Fictional by money',rules:{...PLAIN_RULES,beforeShift:true}});
  const ruleId=named(await limitGroup(f,{name:'Fictional group'}),'group');
  const worker=async(name:string,versionId:string)=>named(await limitWorker(f,{ruleId,versionId,name:'Fictional '+name+' worker'}),name);
  const A=await worker('hourly',byHour),B=await worker('money',byMoney),C=await worker('formula',byFormula),D=await worker('capped',byHour);
  const cap=await createPolicy(ctx,{companyId:b.companyId,name:'Fictional hour cap',policyType:'monthly',config:{overtime:{maxHoursPerMonth:3}}});await assignPolicy(ctx,{employmentId:D,policyId:cap.id});
  await ownRestDay(f,ruleId,A,period.on(3));
  await owner.db.insert(s.holiday).values({tenantId:b.tenantId,country:'MY',companyId:b.companyId,holidayDate:period.on(5),name:'Fictional public holiday'});
  const run=named(await openRun(ctx,b.companyId,period.period),'run');
  await workAndSend(f,run,A,[[period.on(0),735],[period.on(1),100]]);await overtimeDay(f,A,period.on(3),0);await overtimeDay(f,A,period.on(5),60);await sendDays(ctx,run,A,[period.on(3),period.on(5)]);
  for(const id of [B,C,D])await workAndSend(f,run,id,[[period.on(0),240],[period.on(1),125]]);

  const draft=await pendingBatchMoney(ctx,{batchId:run});
  await generatePayslips(ctx,{batchId:run});await closeBatch(ctx,{batchId:run});
  const [year,month]=period.period.split('-').map(Number),paid=await readProcessedPayslipsForExport(ctx,{companyIds:[b.companyId],year,month});
  const file=buildHistoryExport({rows:paid,hrdfRegisteredCompanyIds:[],title:'Payroll Transaction History',filename:'history'});

  // Worked by hand. Hourly: 12.25 h + 1 h 40 m on working days = 13.9167 h, 9 h on the rest day and 10 h on the holiday.
  // Money: 6 h 5 m at 12.00 x 1.5. Formula: 6.0833 h x 30. Capped: 243.33 for 6.0833 h, cut to 3 of them.
  const slips=Object.fromEntries(await Promise.all(Object.entries({A,B,C,D}).map(async([key,id])=>[key,await payslipOf(run,id)] as const)));
  const shape=(value:unknown):unknown=>Array.isArray(value)?value.map(shape):value&&typeof value==='object'?Object.keys(value).sort():typeof value;
  const cashOf=(key:string)=>(slips[key].statutory as {overtimePatternCash:{sourceLines:Record<string,unknown>[]}&Record<string,unknown>}).overtimePatternCash;
  const overtime=file.columns.map((column,index)=>({column,index})).filter(({column})=>/overtime|\bOT\b/i.test(column));
  // How long the pay month still runs depends on the day the test runs, so it is checked apart from the literal.
  const {floorEvidence:{periodEnd,...floorEvidence},...recorded}=JSON.parse(plain(cashOf('A').sourceLines.find(line=>line.date===period.on(1)),names)) as {floorEvidence:{periodEnd:string}&Record<string,unknown>}&Record<string,unknown>;
  expect(periodEnd).toMatch(/^day\d+$/);
  const summary={pay:Object.fromEntries(Object.entries(slips).map(([key,slip])=>[key,[slip.overtimePay,overtimeItems(slip.statutory)]])),
   cash:Object.fromEntries(Object.keys(slips).map(key=>[key,Object.keys(cashOf(key)).sort()])),line:Object.fromEntries(Object.keys(slips).map(key=>[key,[...new Set(cashOf(key).sourceLines.map(line=>JSON.stringify(shape(line))))].map(text=>JSON.parse(text) as unknown)])),
   first:{...recorded,floorEvidence},
   file:{columns:overtime.map(({column})=>column),rows:Object.fromEntries(file.rows.map((row,index)=>[paid[index].employeeName,overtime.map(({index:at})=>row[at])]))}};
  const tables=['payslip','payroll_batch','payroll_batch_component','payroll_status_history','payroll_employee_result_history','payroll_input','payroll_individual_txn','overtime_source_settlement','pay_formula_evaluation','payroll_run_outstanding','payroll_recalc_pending'];
  const everything:{draft:string;file:string}&Record<string,string|string[]>={draft:plain(draft,names),file:plain([file.columns,file.rows],names),events:await rowsOf('domain_event',names,`where t.aggregate_type like 'payroll%' or t.aggregate_type like 'payslip%' or t.aggregate_type like 'overtime%'`),
   ...Object.fromEntries(await Promise.all(tables.map(async table=>[table,await rowsOf(table,names)] as const)))};
  const digests=Object.fromEntries(Object.entries(everything).map(([key,value])=>[key,`${Array.isArray(value)?value.length:1}:${createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,16)}`]));
  console.log('E51_LIMIT_OFF '+JSON.stringify({day:day(0),digest:createHash('sha256').update(JSON.stringify(everything)).digest('hex'),digests}));
  console.log('E51_LIMIT_OFF_SUMMARY '+JSON.stringify(summary));
  expect(everything.payslip).toHaveLength(4);expect(everything.overtime_source_settlement).toHaveLength(10);expect(everything.events.length).toBeGreaterThan(0);
  expect(summary).toEqual(BEFORE);
 },300_000);
});

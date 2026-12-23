import {withoutVerifiedTaxOpeningProvenance,type OpeningPrefix} from './helpers/payroll-opening-provenance';
import {readFileSync,writeFileSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {requirePackFor} from '../localization/registry';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {createBatch,createAdditionalRun,generatePayslips,upsertPayComponent,setEmploymentPayComponent,setPayrollBatchComponent} from '../packs/payroll/service';
import {saveTp3} from '../core/tp3';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import * as schema from '../db/schema';
import {withoutVerifiedStatutoryTrace} from './helpers/statutory-trace-evidence';
// Frozen historical money oracle generated with the original 2026 calculator.
// Keep its already-past periods stable; the current-year capture test is separate.
// 2026-11-13 (owner decision A) — the ONE sanctioned change to this oracle: a PCB exemption is income-tax
// only, so the exempt travel/unlimited slices (ticked EPF + SOCSO) are now EPF and SOCSO/EIS wages. Moved:
// bases.epf/socsoEis (+80 Jan, +30 Feb and bonus run), Jan EPF 1111/1212 -> 1122/1224 (net, totals,
// employer cost), and the EPF relief that follows it (K1/K2/K2t, epfClaimed, ytdNet); the lines that carry
// the slice gain `exemptStatutory: true`. PCB, gross, cash buckets and exemptionUsed are unchanged.
const year=2026;
const pack=requirePackFor('MY');
const flags={kind:'allowance' as const,isNonPayable:false,prorates:false,includedInPcb:true,includedInEpf:true,includedInSocsoEis:true,includedInHrdfBase:false,pcbRemunerationType:'normal' as const,epfBonus2012:false};
// The historical oracle stored insertion order. The shared source reader now has explicit code
// ordering; compare line multisets without discarding any field, bucket or duplicate instance.
type JsonValue=null|string|number|boolean|JsonValue[]|JsonRecord;
type JsonRecord={ [key:string]:JsonValue };
type MoneyBucket=JsonRecord&{bucket:string;amount:number};
type MoneyLine=JsonRecord&{code:string;amount:number;buckets:MoneyBucket[]};
type MoneySnapshot=JsonRecord&{statutory:JsonRecord&{componentLines:MoneyLine[]}};
function isRecord(value:unknown):value is Record<string,unknown>{
 return value!==null&&typeof value==='object'&&!Array.isArray(value);
}
function jsonValue(value:unknown,ids?:ReadonlyMap<string,string>,location='slip'):JsonValue {
 if(typeof value==='string'){
  if(ids&&/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(value)){
   const label=ids.get(value);if(label===undefined)throw new Error(`saved owner ${value} at ${location} is not independently identified`);
   return label;
  }
  return ids&&value.startsWith(`${year}-`)?value.replace(`${year}-`,'YEAR-'):value;
 }
 if(value===null||typeof value==='boolean')return value;
 if(typeof value==='number'&&Number.isFinite(value))return value;
 if(Array.isArray(value))return value.map((entry:unknown,index:number)=>jsonValue(entry,ids,`${location}[${index}]`));
 if(isRecord(value))return Object.fromEntries(Object.entries(value).map(([key,entry])=>[key,jsonValue(entry,ids,`${location}.${key}`)]));
 throw new Error(`Non-JSON native snapshot value at ${location}`);
}
function record(value:JsonValue|undefined,location:string):JsonRecord {
 if(value===null||value===undefined||typeof value!=='object'||Array.isArray(value))throw new Error(`Expected object at ${location}`);
 return value;
}
function array(value:JsonValue|undefined,location:string):JsonValue[]{
 if(!Array.isArray(value))throw new Error(`Expected array at ${location}`);return value;
}
function finite(value:JsonValue|undefined,location:string):number {
 if(typeof value!=='number'||!Number.isFinite(value))throw new Error(`Expected finite money at ${location}`);return value;
}
function moneyLine(value:JsonValue):MoneyLine {
 const line=record(value,'component line'),code=line.code;
 if(typeof code!=='string'||!code.trim())throw new Error('Expected component code');
 return {...line,code,amount:finite(line.amount,code),buckets:array(line.buckets,code+'.buckets').map(entry=>{
  const bucket=record(entry,code+'.bucket'),name=bucket.bucket;
  if(typeof name!=='string'||!name.trim())throw new Error('Expected bucket name');
  return {...bucket,bucket:name,amount:finite(bucket.amount,code+'.'+name)};
 })};
}
function moneySnapshot(value:JsonValue):MoneySnapshot {
 const snapshot=record(value,'snapshot'),statutory=record(snapshot.statutory,'statutory');
 return {...snapshot,statutory:{...statutory,componentLines:array(statutory.componentLines,'componentLines').map(moneyLine)}};
}
// Input is the real database owner's selected row type. Only the original oracle's identity fields
// and pcbExemptions are omitted; every remaining native/JSON field survives recursive normalization.
function nativeMoneySnapshot(row:typeof schema.payslip.$inferSelect,ids:ReadonlyMap<string,string>):MoneySnapshot {
 const {id,batchId,tenantId,employmentId,createdAt,...saved}=row;
 if(!isRecord(saved.statutory))throw new Error('Expected native statutory JSON object');
 const {pcbExemptions,...statutory}=saved.statutory;
 return moneySnapshot(jsonValue({...saved,statutory},ids));
}
function sortedJson(value:JsonValue):JsonValue {
 if(Array.isArray(value))return value.map(sortedJson);
 if(value!==null&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,sortedJson(value[key])]));
 return value;
}
const stableValue=(value:JsonValue):string=>JSON.stringify(sortedJson(value));
function canonicalMoneySnapshot(value:unknown):MoneySnapshot {
 const snapshot=moneySnapshot(jsonValue(value)),lines=snapshot.statutory.componentLines;
 return {...snapshot,statutory:{...snapshot.statutory,componentLines:[...lines].sort((a,b)=>
   a.code.localeCompare(b.code)||stableValue(a).localeCompare(stableValue(b)))}};
}
function exemptionUsed(snapshot:MoneySnapshot,code:string):number {
 const used=record(snapshot.statutory.exemptionUsed,'exemptionUsed'),value=used[code];
 return value===undefined?0:finite(value,'exemptionUsed.'+code);
}
it('canonical money comparison retains duplicate instances and every financial/identity field',()=>{
 const a={code:'DUPLICATE',sourceId:'first',amount:10,buckets:[{bucket:'wage',amount:10}]};
 const b={code:'DUPLICATE',sourceId:'second',amount:20,buckets:[{bucket:'reimburse',amount:20}]};
 const snapshot=(lines:unknown[])=>({netPay:'30.00',statutory:{componentLines:lines,exemptionUsed:{PCB_TRA_BUSINESS:20}}});
 expect(canonicalMoneySnapshot(snapshot([b,a]))).toEqual(canonicalMoneySnapshot(snapshot([a,b])));
 expect(canonicalMoneySnapshot(snapshot([a,a]))).not.toEqual(canonicalMoneySnapshot(snapshot([a,b])));
 expect(canonicalMoneySnapshot(snapshot([a,{...b,sourceId:'first'}]))).not.toEqual(canonicalMoneySnapshot(snapshot([a,b])));
 expect(canonicalMoneySnapshot(snapshot([a,{...b,amount:21}]))).not.toEqual(canonicalMoneySnapshot(snapshot([a,b])));
 expect(canonicalMoneySnapshot(snapshot([a,{...b,buckets:[{bucket:'wage',amount:20}]}]))).not.toEqual(canonicalMoneySnapshot(snapshot([a,b])));
 expect(canonicalMoneySnapshot({...snapshot([a,b]),netPay:'31.00'})).not.toEqual(canonicalMoneySnapshot(snapshot([a,b])));
});

it('rejects malformed money records instead of casting or dropping fields',()=>{
 const valid={code:'FIXTURE',amount:10,buckets:[{bucket:'wage',amount:10}]};
 const snapshot=(line:unknown)=>({statutory:{componentLines:[line]}});
 for(const malformed of [{...valid,code:null},{...valid,amount:'10'},{...valid,buckets:null},{...valid,buckets:[{bucket:'wage',amount:'10'}]}]){
  expect(()=>canonicalMoneySnapshot(snapshot(malformed))).toThrow();
 }
 expect(()=>canonicalMoneySnapshot({statutory:{}})).toThrow();
 expect(()=>canonicalMoneySnapshot({statutory:{componentLines:[]},unknown:undefined})).toThrow();
});

describe('r387 complete monetary parity against original calculation',()=>{
 let base:Base;
 beforeAll(migrateTestDb);beforeEach(async()=>{await resetDb();base=await seedBase();await setModule(base.tenantId,'typed_pay_components','active');await setModule(base.tenantId,'multi_cycle_payroll','active');});afterAll(closeAll);
 it('preserves every stored money and statutory figure across regular, additional and replay with TP3 headroom',async()=>{
  const ctx=await entitledCtx(base);
  const e=await hireEmployee(ctx,{person:{fullName:'Synthetic Exemption Evidence',primaryEmail:`${randomUUID()}@test.local`},companyId:base.companyId,departmentId:base.deptA,employmentType:'full_time',hiredOn:`${year-1}-01-01`});
  await pack.statutory.set(ctx,{personId:e.personId,icNumber:'900101145678',taxCategory:1});
  await setCompensation(ctx,{employmentId:e.employmentId,basicSalary:10000,effectiveFrom:`${year-1}-01-01`});
  const specs=[
   {code:'SYNTH_TRAVEL_A',name:'Travel A',pcbExemptionCode:'PCB_TRA_BUSINESS',amount:100},
   {code:'SYNTH_TRAVEL_B',name:'Travel B',pcbExemptionCode:'PCB_TRA_BUSINESS',amount:50},
   {code:'SYNTH_CHILD_ZERO',name:'Child Care Zero',pcbExemptionCode:'PCB_CHILD_CARE',amount:0},
   {code:'SYNTH_FULL_EXEMPT',name:'Unlimited',pcbExemptionCode:'PCB_NON-TAXABLE',amount:30},
   {code:'SYNTH_DENTAL',name:'Dental',pcbExemptionCode:'LP_DENTAL',amount:20,pcbRemunerationType:'optional_deduction' as const},
   {code:'SYNTH_NONCASH',name:'Recurring Car',pcbExemptionCode:'PCB_PERQUISITE',amount:40,kind:'non_payable' as const,isNonPayable:true,includedInEpf:false,includedInSocsoEis:false,displayCategory:'bik' as const,eaFormLine:'EA_B3'},
  ];
  for(const spec of specs){const {amount,...input}=spec;const c=await upsertPayComponent(ctx,{...flags,...input,label:input.name});await setEmploymentPayComponent(ctx,{employmentId:e.employmentId,componentId:c.id,amount,allowZeroAmount:amount===0,effectiveFrom:`${year}-01-01`});}
  await saveTp3(ctx,{personId:e.personId,assessmentYear:year,sectionC:{c1:{amount:30000},c2:{subItems:{i:pack.payroll.taxYearFigures(String(year)).pcbExemptionTables.pcb.PCB_TRA_BUSINESS-50}}}});
  // Capture the exact prior native owners BEFORE processing consumes their opening. The fixture,
  // not the resulting stamp, chooses the complete source population: Jan has none, Feb has Jan,
  // and the Feb bonus has Jan plus its earlier regular run. No imported history is present.
  const openingPrefixes=new Map<string,OpeningPrefix>();
  const capturePrefix=async(priorBatchIds:string[]):Promise<OpeningPrefix>=>{
    if(!priorBatchIds.length)return [];
    const sources=await owner.client<{id:string;employment_id:string;company_id:string;source:Record<string,unknown>;batch:Record<string,unknown>}[]>`
      select p.id,p.employment_id,b.company_id,to_jsonb(p) as source,
        jsonb_build_object('id',b.id,'company_id',b.company_id,'pay_period',b.pay_period,'run_seq',b.run_seq,
          'run_type',b.run_type,'cycle_id',b.payroll_cycle_id,'batch_date',b.batch_date) as batch
      from public.payslip p join public.payroll_batch b on b.id=p.batch_id
      where p.tenant_id=${base.tenantId}::uuid and p.employment_id=${e.employmentId}::uuid
        and b.company_id=${base.companyId}::uuid and b.id=any(${priorBatchIds}::uuid[])
      order by b.pay_period,b.batch_date,b.payroll_cycle_id,b.run_seq,b.id,p.id`;
    expect(sources).toHaveLength(priorBatchIds.length);
    expect(sources.map(row=>String(row.batch.id)).sort()).toEqual([...priorBatchIds].sort());
    const canonical=(value:unknown):string=>JSON.stringify(value,(_key,item)=>isRecord(item)
      ?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b))):item);
    return sources.map(row=>{
      expect(row).toMatchObject({employment_id:e.employmentId,company_id:base.companyId});
      expect(row.source).toMatchObject({id:row.id,tenant_id:base.tenantId,employment_id:e.employmentId,batch_id:row.batch.id});
      return {payslipId:row.id,sourceHash:createHash('sha256').update(canonical({source:row.source,batch:row.batch,importRevision:null})).digest('hex')};
    });
  };
  const first=await createBatch(ctx,{companyId:base.companyId,payPeriod:`${year}-01`});
  openingPrefixes.set(first.batchId,await capturePrefix([]));
  await generatePayslips(ctx,{batchId:first.batchId});
  const second=await createBatch(ctx,{companyId:base.companyId,payPeriod:`${year}-02`});
  openingPrefixes.set(second.batchId,await capturePrefix([first.batchId]));
  await generatePayslips(ctx,{batchId:second.batchId});
  const extra=await createAdditionalRun(ctx,{companyId:base.companyId,payPeriod:`${year}-02`,runType:'bonus'});
  const bonus=await upsertPayComponent(ctx,{...flags,code:'SYNTH_TAXABLE_BONUS',label:'Cash Bonus',name:'Cash Bonus',includedInSocsoEis:false,pcbRemunerationType:'additional',pcbExemptionCode:'PCB_TAXABLE',epfBonus2012:true});
  await setPayrollBatchComponent(ctx,{batchId:extra.batchId,employmentId:e.employmentId,componentId:bonus.id,amount:1000});
  openingPrefixes.set(extra.batchId,await capturePrefix([first.batchId,second.batchId]));
  await generatePayslips(ctx,{batchId:extra.batchId});
  const snapshots:ReturnType<typeof nativeMoneySnapshot>[]=[];
  const comp=await owner.db.select().from(schema.compensation).where(eq(schema.compensation.employmentId,e.employmentId));
  expect(comp).toHaveLength(1);expect(Number(comp[0].basicSalary)).toBe(10000);
  const [payingCompany]=await owner.db.select().from(schema.company).where(eq(schema.company.id,base.companyId));
  expect(payingCompany).toMatchObject({tenantId:base.tenantId,currency:'MYR'});
  const ids=new Map([[payingCompany.id,'paying-company-owner'],[comp[0].id,'selected-salary-owner'],[bonus.id,'item:SYNTH_TAXABLE_BONUS']]);
  const bonusSources=await owner.db.select().from(schema.payrollBatchComponent).where(eq(schema.payrollBatchComponent.batchId,extra.batchId));
  const ownedBonus=bonusSources.filter(x=>x.employmentId===e.employmentId&&x.componentId===bonus.id);expect(ownedBonus).toHaveLength(1);ids.set(ownedBonus[0].id,'batch-item:SYNTH_TAXABLE_BONUS');
  const taxSelections=await owner.db.select().from(schema.employmentTaxSelectionMy).where(eq(schema.employmentTaxSelectionMy.employmentId,e.employmentId));
  expect(taxSelections).toHaveLength(1);expect(taxSelections[0]).toMatchObject({tenantId:base.tenantId,companyId:base.companyId,scheme:'resident',transitionState:'resolved'});ids.set(taxSelections[0].id,'selected-employer-tax-owner');
  const assigned=await owner.db.select().from(schema.employmentPayComponent).where(eq(schema.employmentPayComponent.employmentId,e.employmentId));
  for(const assignment of assigned){const [item]=await owner.db.select().from(schema.payComponent).where(eq(schema.payComponent.id,assignment.componentId));ids.set(assignment.id,`assignment:${item.code}`);ids.set(item.id,`item:${item.code}`);}
  for(const batch of [first,second,extra]){
    const slips=await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId,batch.batchId));
    const row=slips.find(x=>x.employmentId===e.employmentId);expect(row).toBeTruthy();
    if(!row)throw new Error('Expected the selected employee native payslip');
    // Tax recalculation adds opening-exemption provenance to the saved statutory JSON. Assert it exactly,
    // then compare every remaining native money field against the unchanged golden.
    // 69d6ed3c — statutory trace v1 is verified against this payslip's own amounts, then set aside.
    expect(row).toMatchObject({tenantId:base.tenantId,employmentId:e.employmentId,batchId:batch.batchId});
    const expectedPrefix=openingPrefixes.get(batch.batchId);
    expect(expectedPrefix).toBeDefined();
    const native=withoutVerifiedTaxOpeningProvenance(
      withoutVerifiedStatutoryTrace(row.statutory as Record<string,unknown>),
      {year,companyId:base.companyId,employmentId:e.employmentId},expectedPrefix!,
    );
    expect(native.taxBasisOpeningExemptionYear).toBe(year);
    expect(native.taxBasisOpeningExemptionUsed).toEqual({PCB_TRA_BUSINESS:5950});
    // c2ea9567 adds the HRD Corp levy working to regular runs only. This company is not HRDF-registered:
    // the working itemises the RM10,000 basic, charges nothing, and agrees with the stored base and levy.
    const bases=native.bases as Record<string,unknown>;
    if(batch===extra)expect(native.hrdfWorking).toBeUndefined();
    else expect(native.hrdfWorking).toEqual({version:1,items:[{kind:'basic',amount:10000}],wages:bases.hrdf,status:'not_registered',subject:false,rate:0,calculatedLevy:0,levy:native.hrdf});
    const {taxBasisOpeningExemptionYear,taxBasisOpeningExemptionUsed,hrdfWorking,...statutory}=native;
    snapshots.push(nativeMoneySnapshot({...row,statutory},ids));
  }
  if(process.env.R387_WRITE_BASELINE){writeFileSync(process.env.R387_WRITE_BASELINE,JSON.stringify(snapshots,null,2)+'\n');}
  else {
    const golden:unknown=JSON.parse(readFileSync('test/fixtures/r387-exemption-money-golden.json','utf8'));
    expect(snapshots.map(canonicalMoneySnapshot)).toEqual(array(jsonValue(golden),'golden snapshots').map(value=>{
      const reference=moneySnapshot(value);
      // The approved run stamp adds only this non-monetary nullable display declaration.
      // Preserve every historical money/identity field and assert the added value exactly.
      return canonicalMoneySnapshot({...reference,statutory:{...reference.statutory,componentLines:reference.statutory.componentLines.map(line=>({...line,displayCategory:null}))}});
    }));
  }
  // TP3 consumed all but50 of the annual travel exemption BEFORE January. Two different items
  // share that code: A100 takes50 exempt/50 wage, B50 is all wage. February has no travel room.
  // These independent statements cannot be satisfied by sorting new money into the old oracle.
  const linesFor=(index:number,code:string)=>{
    const lines=snapshots[index].statutory.componentLines.filter(line=>line.code===code);
    expect(lines,`exactly one ${code} line in source fixture ${index}`).toHaveLength(1);return lines[0];
  };
  expect(linesFor(0,'SYNTH_TRAVEL_A')).toMatchObject({amount:100,buckets:[{bucket:'reimburse',amount:50},{bucket:'wage',amount:50}]});
  expect(linesFor(0,'SYNTH_TRAVEL_B')).toMatchObject({amount:50,buckets:[{bucket:'wage',amount:50}]});
  expect(exemptionUsed(snapshots[0],'PCB_TRA_BUSINESS')).toBe(50);
  expect(linesFor(1,'SYNTH_TRAVEL_A')).toMatchObject({amount:100,buckets:[{bucket:'wage',amount:100}]});
  expect(linesFor(1,'SYNTH_TRAVEL_B')).toMatchObject({amount:50,buckets:[{bucket:'wage',amount:50}]});
  expect(exemptionUsed(snapshots[1],'PCB_TRA_BUSINESS')).toBe(0);
  expect(linesFor(2,'SYNTH_TAXABLE_BONUS')).toMatchObject({amount:1000,buckets:[{bucket:'bonus',amount:1000}]});
 });
});

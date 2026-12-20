/**
 * Board d5dca0c1 — the confirmation's per-employee recheck compares only the decision figures, and an out-of-date preview
 * says what changed. Pure rules; the database path is pinned in test/4ce2c481-group-tax-opening.test.ts.
 */
import {describe,expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {DISPLAY_ONLY_EMPLOYEE_KEYS,TaxBasisPreviewOutdatedError,PayrollTaxBasisError,canonicalTaxBasisJson,describeGroupOpeningDrift,describeTaxBasisDrift,taxBasisDecision,type TaxBasisEmployee,type TaxBasisGroupOpening,type TaxBasisMonth} from '../lib/payroll-tax-basis';

const month=(period:string,overrides:Partial<TaxBasisMonth>={},basis:Record<string,unknown>={}):TaxBasisMonth=>({payslipId:'slip-'+period,period,sourceHash:'source-'+period,
 beforeTaxable:5000,taxable:5500,difference:500,beforeExempt:0,exempt:0,ytdTaxable:5500,ytdExempt:0,items:[],
 basis:{version:1,pcb:5500,exemptionUsed:{},items:[],rulesHash:'rules',rulesEvidence:{version:'2026.1'},...basis},...overrides});
const employee=(overrides:Partial<TaxBasisEmployee>={}):TaxBasisEmployee=>({id:'employee-a',employeeNo:'0011',name:'Fictional Wong',status:'ready',reason:null,recordCount:2,
 beforeTaxable:10000,taxable:11000,difference:1000,beforeExempt:0,exempt:0,months:[month('2026-04'),month('2026-05')],...overrides});
const group=(fingerprint='f-feb',taxable=15000):TaxBasisGroupOpening=>({tp3:'apply',missing:[],limits:[],
 companies:[{companyId:'company-a',companyName:'Fictional Kemas Sdn Bhd',periods:['2026-01','2026-02','2026-03'],sources:['imported'],taxable,pcb:0,epf:1650,zakat:0,exemptionUsed:[]}],
 months:[{companyId:'company-a',companyName:'Fictional Kemas Sdn Bhd',period:'2026-01',fingerprint:'f-jan'},{companyId:'company-a',companyName:'Fictional Kemas Sdn Bhd',period:'2026-02',fingerprint},
  {companyId:'company-a',companyName:'Fictional Kemas Sdn Bhd',period:'2026-03',fingerprint:'f-mar'}]});

describe('the decision figures a confirmation compares',()=>{
 it('drops only the listed display-only keys, and the list is exactly the keys attached after the preview hash',()=>{
  expect(DISPLAY_ONLY_EMPLOYEE_KEYS).toEqual(['groupOpening']);
  const reviewed=employee({groupOpening:group()}),decision=taxBasisDecision(reviewed);
  expect(decision).not.toHaveProperty('groupOpening');
  expect(decision).toEqual(employee());
  // The input is not mutated: the saved preview keeps its group section for the result screen.
  expect(reviewed.groupOpening).toEqual(group());
  // The confirmation compares a stored (JSON round-tripped) reviewed employee with a fresh one that has no group section.
  const stored=JSON.parse(JSON.stringify(reviewed)) as TaxBasisEmployee;
  expect(canonicalTaxBasisJson(taxBasisDecision(stored))).toBe(canonicalTaxBasisJson(taxBasisDecision(employee())));
  expect(canonicalTaxBasisJson(stored)).not.toBe(canonicalTaxBasisJson(employee()));
  expect(describeTaxBasisDrift(stored,employee())).toEqual([]);
 });
 it('pins the preview code: the only section attached after the preview hash is the listed one',()=>{
  const source=readFileSync(new URL('../core/payroll-tax-basis.ts',import.meta.url),'utf8');
  const start=source.indexOf('export async function calculateTaxBasisPreview('),end=source.indexOf('\n}\n',start);
  const body=source.slice(start,end);
  expect(body.length).toBeGreaterThan(100);
  const afterHash=body.slice(body.indexOf('const previewHash='));
  expect(afterHash).toMatch(/groupOpening:group\.get\(employee\.id\)/);
  // Any other key spread onto an employee after hashing must be added to DISPLAY_ONLY_EMPLOYEE_KEYS.
  const attached=[...afterHash.matchAll(/\{\.\.\.employee,([A-Za-z]+):/g)].map(match=>match[1]);
  expect(attached).toEqual([...DISPLAY_ONLY_EMPLOYEE_KEYS]);
 });
 it('detects and describes every change to months, basis, opening, rules and group usage',()=>{
  const reviewed=employee();
  expect(describeTaxBasisDrift(reviewed,employee({months:[month('2026-04')]}))).toEqual([{area:'history',period:'2026-05'}]);
  expect(describeTaxBasisDrift(reviewed,employee({months:[...reviewed.months,month('2026-06')]}))).toEqual([{area:'history',period:'2026-06'}]);
  expect(describeTaxBasisDrift(reviewed,employee({months:[month('2026-04'),month('2026-05',{taxable:5600})]}))).toEqual([{area:'history',period:'2026-05'}]);
  expect(describeTaxBasisDrift(reviewed,employee({months:[month('2026-04',{},{pcb:5600}),month('2026-05')]}))).toEqual([{area:'history',period:'2026-04'}]);
  expect(describeTaxBasisDrift(reviewed,employee({months:[month('2026-04',{},{rulesEvidence:{version:'2026.2'}}),month('2026-05')]}))).toEqual([{area:'rules',period:'2026-04'}]);
  expect(describeTaxBasisDrift(reviewed,employee({months:[month('2026-04',{},{openingExemption:{source:'accepted_tp3',used:{}}}),month('2026-05')]}))).toEqual([{area:'opening',period:'2026-04'}]);
  expect(describeTaxBasisDrift(reviewed,employee({openingExemptionSource:'accepted_tp3'}))).toEqual([{area:'opening'}]);
  const grouped=(used:number)=>employee({months:[month('2026-04',{},{groupOpeningExemption:{used:{PCB_TRA_BUSINESS:used},tp3Replaced:false}}),month('2026-05',{},{groupOpeningExemption:{used:{PCB_TRA_BUSINESS:used},tp3Replaced:false}})]});
  expect(describeTaxBasisDrift(grouped(1800),grouped(1200))).toEqual([{area:'group',period:'2026-04'},{area:'group',period:'2026-05'}]);
  // A status or total change with identical months is still described, never silently empty.
  expect(describeTaxBasisDrift(reviewed,employee({status:'unchanged'}))).toEqual([{area:'history'}]);
  // A display-only difference alone is no change at all.
  expect(describeTaxBasisDrift(employee({groupOpening:group()}),employee({groupOpening:group('f-other')}))).toEqual([]);
 });
 it('names the other group company and month that changed, added or removed',()=>{
  expect(describeGroupOpeningDrift(group(),group())).toEqual([]);
  expect(describeGroupOpeningDrift(group(),group('f-feb-reimported'))).toEqual([{area:'group',companyName:'Fictional Kemas Sdn Bhd',period:'2026-02'}]);
  const withoutMarch={...group(),months:group().months!.slice(0,2)};
  expect(describeGroupOpeningDrift(group(),withoutMarch)).toEqual([{area:'group',companyName:'Fictional Kemas Sdn Bhd',period:'2026-03'}]);
  expect(describeGroupOpeningDrift(withoutMarch,group())).toEqual([{area:'group',companyName:'Fictional Kemas Sdn Bhd',period:'2026-03'}]);
  expect(describeGroupOpeningDrift(group(),undefined)).toEqual(['2026-01','2026-02','2026-03'].map(period=>({area:'group',companyName:'Fictional Kemas Sdn Bhd',period})));
  // A section saved before per-month fingerprints existed still names the company.
  const legacy=(taxable:number)=>{const value=group('f-feb',taxable);delete value.months;return value;};
  expect(describeGroupOpeningDrift(legacy(15000),legacy(16000))).toEqual([{area:'group',companyName:'Fictional Kemas Sdn Bhd'}]);
 });
 it('an out-of-date preview is its own outcome carrying what changed, not a generic failure',()=>{
  const error=new TaxBasisPreviewOutdatedError([{area:'settings'}]);
  expect(error).toBeInstanceOf(PayrollTaxBasisError);
  expect(error.name).toBe('TaxBasisPreviewOutdatedError');
  expect(error.changes).toEqual([{area:'settings'}]);
  expect(error.message).toMatch(/Refresh the preview/);
 });
});

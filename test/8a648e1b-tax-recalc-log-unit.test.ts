/**
 * Board 8a648e1b — the pure rules behind Recalculate Income Tax's year list and Preview Recalculation Log: which years
 * are offered for the selected companies, the job reference, and how a job's stored state and recorded outcome map to
 * its log status. No database; expected values are written out independently.
 */
import {describe,expect,it} from 'vitest';
import {taxBasisJobReference,taxBasisJobStatus,taxBasisOfferedYears,type TaxBasisJobSummary} from '../lib/payroll-tax-basis';

const companies=[
 {id:'a',years:[2026,2025]},
 {id:'b',years:[2024,2023]},
 {id:'c',years:[]},
 {id:'d',years:[2026,2024]},
];

describe('8a648e1b years offered for the selected companies',()=>{
 it('offers the latest processed year and the year before it',()=>{
  expect(taxBasisOfferedYears(companies,['a'])).toEqual([2026,2025]);
 });
 it('moves forward when a newer year is processed',()=>{
  expect(taxBasisOfferedYears([{id:'a',years:[2027,2026,2025]}],['a'])).toEqual([2027,2026]);
 });
 it('offers no year without processed payroll, never a default year',()=>{
  expect(taxBasisOfferedYears(companies,['c'])).toEqual([]);
  expect(taxBasisOfferedYears(companies,[])).toEqual([]);
  expect(taxBasisOfferedYears([{id:'x'}],['x'])).toEqual([]);
 });
 it('offers the year before only when it has processed payroll',()=>{
  expect(taxBasisOfferedYears(companies,['d'])).toEqual([2026]);
 });
 it('uses only the selected companies, and recomputes when they change',()=>{
  expect(taxBasisOfferedYears(companies,['b'])).toEqual([2024,2023]);
  expect(taxBasisOfferedYears(companies,['a','b'])).toEqual([2026,2025]);
  expect(taxBasisOfferedYears(companies,['b','d'])).toEqual([2026]);
 });
});

describe('8a648e1b job reference',()=>{
 it('is TAXJ- and the first eight characters of the job id, upper case',()=>{
  expect(taxBasisJobReference('0a1b2c3d-1111-4111-8111-111111111111')).toBe('TAXJ-0A1B2C3D');
 });
});

describe('8a648e1b log status',()=>{
 const summary=(counts:Partial<TaxBasisJobSummary['counts']>,errors=0)=>({counts:{total:3,done:3,failed:0,attention:0,...counts},errors});
 it('maps waiting and running states',()=>{
  expect(taxBasisJobStatus('queued',null,0)).toBe('pending');
  expect(taxBasisJobStatus('preparing',null,0)).toBe('pending');
  expect(taxBasisJobStatus('running',null,0)).toBe('processing');
  expect(taxBasisJobStatus('finalizing',null,0)).toBe('processing');
 });
 it('reads a stopped job as failed',()=>{
  expect(taxBasisJobStatus('failed',null,0)).toBe('failed');
  expect(taxBasisJobStatus('cancelled',null,0)).toBe('failed');
 });
 it('is completed only when every employee finished cleanly',()=>{
  expect(taxBasisJobStatus('completed',summary({}),0)).toBe('completed');
  expect(taxBasisJobStatus('completed',summary({done:2,failed:1}),0)).toBe('completed_with_errors');
  // An employee completed with a month kept as processed (2431c098) needs attention: never a clean success.
  expect(taxBasisJobStatus('completed',summary({done:2,attention:1}),0)).toBe('completed_with_errors');
  expect(taxBasisJobStatus('completed',summary({},1),0)).toBe('completed_with_errors');
  expect(taxBasisJobStatus('completed',null,1)).toBe('completed_with_errors');
 });
});

/**
 * Board 7266d016 (owner decision at plan review, 4 Dec 2026; narrows board 4604dccc r4) — Correct Hire Details stops
 * at a value a later record DELIBERATELY set and carries only through inherited values. One lineage decision
 * (hireCorrectionLineage) feeds both walks: Company / Employment Type (inheritedLength) and the five assignment
 * fields (hireAssignmentSpan). Pure: no database. The origins are the shapes core/hire-correction.ts loadPlanTx builds.
 */
import {describe,expect,it} from 'vitest';
import {HIRE_LINEAGE_SYNTHETIC,hireCorrectionLineage,inheritedLength,recordedMovementOn} from '../core/hire-employment-information';
import {hireAssignmentSpan} from '../core/hire-correction';

type Origin={eventType:string;payload:unknown}|null;
const CORRECTED='employment.information.corrected';
/** A dated information correction saved on its own (no source). */
const standalone=(fields:string[]):Origin=>({eventType:CORRECTED,payload:{fields,effectiveOn:'2026-03-01'}});
/** A prior Correct Hire Details correction. */
const priorHire=(fields:string[]):Origin=>({eventType:CORRECTED,payload:{fields,source:'original-hire'}});
/** The plan builder's rebuilt origins. */
const reapplied=(fields:string[]):Origin=>({eventType:CORRECTED,payload:{fields,synthetic:HIRE_LINEAGE_SYNTHETIC.boundaryReapplied}});
const withdrawal=(fields:string[]):Origin=>({eventType:CORRECTED,payload:{fields,synthetic:HIRE_LINEAGE_SYNTHETIC.withdrawal}});
/** A recorded movement leg (employment.assignment.changed) with its before/after. */
const movement=(before:Record<string,string|null>,after:Record<string,string|null>):Origin=>({eventType:'employment.assignment.changed',payload:{before,after}});

const HIRE_DEPT='dept-hire',OTHER_DEPT='dept-other',HIRE_CO='co-hire',OTHER_CO='co-other';
const row=(departmentId:string,companyId=HIRE_CO)=>({departmentId,positionId:'pos',businessUnitId:null,costCenterId:null,locationId:null,companyId,employmentType:'full_time'});
const assignmentChain=(...later:[string,Origin][])=>[{row:row(HIRE_DEPT),origin:null},...later.map(([d,origin])=>({row:row(d),origin}))] as unknown as Parameters<typeof hireAssignmentSpan>[0];
const companyChain=(...later:[string,Origin][])=>({chain:[{row:row(HIRE_DEPT),origin:null,companyId:HIRE_CO},...later.map(([c,origin])=>({row:row(HIRE_DEPT,c),origin,companyId:c}))]}) as unknown as Parameters<typeof inheritedLength>[0];

describe('hireCorrectionLineage: one decision for both walks',()=>{
 it('names each information-correction origin that set the field',()=>{
  expect(hireCorrectionLineage(priorHire(['companyId']),'companyId')).toBe('carries');
  expect(hireCorrectionLineage(standalone(['companyId']),'companyId')).toBe('stops');
  expect(hireCorrectionLineage({eventType:CORRECTED,payload:{fields:['companyId'],source:'manual'}},'companyId')).toBe('stops');
  expect(hireCorrectionLineage(reapplied(['departmentId']),'departmentId')).toBe('stops');
  expect(hireCorrectionLineage(withdrawal(['departmentId']),'departmentId')).toBe('restored');
 });
 it('leaves an origin that did not set the field, or is not a correction, to each walk',()=>{
  expect(hireCorrectionLineage(standalone(['employmentType']),'companyId')).toBeNull();
  expect(hireCorrectionLineage(reapplied(['companyId']),'departmentId')).toBeNull();
  expect(hireCorrectionLineage(movement({departmentId:HIRE_DEPT},{departmentId:OTHER_DEPT}),'departmentId')).toBeNull();
  expect(hireCorrectionLineage(null,'companyId')).toBeNull();
 });
});

describe('the assignment-field walk (Department)',()=>{
 it('stops at a deliberately set later value: a standalone correction and a re-applied boundary, even when it repeats the value',()=>{
  expect(hireAssignmentSpan(assignmentChain([OTHER_DEPT,standalone(['departmentId'])]),'departmentId')).toBe(1);
  expect(hireAssignmentSpan(assignmentChain([OTHER_DEPT,reapplied(['departmentId'])]),'departmentId')).toBe(1);
  expect(hireAssignmentSpan(assignmentChain([HIRE_DEPT,reapplied(['departmentId'])]),'departmentId')).toBe(1);
  // Board 4604dccc r4 walked through both; the decision of 4 Dec 2026 replaced that.
 });
 it('carries through a later record that only inherited the value',()=>{
  expect(hireAssignmentSpan(assignmentChain([HIRE_DEPT,standalone(['employmentType'])],[HIRE_DEPT,reapplied(['companyId'])],[HIRE_DEPT,movement({departmentId:HIRE_DEPT},{departmentId:HIRE_DEPT})]),'departmentId')).toBe(4);
  // ...and still stops at a movement that changed it.
  expect(hireAssignmentSpan(assignmentChain([HIRE_DEPT,standalone(['employmentType'])],[OTHER_DEPT,movement({departmentId:HIRE_DEPT},{departmentId:OTHER_DEPT})]),'departmentId')).toBe(2);
 });
 it('supersedes a prior Correct Hire Details correction',()=>{
  expect(hireAssignmentSpan(assignmentChain([OTHER_DEPT,priorHire(['departmentId'])]),'departmentId')).toBe(2);
 });
 it('judges a withdrawal piece by the value it put back',()=>{
  // (a) it put back the value inherited from the hire: the hire correction carries through.
  expect(hireAssignmentSpan(assignmentChain([HIRE_DEPT,withdrawal(['departmentId'])]),'departmentId')).toBe(2);
  // (b) it put back an earlier deliberate value that differs from the record before it: the walk stops.
  expect(hireAssignmentSpan(assignmentChain([OTHER_DEPT,withdrawal(['departmentId'])]),'departmentId')).toBe(1);
 });
});

describe('the Company walk',()=>{
 it('stops at a deliberately set later Company: a standalone correction and a re-applied boundary',()=>{
  expect(inheritedLength(companyChain([OTHER_CO,standalone(['companyId'])]),'companyId')).toBe(1);
  expect(inheritedLength(companyChain([OTHER_CO,reapplied(['companyId'])]),'companyId')).toBe(1);
  expect(inheritedLength(companyChain([HIRE_CO,reapplied(['companyId'])]),'companyId')).toBe(1);
 });
 it('carries through records that only inherited the Company, and stops at a movement that changed it',()=>{
  const transfer=movement({companyId:HIRE_CO},{companyId:OTHER_CO});
  expect(inheritedLength(companyChain([HIRE_CO,standalone(['departmentId'])],[HIRE_CO,reapplied(['departmentId'])],[HIRE_CO,movement({},{})]),'companyId')).toBe(4);
  expect(inheritedLength(companyChain([HIRE_CO,movement({},{})],[OTHER_CO,transfer]),'companyId')).toBe(2);
 });
 it('supersedes a prior Correct Hire Details correction and judges a withdrawal piece by its value',()=>{
  expect(inheritedLength(companyChain([OTHER_CO,priorHire(['companyId'])]),'companyId')).toBe(2);
  expect(inheritedLength(companyChain([HIRE_CO,withdrawal(['companyId'])]),'companyId')).toBe(2);
  expect(inheritedLength(companyChain([OTHER_CO,withdrawal(['companyId'])]),'companyId')).toBe(1);
 });
});

describe('recordedMovementOn: which version on the first day of the history is a later record',()=>{
 it('a movement recorded for that date is; the pre-transaction company re-home (no Effective Date) is not',()=>{
  const leg=(movement:Record<string,unknown>)=>({eventType:'employment.assignment.changed',payload:{before:{},after:{},movement}});
  expect(recordedMovementOn(leg({type:'entityTransfer',groupId:'g',effectiveDate:'2026-03-01'}),'2026-03-01')).toBe(true);
  expect(recordedMovementOn(leg({type:'entityTransfer',groupId:'g',effectiveDate:'2026-04-01'}),'2026-03-01')).toBe(false);
  expect(recordedMovementOn(leg({type:'orgAssignmentChange',groupId:'g'}),'2026-03-01')).toBe(false);
  expect(recordedMovementOn(standalone(['companyId']),'2026-03-01')).toBe(false);
  expect(recordedMovementOn(null,'2026-03-01')).toBe(false);
 });
});

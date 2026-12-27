/**
 * Boards 43b22d5e + 63a82cd0 — pure parts (no database): the plain refusal for a movement dated before an ACTIVE
 * Information corrected event that records another company (never the internal code), and why an Information
 * corrected line offers no Edit or Delete. Fictional names only; the database owners are proven in
 * movement-withdrawn-corrections-db.test.ts.
 */
import {describe,expect,it} from 'vitest';
import {createTranslator,type AbstractIntlMessages} from 'next-intl';
import {correctionCompanyConflictMessage} from '../lib/assignment-blocked-message';
import {alignedStartOf,correctionActionsNote,correctionActionsUnavailable,correctionWithdrawalBlock,isGroupJoinDateCorrection} from '../lib/information-correction-withdrawal';
import {INFORMATION_SCREEN_FIELDS} from '../lib/information-correction';
import {movementImportIssueText} from '../lib/movement-import-issues';
import {movementKindLabel} from '../lib/movement-kind-label';
import {correctionNotWithdrawnSql} from '../core/information-correction-history';
import {CorrectionCompanyConflictError,MovementHistoryError} from '../core/movement-history';
import {PgDialect} from 'drizzle-orm/pg-core';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';
import {typedCatalogues} from './helpers/message-catalogues';

type Translate=(key:string,values?:Record<string,string|number>)=>string;
const translator=(locale:string,messages:unknown,namespace:string)=>createTranslator({locale,messages:messages as AbstractIntlMessages,namespace} as Parameters<typeof createTranslator>[0]) as unknown as Translate;
const dmy=(d:string)=>({'2026-11-12':'12-Nov-2026','2026-04-01':'01-Apr-2026'} as Record<string,string>)[d]??d;
const catalogues=typedCatalogues({en,ms,ta,th,vi,zh});

describe('the refusal for a movement dated before an active correction (board 43b22d5e)',()=>{
 const conflict={movementDate:'2026-04-01',correction:{effectiveOn:'2026-11-12',fields:['departmentId'],companyName:'SAMPLE DEVELOPMENT SDN BHD'}};
 it('names the event, its date, the correction, its date and the company it recorded, in every locale, never the code',()=>{
  for(const [locale,messages] of Object.entries(catalogues)){
   const t=translator(locale,messages,'people.detail'),fields=translator(locale,messages,'people.informationCorrection.fields');
   const event=movementKindLabel('entityTransfer',null,t);
   for(const named of [true,false]){
    const text=correctionCompanyConflictMessage(named?conflict:{...conflict,correction:{...conflict.correction,companyName:null}},event,t,fields,dmy);
    expect(text,locale).toContain(event);
    expect(text,locale).toContain('01-Apr-2026');
    expect(text,locale).toContain('12-Nov-2026');
    expect(text,locale).toContain(messages.people.informationCorrection.fields.departmentId);
    if(named)expect(text,locale).toContain('SAMPLE DEVELOPMENT SDN BHD');
    expect(text,locale).not.toMatch(/movement_correction_|\{|\}/);
   }
  }
  const t=translator('en',en,'people.detail');
  expect(correctionCompanyConflictMessage(conflict,movementKindLabel('entityTransfer',null,t),t,f=>({departmentId:'Department'} as Record<string,string>)[f],dmy)).toBe(
   'This Entity Transfer on 01-Apr-2026 conflicts with the Information corrected movement (Department) dated 12-Nov-2026, which records SAMPLE DEVELOPMENT SDN BHD as the company before that date. Correct or delete that movement first, or use a date on or after 12-Nov-2026.');
  // A tenant's own name for the event type wins, as in Employment History.
  expect(correctionCompanyConflictMessage(conflict,movementKindLabel('entityTransfer','Fictional Group Move',t),t,f=>f,dmy)).toContain('This Fictional Group Move on 01-Apr-2026');
 });
 it('keeps the Movement import code (and its translated row message) on the typed error',()=>{
  const error=new CorrectionCompanyConflictError('2026-04-01',{code:'entityTransfer',label:null},{eventId:'fictional-event',effectiveOn:'2026-11-12',fields:['departmentId'],companyId:'fictional-company',companyName:null,versionId:null});
  expect(error).toBeInstanceOf(MovementHistoryError);
  expect(error.message).toBe('movement_correction_company_record:2026-11-12');
  expect(error.name).toBe('CorrectionCompanyConflictError');
  const t=createTranslator({locale:'en',messages:en as unknown as AbstractIntlMessages}) as unknown as Translate;
  const resolve=(key:string,fallback:string)=>{try{return t(key);}catch{return fallback;}};
  const row=movementImportIssueText(error.message,resolve);
  expect(row).toContain('12-Nov-2026');
  expect(row).not.toContain('movement_correction_');
 });
 it('excludes withdrawn corrections by the withdrawal event of the same tenant and subject (one fixed alias)',()=>{
  const {sql:text}=new PgDialect().sqlToQuery(correctionNotWithdrawnSql('in_force'));
  expect(text).toBe(`not exists(select 1 from domain_event withdrawn where withdrawn.tenant_id=in_force.tenant_id and withdrawn.subject_employment_id=in_force.subject_employment_id and withdrawn.event_type='employment.information.correction-withdrawn' and withdrawn.payload->'withdrawnEventIds' ? in_force.id::text)`);
  expect(()=>correctionNotWithdrawnSql('ev; drop table x')).toThrow(/invalid alias/);
 });
});

describe('Group Join Date corrections and lined-up history are edited and deleted (board 87938611)',()=>{
 const none={sequences:new Set<number>(),ids:new Set<string>()};
 const aligned={from:'2023-01-02',to:'2024-01-02'};
 // The staging shapes: Excel gradeId+hiredOn+joinDate, Excel Business Unit only with the history lined up, manual
 // hiredOn+joinDate with the history lined up; and the shapes without alignment.
 const cases=[
  {method:'excel',fields:['gradeId','hiredOn','joinDate'],alignedStart:aligned,gjd:true},
  {method:'excel',fields:['gradeId','hiredOn','joinDate'],alignedStart:undefined,gjd:true},
  {method:'excel',fields:['businessUnitId'],alignedStart:aligned,gjd:false},
  {method:'excel',fields:['businessUnitId'],alignedStart:undefined,gjd:false},
  {method:'manual',fields:['hiredOn','joinDate'],alignedStart:aligned,gjd:true},
  {method:'manual',fields:['hiredOn','joinDate'],alignedStart:undefined,gjd:true},
  {method:'manual',fields:['departmentId'],alignedStart:aligned,gjd:false},
 ] as const;
 it.each(cases)('$method $fields aligned=$alignedStart: Edit and Delete offered; Group Join Date restore only when hiredOn changed',({method,fields,alignedStart,gjd})=>{
  const payload={method,fields,effectiveOn:'2024-01-02',reason:'Fictional import',...(alignedStart?{alignedStart}:{})};
  const block=correctionWithdrawalBlock({id:'fictional-1',sequence:1,payload},none,new Set());
  expect(block).toBeNull();
  expect(correctionActionsUnavailable(block,payload,false,INFORMATION_SCREEN_FIELDS)).toBeNull();
  expect(correctionActionsNote({unavailable:null,canCorrect:true,canDelete:true,editOffered:true,deleteOffered:true})).toBeNull();
  expect(isGroupJoinDateCorrection(payload)).toBe(gjd);
  expect(alignedStartOf(payload)).toEqual(alignedStart??null);
 });
 it('other owners, edited versions and deleted corrections keep their reasons',()=>{
  const p={method:'excel',fields:['hiredOn'],effectiveOn:'2024-01-02',alignedStart:aligned};
  expect(correctionWithdrawalBlock({sequence:3,payload:{...p,source:'original-hire'}},none,new Set())).toBe('otherOwner');
  expect(correctionWithdrawalBlock({sequence:3,payload:p},none,new Set([3]))).toBe('edited');
  expect(correctionWithdrawalBlock({sequence:3,payload:p},{sequences:new Set([3]),ids:new Set()},new Set())).toBe('withdrawn');
  expect(alignedStartOf({alignedStart:{from:'not a date',to:'2024-01-02'}})).toBeNull();
 });
});

describe('why an Information corrected line has no Edit or Delete (board 63a82cd0)',()=>{
 const none={sequences:new Set<number>(),ids:new Set<string>()};
 const event=(payload:Record<string,unknown>,sequence=7)=>({id:'fictional-'+sequence,sequence,payload});
 const manual={method:'manual',effectiveOn:'2026-11-04',fields:['companyId'],reason:'Company keyed wrongly at hire'};
 const reasonOf=(payload:Record<string,unknown>,left=false,edited=new Set<number>())=>
  correctionActionsUnavailable(correctionWithdrawalBlock(event(payload),none,edited),payload,left,INFORMATION_SCREEN_FIELDS);
 it('names each case',()=>{
  expect(reasonOf(manual)).toBeNull();
  expect(reasonOf({...manual,source:'original-hire'})).toEqual({reason:'otherOwner',owner:'hire'});
  expect(reasonOf({...manual,source:'direct-superior',fields:['managerEmploymentId']})).toEqual({reason:'otherOwner',owner:'directSuperior'});
  expect(reasonOf({...manual,method:'system'})).toEqual({reason:'otherOwner'});
  // Board 87938611 — a Group Join Date correction is edited and deleted like any other.
  expect(reasonOf({...manual,fields:['hiredOn']})).toBeNull();
  expect(reasonOf(manual,true)).toEqual({reason:'left'});
  expect(reasonOf({...manual,method:'excel',fields:['orgBranch']})).toEqual({reason:'fields'});
  expect(reasonOf(manual,false,new Set([7]))).toEqual({reason:'edited'});
  // A deleted correction is marked Deleted instead.
  expect(correctionActionsUnavailable('withdrawn',manual,false,INFORMATION_SCREEN_FIELDS)).toBeNull();
 });
 it('says which action is missing, adding the viewer’s own access only where it is what keeps an action away',()=>{
  const open={unavailable:null,canCorrect:true,canDelete:true,editOffered:true,deleteOffered:true};
  expect(correctionActionsNote(open)).toBeNull();
  expect(correctionActionsNote({...open,canDelete:false})).toEqual({missing:'delete',reasons:['permissionDelete']});
  expect(correctionActionsNote({...open,canCorrect:false})).toEqual({missing:'both',reasons:['permissionEdit']});
  expect(correctionActionsNote({...open,unavailable:{reason:'fields'},editOffered:false})).toEqual({missing:'edit',reasons:['fields']});
  expect(correctionActionsNote({...open,unavailable:{reason:'fields'},editOffered:false,canDelete:false})).toEqual({missing:'both',reasons:['fields','permissionDelete']});
  expect(correctionActionsNote({...open,unavailable:{reason:'fields'},editOffered:false,canCorrect:false})).toEqual({missing:'both',reasons:['permissionEdit']});
  for(const [unavailable,key] of [[{reason:'otherOwner',owner:'hire'},'otherOwnerHire'],[{reason:'otherOwner',owner:'directSuperior'},'otherOwnerDirectSuperior'],[{reason:'otherOwner'},'otherOwner'],
   [{reason:'left'},'left'],[{reason:'edited'},'edited']] as const)
   for(const access of [{canCorrect:true,canDelete:true},{canCorrect:true,canDelete:false},{canCorrect:false,canDelete:false}])
    expect(correctionActionsNote({unavailable,...access,editOffered:false,deleteOffered:false}),key).toEqual({missing:'both',reasons:[key]});
 });
 it('has every caption in all six locales, in plain words',()=>{
  const keys=['otherOwner','otherOwnerHire','otherOwnerDirectSuperior','edited','left','fields','permissionEdit','permissionDelete'] as const;
  for(const [locale,messages] of Object.entries(catalogues)){
   const r=messages.people.detail.movement.recordChange;
   for(const key of keys)expect(r.unavailable[key],`${locale} ${key}`).toMatch(/\S{3}/);
   for(const key of ['both','edit','delete'] as const)expect(r.why[key],`${locale} ${key}`).toMatch(/\S/);
   expect(r.reason,locale).toMatch(/\S/);
   if(locale!=='en')for(const key of keys)expect(r.unavailable[key],`${locale} ${key} is translated`).not.toBe(en.people.detail.movement.recordChange.unavailable[key]);
   // Board 87938611 — the removed Group Join Date reason is gone; the new links and the Delete review's named record.
   expect(Object.keys(r.unavailable),locale).not.toContain('groupJoinDate');
   for(const value of [r.conflictEdit,r.conflictDelete,r.unavailableLink.hire,r.unavailableLink.directSuperior,r.deleteReview.historyStart,...Object.values(r.deleteReview.dependent)])expect(value,locale).toMatch(/\S{2}/);
   const placeholders=(s:string)=>[...s.matchAll(/\{(\w+)\}/g)].map(m=>m[1]).sort();
   for(const [key,value] of Object.entries(r.deleteReview.dependent))expect(placeholders(value),`${locale} dependent.${key}`).toEqual(placeholders(en.people.detail.movement.recordChange.deleteReview.dependent[key as keyof typeof en.people.detail.movement.recordChange.deleteReview.dependent]));
   if(locale!=='en')expect(r.deleteReview.dependent.lead,locale).not.toBe(en.people.detail.movement.recordChange.deleteReview.dependent.lead);
   for(const key of ['named','unnamed'] as const){
    const placeholders=(s:string)=>[...s.matchAll(/\{(\w+)\}/g)].map(m=>m[1]).sort();
    expect(placeholders(messages.people.detail.correctionCompanyConflict[key]),`${locale} ${key}`).toEqual(placeholders(en.people.detail.correctionCompanyConflict[key]));
   }
  }
 });
});

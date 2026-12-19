/** Board 24f1f0c9 (Stage 1): Step 3 Calculation Rules save through the existing Overtime Patterns owner. Real database,
 * through the actual server action: an administrator's save stores the rules (and nothing else hidden changes) and
 * Remove takes them out again; a non-admin, an administrator outside the pattern's companies, a stale revision and
 * malformed rules are refused and write nothing. The Schedule Group Eligibility criterion is held until Stage 2, so a
 * posted one is refused. */
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {asc,eq,sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,setModule,type Base} from './harness';
import {seedAttendanceSubmissionBase} from './helpers/attendance-submission-fixture';
import {createCompany} from '../core/admin';
import type {OvertimePattern} from '../lib/overtime-pattern-model';
import {saveOvertimePatternDraft} from '../packs/attendance/overtime-patterns';

const session=vi.hoisted(()=>({current:null as null|{s:unknown;scopeIds:string[]}}));
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}));
vi.mock('../lib/scope',()=>({scopedAdmin:vi.fn(async()=>{if(!session.current)throw new Error('authorization-refused');return session.current;})}));
import {saveOvertimeDraftAction} from '../app/admin/attendance/settings/overtime-patterns/actions';

let b:Base;
const actAs=(ctx:SessionContext,scopeIds:string[])=>{session.current={s:ctx,scopeIds};};
const rules={beforeShift:true,afterShift:true,splitAtMidnight:true,offsetLateness:true,showLatenessExceptionAfterOffset:true,rounding:{mode:'up',step:30}};
function definition():OvertimePattern{
 return {v:1,currency:{code:'MYR',minorScale:2},definitions:[],eligibilityBasis:'day',durationAllocation:'earliest',
  eligibility:{id:'eligibility',type:'group',logic:'and',children:[{id:'days',type:'selection',field:'dayType',operator:'in',values:['workday']}]},
  eligibleMinutes:null,durationCap:null,durationRounding:null,deductions:[],rates:[],paymentCap:null,moneyRounding:{stage:'line',mode:'halfUp'}};
}
const planned=(criteria:Record<string,string[]>={})=>({v:1,criteria,employmentIds:[],priority:100,from:null});
function posted(companyIds:string[],calculationRules:unknown,criteria:Record<string,string[]>={}){
 return {code:'IGNORED',name:'Fictional rules pattern',description:'',companyIds,definition:{...definition(),calculationRules},plannedEligibility:planned(criteria)} as never;
}
async function stored(versionId:string){
 const [version]=await owner.db.select().from(s.overtimePatternVersion).where(eq(s.overtimePatternVersion.id,versionId));
 const companies=(await owner.db.select({id:s.overtimePatternVersionCompany.companyId}).from(s.overtimePatternVersionCompany).where(eq(s.overtimePatternVersionCompany.versionId,versionId)).orderBy(asc(s.overtimePatternVersionCompany.companyId))).map(row=>row.id);
 return {version,companies};
}
async function scopedAdminOf(companyId:string):Promise<SessionContext>{
 const [person]=await owner.db.insert(s.person).values({tenantId:b.tenantId,fullName:'Scoped fictional administrator',primaryEmail:`ot-rules-${randomUUID()}@example.test`}).returning();
 const userId=await createAppUser(b.tenantId,person.id,'hr_admin');
 await owner.db.update(s.roleAssignment).set({companyId}).where(eq(s.roleAssignment.appUserId,userId));
 return {...adminCtx(b),userId,personId:person.id,grants:[{role:'hr_admin',companyId}]} as SessionContext;
}
async function draft(ctx:SessionContext,companyIds:string[]){
 return saveOvertimePatternDraft(ctx,{draft:{code:'OT_'+randomUUID().slice(0,8),creationCompanyId:companyIds[0],companyIds,name:'Fictional rules pattern',description:'',definition:definition(),plannedEligibility:planned()}});
}

beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{session.current=null;await resetDb();b=await seedAttendanceSubmissionBase();await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'payroll','active');});

describe('Step 3 Calculation Rules save (board 24f1f0c9)',()=>{
 it('stores the rules an administrator posts and keeps every other hidden value',async()=>{
  const ctx=adminCtx(b),saved=await draft(ctx,[b.companyId]),before=await stored(saved.versionId);
  expect((before.version.definition as unknown as Record<string,unknown>).calculationRules).toBeUndefined();
  actAs(ctx,[b.companyId]);
  const result=await saveOvertimeDraftAction({patternId:saved.patternId,versionId:saved.versionId,expectedRevision:saved.revision,draft:posted([b.companyId],rules)});
  expect(result).toMatchObject({ok:true});
  const after=await stored(saved.versionId);
  const {calculationRules,...rest}=after.version.definition as unknown as Record<string,unknown>;
  expect(calculationRules).toEqual(rules);
  expect(JSON.stringify(rest)).toBe(JSON.stringify(before.version.definition));
  expect(after.version.revision).toBe(before.version.revision+1);
  // A later save that does not post rules keeps them.
  const again=await saveOvertimeDraftAction({patternId:saved.patternId,versionId:saved.versionId,expectedRevision:after.version.revision,
   draft:{...(posted([b.companyId],undefined) as object),definition:definition()} as never});
  expect(again).toMatchObject({ok:true});
  const kept=await stored(saved.versionId);
  expect((kept.version.definition as unknown as Record<string,unknown>).calculationRules).toEqual(rules);
  // Remove in Step 3 posts null: the rules go and every other hidden value stays.
  const removed=await saveOvertimeDraftAction({patternId:saved.patternId,versionId:saved.versionId,expectedRevision:kept.version.revision,draft:posted([b.companyId],null)});
  expect(removed).toMatchObject({ok:true});
  const gone=(await stored(saved.versionId)).version.definition as unknown as Record<string,unknown>;
  expect('calculationRules' in gone).toBe(false);
  expect(JSON.stringify(gone)).toBe(JSON.stringify(before.version.definition));
 });
 it('refuses a stale revision, malformed rules, a non-admin and an administrator outside the pattern, writing nothing',async()=>{
  const ctx=adminCtx(b),other=await createCompany(ctx,{legalName:'Second fictional rules employer',country:'MY',currency:'MYR'});
  const saved=await draft(ctx,[b.companyId]),before=await stored(saved.versionId);
  actAs(ctx,[b.companyId]);
  expect(await saveOvertimeDraftAction({patternId:saved.patternId,versionId:saved.versionId,expectedRevision:saved.revision-1,draft:posted([b.companyId],rules)})).toEqual({ok:false,code:'stale'});
  const malformed=await saveOvertimeDraftAction({patternId:saved.patternId,versionId:saved.versionId,expectedRevision:saved.revision,draft:posted([b.companyId],{...rules,offsetLateness:false})});
  expect(malformed).toMatchObject({ok:false,code:'invalid'});
  expect(await stored(saved.versionId)).toEqual(before);
  actAs(await scopedAdminOf(other.id),[other.id]);
  const outside=await saveOvertimeDraftAction({patternId:saved.patternId,versionId:saved.versionId,expectedRevision:saved.revision,draft:posted([other.id],rules)});
  expect(outside.ok).toBe(false);expect(['permission','unavailable']).toContain((outside as {code:string}).code);
  expect(await stored(saved.versionId)).toEqual(before);
  session.current=null;
  await expect(saveOvertimeDraftAction({patternId:saved.patternId,versionId:saved.versionId,expectedRevision:saved.revision,draft:posted([b.companyId],rules)})).rejects.toThrow('authorization-refused');
  expect(await stored(saved.versionId)).toEqual(before);
 });
 it('refuses a Schedule Group Eligibility criterion until Stage 2, writing nothing',async()=>{
  const ctx=adminCtx(b),saved=await draft(ctx,[b.companyId]),before=await stored(saved.versionId);
  const plannedOf=async()=>((await owner.db.execute(sql`select planned_eligibility from overtime_pattern_version where id=${saved.versionId}::uuid`)) as unknown as {planned_eligibility:unknown}[])[0].planned_eligibility;
  const plannedBefore=await plannedOf();
  const [group]=await withTenant(ctx,tx=>tx.insert(s.attendanceRule).values({tenantId:b.tenantId,name:'Fictional rules group'}).returning());
  actAs(ctx,[b.companyId]);
  const refused=await saveOvertimeDraftAction({patternId:saved.patternId,versionId:saved.versionId,expectedRevision:saved.revision,draft:posted([b.companyId],rules,{scheduleGroupId:[group.id]})});
  expect(refused).toMatchObject({ok:false,code:'invalid'});
  expect(await stored(saved.versionId)).toEqual(before);
  expect(await plannedOf()).toEqual(plannedBefore);
 });
});

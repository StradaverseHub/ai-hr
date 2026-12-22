/** Whole-stack review H4 (claude/teras-review-fixes): pendingLeaveTaskMetadata batches assertCanDecide's subject lookup
 * and applies its role rules without a statement per request. decideByRoleForKnownSubject must give assertCanDecide's
 * answer for those rules and defer everything else. Pure; fictional ids. */
import {describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import {NO_ADMIN_STANDING,decideByRoleForKnownSubject,type AdminStanding} from '../core/approvals';

const me='00000000-0000-4000-8000-0000000000a1',other='00000000-0000-4000-8000-0000000000a2';
const ctx=(roles:string[],personId:string|undefined=me)=>({tenantId:'00000000-0000-4000-8000-0000000000aa',userId:'00000000-0000-4000-8000-0000000000bb',personId,roles}) as SessionContext;
/** The answer for a caller whose role counts for this employee, as it does group-wide and in the role's own company. */
const decide=(roles:string[],subject:string|undefined,personId:string|undefined=me)=>decideByRoleForKnownSubject(ctx(roles,personId),subject,
 {admin:roles.some(role=>role==='hr_admin'||role==='super_admin'),superAdmin:roles.includes('super_admin')} satisfies AdminStanding);

describe('decideByRoleForKnownSubject',()=>{
 it('refuses self-approval for everyone but a super_admin, as assertCanDecide does',()=>{
  for(const roles of [['hr_admin'],['manager'],['employee']])expect(decide(roles,me),roles.join()).toBe('refused');
  expect(decide(['super_admin'],me)).toBe('allowed');
 });
 it('allows an admin role for someone else',()=>{
  expect(decide(['hr_admin'],other)).toBe('allowed');expect(decide(['super_admin'],other)).toBe('allowed');
 });
 it('defers managers, delegates, employees and unknown subjects to assertCanDecide',()=>{
  for(const roles of [['manager'],['employee'],['payroll_partner']])expect(decide(roles,other),roles.join()).toBeNull();
  expect(decide(['hr_admin'],undefined)).toBeNull();
 });
 it('without a person binding, an admin is allowed and nobody is refused as self',()=>{
  const nobody=(role:string)=>({...ctx([role]),personId:undefined}) as SessionContext;
  expect(decideByRoleForKnownSubject(nobody('hr_admin'),other,{admin:true,superAdmin:false})).toBe('allowed');
  expect(decideByRoleForKnownSubject(nobody('manager'),other,NO_ADMIN_STANDING)).toBeNull();
 });
 it('an HR role given for another company decides nothing by itself, and still never the caller\'s own request',()=>{
  expect(decideByRoleForKnownSubject(ctx(['hr_admin','manager']),other,NO_ADMIN_STANDING)).toBeNull();
  expect(decideByRoleForKnownSubject(ctx(['hr_admin']),me,NO_ADMIN_STANDING)).toBe('refused');
 });
});

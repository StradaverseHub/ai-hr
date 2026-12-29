/** AI Centre — the minimum-days-per-application refusal (0a9934e0, LeaveMinDaysPerApplicationError) is a declared
 * refusal of the two leave tools that reach it (requestLeave and the edit path both call assertMinDaysPerApplication),
 * so the assistant reports "too short" instead of an unexpected failure. No database: contracts are declarations. */
import {describe,expect,it} from 'vitest';
import {toolByName} from '../core/tool-contract';
import '../packs/register-all';
import '../packs/register-tools';
import {LeaveMinDaysPerApplicationError,assertMinDaysPerApplication} from '../packs/leave/service';

describe('leave tools · minimum days per application',()=>{
 it('the owner throws the typed refusal the tools declare',()=>{
  expect(()=>assertMinDaysPerApplication({name:'Study Leave',minDaysPerApplication:2,durations:null},{days:1,duration:'full_day'})).toThrow(LeaveMinDaysPerApplicationError);
 });
 it.each(['leave.apply','leave.edit_own_request'])('%s declares application_too_short',name=>{
  const tool=toolByName(name);
  expect(tool,name).toBeTruthy();
  expect(tool!.refusals).toContain('application_too_short');
 });
});

/** Board 5785648f: the Reward Desk users count and the cycle year label (pure). */
import {describe,expect,it} from 'vitest';
import {rewardActiveAccessUserCount,rewardActiveAccessUserIds} from '../packs/rewards/access-users-model';
import {rewardCycleLabel} from '../packs/rewards/cycle-label';

describe('rewardActiveAccessUserCount',()=>{
 it('counts every active user once, whole-group holders included, never revoked or ineligible ones',()=>{
  const members=[{userId:'wai',disabled:false},{userId:'wai',disabled:false},{userId:'gone',disabled:true}];
  const wholeGroup=[{userId:'irwin',active:true,eligible:true},{userId:'irwin',active:true,eligible:true},{userId:'wai',active:true,eligible:true},
   {userId:'revoked',active:false,eligible:true},{userId:'leaver',active:true,eligible:false}];
  expect(rewardActiveAccessUserCount(members,wholeGroup)).toBe(2);
  expect([...rewardActiveAccessUserIds(members,wholeGroup)].sort()).toEqual(['irwin','wai']);
  expect(rewardActiveAccessUserCount([],[{userId:'irwin',active:true,eligible:true}])).toBe(1);
 });
});
describe('rewardCycleLabel',()=>{
 it('shows the cycle year in front of the name without a typed leading year',()=>{
  expect(rewardCycleLabel('2025 Annual Compensation Review',2026)).toBe('2026 · Annual Compensation Review');
  expect(rewardCycleLabel('2026 · Annual review',2026)).toBe('2026 · Annual review');
  expect(rewardCycleLabel('Annual cycle',2026)).toBe('2026 · Annual cycle');
  expect(rewardCycleLabel('2025',2026)).toBe('2026');
  expect(rewardCycleLabel('20250 bonus plan',2026)).toBe('2026 · 20250 bonus plan');
  expect(rewardCycleLabel(null,2026)).toBe('2026');
 });
});

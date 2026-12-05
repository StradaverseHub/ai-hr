/** Board db14e49c: the Role permissions catalogue - agreed defaults, the options each cell offers, locked cells,
 * batch validation and version compare/restore arithmetic. Pure; no database. */
import {describe,expect,it} from 'vitest';
import {
 REWARD_LIMIT_CONTROLS_ROW_ENABLED,permissionRows,rewardPermissionCatalogue,rewardAccessRoles,rewardDefaultLevel,rewardLevelOptions,rewardCellLock,rewardScopeLabel,
 rewardBatchProblems,applyRewardPermissionChanges,compareRewardPermissionMatrices,rewardLockedOverrides,effectiveRewardLevel,rolePermission,rewardLevelRank,
} from '../packs/rewards/access-policy-model';
import en from '../messages/en.json';

describe('Role permissions catalogue',()=>{
 it('corrects the rows: renamed, added and removed pages',()=>{
  const ids=permissionRows.map(r=>r.id);
  expect(ids).toContain('promotions.view');expect(ids).not.toContain('cycles.view' as never);
  expect(en.rewardAccessPolicy.permissions.review.view).toBe('Reviewing Team Rewards');
  expect(en.rewardAccessPolicy.permissions.promotions.view).toBe('Promotion nominations');
  expect(en.rewardAccessPolicy.permissions.restricted.view).toBe('Restricted (EC) direct reports');
  expect(en.rewardAccessPolicy.roles.hr_admin).toBe('HR Admin');expect(en.rewardAccessPolicy.roles.payroll).toBe('Payroll');
  expect('cycles' in en.rewardAccessPolicy.permissions).toBe(false);
 });
 it('shows and saves the Limit Controls row now that its page follows the grid (board fc804e8c)',()=>{
  expect(REWARD_LIMIT_CONTROLS_ROW_ENABLED).toBe(true);
  expect(permissionRows.filter(r=>r.id==='limits.view')).toEqual([{id:'limits.view',category:'pages',kind:'page',editable:true}]);
  expect(rewardBatchProblems([{role:'ec',capability:'limits.view',after:'none'}],[])).toEqual([]);
  // The default stays the ceiling: the Executive Chairman cannot be widened to Full. Board 44c00a5d: Group Rewards and
  // CTRO are locked to Full.
  expect(rewardBatchProblems([{role:'ec',capability:'limits.view',after:'full'}],[]).map(p=>p.code)).toEqual(['option']);
  expect(rewardBatchProblems([{role:'ctro',capability:'limits.view',after:'none'}],[]).map(p=>p.code)).toEqual(['locked']);
  expect(rewardLevelOptions('gr','limits.view')).toEqual(['full']);
  expect(rewardLevelOptions('ctro','limits.view')).toEqual(['full']);
  expect(rewardLevelOptions('ec','limits.view')).toEqual(['view','none']);
  expect(rewardLevelOptions('bu','limits.view')).toEqual(['none']);
 });
 it('sets the agreed defaults that match what the server already allows',()=>{
  const row=(capability:Parameters<typeof rewardDefaultLevel>[1])=>Object.fromEntries(rewardAccessRoles.map(role=>[role,rewardDefaultLevel(role,capability)]));
  // Board 60f1fdcd (migration 5600): Group Rewards, CTRO and HR Admin edit Salary Structures, Bonus Matrices and company PAT.
  expect(row('salary.view')).toEqual({bu:'none',bg:'none',proxy_bg:'none',gr:'full',ctro:'full',ec:'none',pbp:'none',hr_admin:'full',payroll:'none',er_contact:'none'});
  expect(row('bonus.view')).toEqual(row('salary.view'));expect(row('pat.manage')).toEqual(row('salary.view'));
  expect(row('senior.manage')).toEqual({bu:'none',bg:'none',proxy_bg:'none',gr:'full',ctro:'full',ec:'view',pbp:'none',hr_admin:'full',payroll:'none',er_contact:'none'});
  expect(row('restricted.view')).toEqual({bu:'none',bg:'none',proxy_bg:'none',gr:'step',ctro:'step',ec:'step',pbp:'none',hr_admin:'none',payroll:'none',er_contact:'none'});
  // Board 44c00a5d (8070): Group Rewards, CTRO and HR Admin always hold Full on every configuration, data and access row;
  // nobody else gains anything.
  for(const capability of ['access.manage','readiness.manage','eligibility.manage','approvalmatrix.view','rules.view','datacentre.view','data.check','snapshot.refresh','limits.view'] as const){
   for(const role of ['gr','ctro','hr_admin'] as const)expect(rewardDefaultLevel(role,capability)).toBe('full');
  }
  expect(rewardDefaultLevel('ec','access.manage')).toBe('none');expect(rewardDefaultLevel('pbp','rules.view')).toBe('view');expect(rewardDefaultLevel('ec','limits.view')).toBe('view');
  expect(row('plans.manage')).toEqual({bu:'none',bg:'none',proxy_bg:'none',gr:'full',ctro:'full',ec:'view',pbp:'none',hr_admin:'full',payroll:'none',er_contact:'none'});
  // PBP has no case decision in SQL (app.reward_role_native_capability), so the grid no longer claims View only.
  expect(rewardDefaultLevel('pbp','cases.decide')).toBe('none');
  expect(rewardDefaultLevel('proxy_bg','offcycle.decide')).toBe('step');
 });
 it('adds the Group ER contact with Data Centre › IR / ER cases only (boards 5932fc04 + 8144aa3b, migration 8410)',()=>{
  expect(rewardAccessRoles).toContain('er_contact');
  const row=Object.fromEntries(rewardAccessRoles.map(role=>[role,rewardDefaultLevel(role,'ercases.manage')]));
  expect(row).toEqual({bu:'none',bg:'none',proxy_bg:'none',gr:'full',ctro:'none',ec:'none',pbp:'none',hr_admin:'full',payroll:'none',er_contact:'full'});
  // Nothing else: the contact never sees pay, reviews, configuration or access.
  for(const capability of rewardPermissionCatalogue.map(r=>r.id))if(capability!=='ercases.manage')expect(rewardDefaultLevel('er_contact',capability),capability).toBe('none');
  expect(rewardCellLock('er_contact','ercases.manage')).toBe('alwaysFull');
  expect(rewardLevelOptions('er_contact','ercases.manage')).toEqual(['full']);
  expect(rewardLevelOptions('ctro','ercases.manage')).toEqual(['none']);
 });
 it('offers only the options that make sense for the row, never above the default',()=>{
  expect(rewardLevelOptions('gr','salary.view')).toEqual(['full']);
  expect(rewardLevelOptions('ctro','salary.view')).toEqual(['full']);
  expect(rewardLevelOptions('hr_admin','bonus.view')).toEqual(['full']);
  expect(rewardLevelOptions('hr_admin','pat.manage')).toEqual(['full']);
  expect(rewardLevelOptions('bu','review.view')).toEqual(['view','none']);
  expect(rewardLevelOptions('proxy_bg','offcycle.decide')).toEqual(['step','none']);
  expect(rewardLevelOptions('gr','plans.manage')).toEqual(['full']);
  expect(rewardLevelOptions('ec','plans.manage')).toEqual(['view','none']);
  expect(rewardLevelOptions('ec','restricted.view')).toEqual(['step','view']);
  expect(rewardLevelOptions('bu','salary.view')).toEqual(['none']);
  for(const row of rewardPermissionCatalogue)if(row.editable)for(const role of rewardAccessRoles)for(const level of rewardLevelOptions(role,row.id))expect(rewardLevelRank(level)).toBeLessThanOrEqual(rewardLevelRank(rewardDefaultLevel(role,row.id)));
 });
 it('locks the fixed rules and explains why',()=>{
  expect(rewardCellLock('gr','access.manage')).toBe('accessKeeper');
  expect(rewardCellLock('bu','own.never')).toBe('ownNever');expect(rolePermission('bu','own.never')).toBe('never');
  expect(rewardCellLock('ctro','route')).toBe('route');
  for(const role of ['bu','bg','gr','ctro','ec'] as const)expect(rewardCellLock(role,'review.decide')).toBe('approvalOrder');
  expect(rewardCellLock('proxy_bg','review.decide')).toBeNull();
  expect(rewardCellLock('hr_admin','review.view')).toBe('notApplicable');
  expect(en.rewardAccessPolicy.grid.locks.accessKeeper).toBe("Group Rewards keeps Rewards Access so it can't lock itself out.");
  // Board 44c00a5d: the three set-up roles are locked to Full, with the agreed tooltip.
  expect(rewardCellLock('ctro','access.manage')).toBe('alwaysFull');expect(rewardCellLock('hr_admin','datacentre.view')).toBe('alwaysFull');
  expect(rewardCellLock('gr','salary.view')).toBe('alwaysFull');expect(rewardCellLock('ec','plans.manage')).toBeNull();
  expect(rewardCellLock('gr','figures.edit')).toBeNull();
  expect(en.rewardAccessPolicy.grid.locks.alwaysFull).toBe('This role always has full rights');
 });
 it('names the scope type per role',()=>{
  expect(Object.fromEntries(rewardAccessRoles.map(role=>[role,rewardScopeLabel(role)]))).toEqual({bu:'assignedCompanies',bg:'assignedBusinessUnits',proxy_bg:'assignedBusinessUnits',gr:'wholeGroup',ctro:'wholeGroup',ec:'wholeGroup',pbp:'assignedCompaniesView',hr_admin:'none',payroll:'assignedCompanies',er_contact:'wholeGroup'});
 });
 it('refuses a whole batch with one bad cell: locked, wider than default, own role or duplicate',()=>{
  expect(rewardBatchProblems([{role:'bu',capability:'review.view',after:'none'},{role:'gr',capability:'access.manage',after:'none'}],[])).toEqual([{role:'gr',capability:'access.manage',code:'locked'}]);
  expect(rewardBatchProblems([{role:'ec',capability:'limits.view',after:'full'}],[])).toEqual([{role:'ec',capability:'limits.view',code:'option'}]);
  expect(rewardBatchProblems([{role:'ctro',capability:'figures.edit',after:'none'}],['ctro'])).toEqual([{role:'ctro',capability:'figures.edit',code:'held'}]);
  expect(rewardBatchProblems([{role:'ctro',capability:'bonus.view',after:'none'}],[])).toEqual([{role:'ctro',capability:'bonus.view',code:'locked'}]);
  expect(rewardBatchProblems([{role:'bu',capability:'own.never',after:'none'}],[])).toEqual([{role:'bu',capability:'own.never',code:'unknown'}]);
  expect(rewardBatchProblems([{role:'bu',capability:'review.view',after:'none'},{role:'bu',capability:'review.view',after:'view'}],[])[0].code).toBe('duplicate');
  // A locked cell may go back to its default (clearing an older saved setting that removed an approval step).
  expect(rewardBatchProblems([{role:'bu',capability:'review.decide',after:'step'}],[])).toEqual([]);
  expect(rewardBatchProblems([{role:'bu',capability:'review.decide',after:'none'}],[])).toEqual([{role:'bu',capability:'review.decide',code:'locked'}]);
 });
 it('stores only cells that differ from their default and compares versions cell by cell',()=>{
  const v1=applyRewardPermissionChanges({},[{role:'ec',capability:'plans.manage',after:'none'},{role:'bu',capability:'review.view',after:'view'}]);
  expect(v1).toEqual({'ec:plans.manage':'none'});
  const v2=applyRewardPermissionChanges(v1,[{role:'ec',capability:'plans.manage',after:'view'},{role:'ec',capability:'senior.manage',after:'none'}]);
  // The Executive Chairman's plan default is View only, so setting it back removes the cell; — on Senior is stored.
  expect(v2).toEqual({'ec:senior.manage':'none'});
  expect(compareRewardPermissionMatrices(v1,v2)).toEqual([{role:'ec',capability:'plans.manage',before:'none',after:'view'},{role:'ec',capability:'senior.manage',before:'view',after:'none'}]);
  expect(effectiveRewardLevel('ec','limits.view','full')).toBe('view');
  expect(rewardLockedOverrides({'bu:review.decide':'none','ec:plans.manage':'none'})).toEqual([{role:'bu',capability:'review.decide',level:'none'}]);
  // An older saved narrowing of an always-Full cell (removed by 8070) is reported as breaking the lock.
  expect(rewardLockedOverrides({'ctro:bonus.view':'none'})).toEqual([{role:'ctro',capability:'bonus.view',level:'none'}]);
 });
});

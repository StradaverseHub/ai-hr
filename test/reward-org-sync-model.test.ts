/** Board 3ce28eef — the pure parts of Organisation & route's organisation sync (packs/rewards/organisation-model.ts):
 * Business Unit heading groups in read order, the notice's counts in a fixed order, and when a named person needs
 * replacing. Fictional data only. */
import {describe,expect,it} from 'vitest';
import {rewardOrgChangeCounts,rewardOrgGroups,rewardOrgSeatAttention} from '../packs/rewards/organisation-model';

describe('3ce28eef organisation sync model',()=>{
 it('groups companies under their Business Unit in read order, a new Business Unit as a new heading',()=>{
  const rows=[{companyId:'c1',businessUnitId:'b1',businessUnit:'Fictional BU Alpha'},{companyId:'c2',businessUnitId:'b1',businessUnit:'Fictional BU Alpha'},
   {companyId:'c3',businessUnitId:'b2',businessUnit:'Fictional BU Beta'},{companyId:'c4',businessUnitId:null,businessUnit:null}];
  const groups=rewardOrgGroups(rows);
  expect(groups.map(g=>[g.businessUnit,g.companies.map(c=>c.companyId)])).toEqual([['Fictional BU Alpha',['c1','c2']],['Fictional BU Beta',['c3']],[null,['c4']]]);
  expect(rewardOrgGroups([])).toEqual([]);
 });
 it('counts changes in a fixed order and leaves zeros and junk out',()=>{
  expect(rewardOrgChangeCounts({not_listed:1,moved:1,new:1})).toEqual([{kind:'new',count:1},{kind:'moved',count:1},{kind:'not_listed',count:1}]);
  expect(rewardOrgChangeCounts({renamed:0,bu_renamed:2})).toEqual([{kind:'bu_renamed',count:2}]);
  expect(rewardOrgChangeCounts({new:Number.NaN,moved:-3})).toEqual([]);
 });
 it('asks for a replacement when the named person is no longer active or changed position',()=>{
  expect(rewardOrgSeatAttention(null)).toBeNull();
  expect(rewardOrgSeatAttention({active:true})).toBeNull();
  expect(rewardOrgSeatAttention({active:true,moved:false})).toBeNull();
  expect(rewardOrgSeatAttention({active:false,moved:true})).toBe('inactive');
  expect(rewardOrgSeatAttention({active:true,moved:true})).toBe('moved');
 });
});

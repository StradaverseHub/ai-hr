/** Board 27025296 — the Companies grid's pure rules, no database: PAT achievement % to 2 decimals (integer arithmetic on
 *  sen), ringgit and sen typed into a PAT cell, the save payload (a BU CEO sent once per Business Unit, unchanged cells
 *  dropped, a target of 0 saved as blank), the changed-cell count, the D05 PPCH readiness flag, and the six locales
 *  carrying the same grid keys. Independent hand-worked values. */
import {describe,expect,it} from 'vitest';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import {rewardFormatRinggit,rewardOrgGridChangedCells,rewardOrgGridPayload,rewardParseRinggit,rewardPatAchievement,type RewardOrgGridRow} from '../packs/rewards/organisation-model';
import {rewardReadinessChecks} from '../packs/rewards/readiness-model';

const row=(id:string,bu:string|null,extra:Partial<RewardOrgGridRow>={}):RewardOrgGridRow=>({companyId:id,businessUnitId:bu,
 bu:{employmentId:null,revision:null},bg:{employmentId:null,revision:null},targetCents:null,achievedCents:null,forecastCents:null,targetMonthsBp:20000,patRevision:0,
 structure:'standard',structureRevision:0,...extra});

describe('27025296 PAT achievement %',()=>{
 it('gives 2 decimals, rounded half away from zero, and nothing without a positive target',()=>{
  // 9,180,000.00 ÷ 8,500,000.00 = 1.08 exactly.
  expect(rewardPatAchievement(850_000_000,918_000_000)).toEqual({pct:'108.00%',met:true});
  // 8,106,450.00 ÷ 8,500,000.00 = 0.9537 exactly.
  expect(rewardPatAchievement(850_000_000,810_645_000)).toEqual({pct:'95.37%',met:false});
  // 1 ÷ 3 = 33.333…% and 2 ÷ 3 = 66.666…%; 1 ÷ 8 = 12.5% exactly; 1 ÷ 20000 = 0.005% rounds up, 1 ÷ 40000 = 0.0025% rounds down.
  expect(rewardPatAchievement(300,100)!.pct).toBe('33.33%');expect(rewardPatAchievement(300,200)!.pct).toBe('66.67%');
  expect(rewardPatAchievement(800,100)!.pct).toBe('12.50%');
  expect(rewardPatAchievement(20_000,1)!.pct).toBe('0.01%');expect(rewardPatAchievement(40_000,1)!.pct).toBe('0.00%');
  expect(rewardPatAchievement(1_000,-125)!.pct).toBe('-12.50%');expect(rewardPatAchievement(40_000,-1)!.pct).toBe('0.00%');
  expect(rewardPatAchievement(100,100)).toEqual({pct:'100.00%',met:true});
  // Large figures stay exact (no floating point): 99,999,999,999.99 ÷ 33,333,333,333.33.
  expect(rewardPatAchievement(3_333_333_333_333,9_999_999_999_999)!.pct).toBe('300.00%');
  expect(rewardPatAchievement(0,100)).toBeNull();expect(rewardPatAchievement(null,100)).toBeNull();expect(rewardPatAchievement(100,null)).toBeNull();
  expect(rewardPatAchievement(-100,100)).toBeNull();expect(rewardPatAchievement(100.5,100)).toBeNull();
 });
});

describe('27025296 ringgit and sen',()=>{
 it('parses an amount with at most 2 decimals into sen, blank as null, anything else as invalid',()=>{
  expect(rewardParseRinggit('12,000,000.00')).toBe(1_200_000_000);
  expect(rewardParseRinggit(' 8500000 ')).toBe(850_000_000);
  expect(rewardParseRinggit('8106450.5')).toBe(810_645_050);
  expect(rewardParseRinggit('0.07')).toBe(7);expect(rewardParseRinggit('-1.25')).toBe(-125);
  expect(rewardParseRinggit('')).toBeNull();expect(rewardParseRinggit('   ')).toBeNull();expect(rewardParseRinggit(null)).toBeNull();
  for(const bad of ['1.234','abc','1e6','RM100','12.','.5','12345678901234'])expect(rewardParseRinggit(bad),bad).toBe('invalid');
 });
 it('formats sen as ringgit with thousands separators and 2 decimals',()=>{
  expect(rewardFormatRinggit(1_200_000_000)).toBe('12,000,000.00');expect(rewardFormatRinggit(810_645_050)).toBe('8,106,450.50');
  expect(rewardFormatRinggit(7)).toBe('0.07');expect(rewardFormatRinggit(-125)).toBe('-1.25');expect(rewardFormatRinggit(0)).toBe('0.00');
  expect(rewardFormatRinggit(null)).toBe('');
  for(const cents of [1,99,100,123_456_789,999_999_999_999_99])expect(rewardParseRinggit(rewardFormatRinggit(cents))).toBe(cents);
 });
});

describe('27025296 the save payload',()=>{
 const rows=[row('c1','u1',{bu:{employmentId:'e1',revision:'111'},bg:{employmentId:'g1',revision:'222'},targetCents:100,achievedCents:90,patRevision:3}),
  row('c2','u1',{bg:{employmentId:'g1',revision:'222'},structureRevision:2}),row('c3',null)];
 it('sends a BU CEO once per Business Unit, drops unchanged cells and saves a target of 0 as blank',()=>{
  const p=rewardOrgGridPayload(rows,{c1:{bu:'e2',bg:'g2',target:100},c2:{bg:'g2',structure:'branch'},c3:{bg:'x',target:0,achieved:5}});
  expect(p.seats).toEqual([{seat:'bu',scopeId:'c1',employmentId:'e2',expected:'111'},{seat:'bg',scopeId:'u1',employmentId:'g2',expected:'222'}]);
  expect(p.structures).toEqual([{companyId:'c2',structure:'branch',expectedRevision:2}]);
  expect(p.pat).toEqual([{companyId:'c3',expectedRevision:0,targetCents:null,achievedCents:5,forecastCents:null,targetMonthsBp:20000}]);
  expect(p.count).toBe(4);
  // The grid counts the BU CEO on both rows of its Business Unit; the company with no Business Unit has no BU CEO.
  expect(rewardOrgGridChangedCells(rows,{c1:{bu:'e2',bg:'g2',target:100},c2:{bg:'g2',structure:'branch'},c3:{bg:'x',target:0,achieved:5}})).toBe(6);
 });
 it('clears a seat as null and sends nothing when every edit is back to its saved value',()=>{
  expect(rewardOrgGridPayload(rows,{c1:{bu:null}}).seats).toEqual([{seat:'bu',scopeId:'c1',employmentId:null,expected:'111'}]);
  const none=rewardOrgGridPayload(rows,{c1:{bu:'e1',target:100,achieved:90},c2:{structure:'standard'}});
  expect(none).toEqual({seats:[],structures:[],pat:[],count:0});
  expect(rewardOrgGridChangedCells(rows,{c1:{bu:'e1',target:100,achieved:90},c2:{structure:'standard'}})).toBe(0);
 });
});

describe('27025296 Cycle readiness D05',()=>{
 it('flags PPCH companies missing the YER Branch upload or branch ratings, with or without a review',()=>{
  // No PPCH review and no PPCH company: not applicable.
  expect(rewardReadinessChecks({branchCompanies:0,d05:0,d05Total:0,ppch:0,ppchMissing:0},2026).D05.status).toBe('na');
  // A PPCH company with no review yet, its YER Branch rows missing.
  expect(rewardReadinessChecks({branchCompanies:1,d05:0,d05Total:0,ppch:1,ppchMissing:1},2026).D05)
   .toEqual({status:'issue',count:1,messages:[{key:'D05.ppchMissing',values:{count:1}}]});
  // Together with staff missing a branch on a PPCH review.
  const both=rewardReadinessChecks({branchCompanies:2,d05:3,d05Total:10,ppch:2,ppchMissing:1},2026).D05;
  expect(both.status).toBe('issue');expect(both.count).toBe(4);expect(both.total).toBe(10);
  expect(both.messages).toEqual([{key:'D05.issueOf',values:{count:3,total:10}},{key:'D05.ppchMissing',values:{count:1}}]);
  // Everything present: unchanged.
  expect(rewardReadinessChecks({branchCompanies:1,d05:0,d05Total:10,ppch:1,ppchMissing:0},2026).D05).toEqual({status:'ok',count:0,total:10,messages:[{key:'D05.okOf',values:{total:10}}]});
 });
});

describe('27025296 locales',()=>{
 const keys=(o:unknown,prefix=''):string[]=>o&&typeof o==='object'?Object.entries(o as Record<string,unknown>).flatMap(([k,v])=>keys(v,`${prefix}${k}.`)):[prefix.slice(0,-1)];
 it('carries the same grid, error and readiness keys in all six locales',()=>{
  const pick=(m:typeof en)=>[...keys(m.rewardOrganisation.grid),...keys(m.rewardOrganisation.errors),...keys(m.rewardOrganisation.structure),...keys(m.rewardReadiness.checks.D05)].sort();
  const base=pick(en);
  expect(base).toEqual(expect.arrayContaining(['title','count','save','confirmTitle','targetMissing','multiplierFixed','structure','self','standard','branch','ppchMissing']));
  for(const [name,m] of Object.entries({ms,zh,ta,th,vi}))expect(pick(m as typeof en),name).toEqual(base);
  expect(en.rewardOrganisation.tableNote).not.toMatch(/PBP/);
 });
});

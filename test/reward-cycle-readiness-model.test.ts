/** Board 343ae9cf — the Cycle readiness catalogue and live-check mapping (packs/rewards/readiness-model.ts), no database.
 * Proves: the catalogue is exactly v42's 34 rows in its seven sections, the English messages carry the same words, every
 * item has an interim "Where" address that is a real page (or none, where v42 shows plain text), every live check maps
 * facts to the right status against independently written expectations, a missing fact is "Manual check", and the
 * summary and filters behave as v42 rdSummary and cfgReady. */
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {describe,expect,it} from 'vitest';
import {REWARD_READINESS_CODES,REWARD_READINESS_ITEMS,REWARD_READINESS_LIVE,REWARD_READINESS_PEOPLE,REWARD_READINESS_SECTIONS,REWARD_READINESS_TOTAL,
 REWARD_READINESS_WHERE_INTERIM,REWARD_READINESS_WHERE_LABELS,rewardReadinessChecks,rewardReadinessFilter,rewardReadinessShows,rewardReadinessSummary,rewardReadinessTask,
 type RewardReadinessFacts} from '../packs/rewards/readiness-model';
import {REWARD_COMPANY_CHECKS,REWARD_COMPANY_CHECK_PAGES,rewardCompanyOpenable,rewardCompanyRows,rewardCompanyRowsShown,rewardCompanyStatus} from '../packs/rewards/readiness-model';
import {REWARD_COMPANY_NO_REVIEW_CHECKS,REWARD_COMPANY_NO_REVIEW_PAGE,REWARD_COMPANY_STATUSES,rewardCompanyRowKey,rewardReadinessDue,rewardReadinessOverdue,rewardReadinessRatingsYear,
 rewardReadinessWeeks,type RewardReadinessCheck} from '../packs/rewards/readiness-model';
import {createTranslator} from 'next-intl';
import enMessages from '../messages/en.json';

const root=join(__dirname,'..');
const messages=(locale:string)=>JSON.parse(readFileSync(join(root,'messages',`${locale}.json`),'utf8')).rewardReadiness;
const clean:RewardReadinessFacts={c01Bad:0,c01Payroll:'2027-01-25',c02Bad:0,c02CaseDue:'2026-12-10',c04Reviews:0,c04MissingRoles:[],c04Users:11,d01:0,o02:0,o04Named:2,o04Inactive:0,
 d02:0,d03:0,d04:3,d04Late:0,d04Due:'2026-11-30',d05:0,d06:0,d07:0,m01:0,m05:0,b02:0,b06:0,e01:0,e02:0,g01:0};

describe('343ae9cf Cycle readiness catalogue',()=>{
 it('is the v42 catalogue: 34 items, seven sections in order, v42 codes and section sizes',()=>{
  expect(REWARD_READINESS_TOTAL).toBe(34);
  expect(REWARD_READINESS_SECTIONS.map(s=>[s.key,s.label,s.timing])).toEqual([
   ['cal','Calendar, governance and access','T-8 to T-6 weeks'],['org','Organisation','T-6 weeks'],['data','Employee data','T-6 to T-3 weeks'],
   ['mx','Salary structure and matrices','T-5 to T-3 weeks'],['bud','Budgets and limits','T-4 to T-2 weeks'],['elig','Eligibility rules','T-4 weeks'],['go','Dry run and go-live','T-2 to T-0']]);
  expect(REWARD_READINESS_CODES.join(' ')).toBe('C01 C02 C03 C04 C05 O01 O02 O03 O04 O05 D01 D02 D03 D04 D05 D06 D07 M01 M02 M03 M04 M05 B01 B02 B03 B04 B05 B06 E01 E02 G01 G02 G03 G04');
  expect(REWARD_READINESS_SECTIONS.map(s=>REWARD_READINESS_ITEMS.filter(i=>i.section===s.key).length)).toEqual([5,5,7,5,6,2,4]);
  expect(new Set(REWARD_READINESS_CODES).size).toBe(34);
  expect(REWARD_READINESS_LIVE.join(' ')).toBe('C01 C02 C04 O02 O04 D01 D02 D03 D04 D05 D06 D07 M01 M05 B02 B06 E01 E02 G01');
  // Spot rows copied word for word from v42 RD_ITEMS.
  expect(REWARD_READINESS_ITEMS.find(i=>i.code==='B02')).toEqual({code:'B02',section:'bud',task:'Enter PAT target and achieved for every company',where:'route',
   doneWhen:'9+3 PAT entered; achievement % checked against Finance.',doer:'analyst',checker:'financeLead',timing:'T-3 wks'});
  expect(REWARD_READINESS_ITEMS.find(i=>i.code==='G04')?.timing).toBe('T-0');
  expect(rewardReadinessTask('D03',2026)).toBe('Load 2026 talent and performance ratings');
  expect(REWARD_READINESS_PEOPLE.financeLead).toBe('Finance · P&R lead');
  expect(REWARD_READINESS_WHERE_LABELS.briefing).toBe('Email · briefing');
 });
 it('has the same English words in messages/en.json and a full translation in every locale',()=>{
  const en=messages('en');
  for(const item of REWARD_READINESS_ITEMS){
   expect(en.items[item.code],item.code).toEqual({task:item.task,doneWhen:item.doneWhen});
   expect(typeof en.people[item.doer]).toBe('string');expect(typeof en.people[item.checker]).toBe('string');
  }
  for(const s of REWARD_READINESS_SECTIONS){expect(en.sections[s.key]).toBe(s.label);expect(en.timings[s.key]).toBe(s.timing);}
  expect(en.where).toEqual(REWARD_READINESS_WHERE_LABELS);expect(en.people).toEqual(REWARD_READINESS_PEOPLE);
  expect(en.title).toBe('Cycle readiness');
  expect(en.tiles.liveIssuesBad).toBe('Reward Desk found gaps in the data');expect(en.tiles.liveIssuesGood).toBe('Everything Reward Desk can check is in place');
  const keys=(value:unknown,prefix=''):string[]=>Object.entries(value as Record<string,unknown>).flatMap(([k,v])=>v&&typeof v==='object'?keys(v,prefix+k+'.'):[prefix+k]);
  for(const locale of ['ms','zh','ta','th','vi']){
   const other=messages(locale);expect(keys(other).sort(),locale).toEqual(keys(en).sort());
   expect(other.items.C01.task,locale).not.toBe(en.items.C01.task);
  }
 });
 it('links every item to a page that exists today, or to nothing where v42 shows plain text',()=>{
  expect(Object.keys(REWARD_READINESS_WHERE_INTERIM).sort()).toEqual([...REWARD_READINESS_CODES].sort());
  for(const [code,href] of Object.entries(REWARD_READINESS_WHERE_INTERIM)){
   const item=REWARD_READINESS_ITEMS.find(i=>i.code===code)!;
   if(href===null){expect(['payroll','briefing']).toContain(item.where);continue;}
   expect(existsSync(join(root,'app',href.split(/[?#]/)[0],'page.tsx')),`${code} ${href}`).toBe(true);
  }
  // Stages 2-5: each item opens its v42 page.
  expect(REWARD_READINESS_WHERE_INTERIM.C01).toBe('/admin/rewards/organisation');expect(REWARD_READINESS_WHERE_INTERIM.E01).toBe('/admin/rewards/eligibility');
  expect(REWARD_READINESS_WHERE_INTERIM.B06).toBe('/admin/rewards/exemptions');expect(REWARD_READINESS_WHERE_INTERIM.D07).toBe('/admin/rewards/data-centre?tab=check');
 });
});

describe('343ae9cf live checks',()=>{
 it('reads every check as Manual check without facts',()=>{
  const checks=rewardReadinessChecks(null,2026);
  expect(Object.keys(checks).sort()).toEqual([...REWARD_READINESS_LIVE].sort());
  expect(Object.values(checks).every(c=>c.status==='manual'&&c.messages.length===0)).toBe(true);
  const partial=rewardReadinessChecks({d02:3},2026);
  expect(partial.D02).toEqual({status:'issue',count:3,messages:[{key:'D02.issue',values:{count:3}}]});
  expect(partial.B02.status).toBe('manual');
 });
 it('reads clean facts as every check in place, with v42 wording keys',()=>{
  const checks=rewardReadinessChecks(clean,2026);
  expect(Object.values(checks).every(c=>c.status==='ok')).toBe(true);
  expect(checks.C01.messages).toEqual([{key:'C01.ok',values:{date:'2027-01-25'}}]);
  expect(checks.C02.messages).toEqual([{key:'C02.ok',values:{date:'2026-12-10'}}]);
  expect(checks.C04.messages).toEqual([{key:'C04.ok',values:{count:11}}]);
  expect(checks.O04.messages).toEqual([{key:'O04.ok',values:{count:2}}]);
  expect(checks.D07.messages).toEqual([{key:'noIssues'}]);
  expect(checks.E01.messages).toEqual([{key:'E01.ok'}]);expect(checks.E02.messages).toEqual([{key:'E02.ok'}]);
 });
 it('turns each fact with a gap into its issue, one check at a time',()=>{
  const cases:[keyof RewardReadinessFacts,string][]=[['c01Bad','C01'],['c02Bad','C02'],['c04Reviews','C04'],['o02','O02'],['o04Inactive','O04'],['d02','D02'],['d03','D03'],['d05','D05'],
   ['d06','D06'],['d07','D07'],['m01','M01'],['m05','M05'],['b02','B02'],['b06','B06'],['e01','E01'],['e02','E02'],['g01','G01'],['d01','D01']];
  expect(cases).toHaveLength(18);
  for(const [fact,code] of cases){
   const checks=rewardReadinessChecks({...clean,[fact]:4},2026);
   const issues=Object.entries(checks).filter(([,c])=>c.status==='issue').map(([k])=>k);
   expect(issues,fact).toEqual([code]);
   expect(checks[code as keyof typeof checks].count,fact).toBe(4);
   expect(checks[code as keyof typeof checks].messages[0].key,fact).toBe(`${code}.issue`);
  }
  // 5932fc04: D04 counts the year's IR / ER cases; one recorded after the PIP / ER decision date is the issue.
  expect(rewardReadinessChecks(clean,2026).D04).toEqual({status:'ok',count:0,total:3,messages:[{key:'D04.ok',values:{count:3,year:2026}}]});
  expect(rewardReadinessChecks({...clean,d04:0},2026).D04.status).toBe('ok');
  const late=rewardReadinessChecks({...clean,d04Late:2},2026);
  expect(Object.entries(late).filter(([,c])=>c.status==='issue').map(([k])=>k)).toEqual(['D04']);
  expect(late.D04).toEqual({status:'issue',count:2,total:3,messages:[{key:'D04.late',values:{count:2,total:3,date:'2026-11-30'}}]});
  expect(rewardReadinessChecks({...clean,d03:2},2027).D03.messages).toEqual([{key:'D03.issue',values:{count:2,year:2027}}]);
  // C04 names the whole-group roles nobody active holds, beside the reviews without a CEO user.
  const roles=rewardReadinessChecks({...clean,c04Reviews:2,c04MissingRoles:['ctro','ec']},2026).C04;
  expect(roles).toEqual({status:'issue',count:4,messages:[{key:'C04.issue',values:{count:2}},{key:'C04.roles',values:{roles:'ctro,ec'}}]});
  expect(rewardReadinessChecks({...clean,c04MissingRoles:['gr']},2026).C04.messages).toEqual([{key:'C04.roles',values:{roles:'gr'}}]);
 });
 it('summarises and filters as v42 rdSummary and cfgReady',()=>{
  const checks=rewardReadinessChecks({...clean,d02:1,b02:2},2026);
  const signed=new Set(['C01','D02','X99']);
  expect(rewardReadinessSummary(signed,checks)).toEqual({total:34,signedOff:2,open:32,liveIssues:2});
  expect(rewardReadinessShows('all','C03',signed,checks)).toBe(true);
  expect(rewardReadinessShows('issues','B02',signed,checks)).toBe(true);expect(rewardReadinessShows('issues','C03',signed,checks)).toBe(false);
  expect(rewardReadinessShows('open','C01',signed,checks)).toBe(false);expect(rewardReadinessShows('open','C03',signed,checks)).toBe(true);
  expect(rewardReadinessShows('done','D02',signed,checks)).toBe(true);expect(rewardReadinessShows('done','B02',signed,checks)).toBe(false);
  expect(rewardReadinessFilter('issues')).toBe('issues');expect(rewardReadinessFilter('nope')).toBe('all');expect(rewardReadinessFilter(undefined)).toBe('all');
 });
});

/* Boards 3d3b46d4 + 7662ab33 — the Companies tab model (pure). */
describe('3d3b46d4 Companies model',()=>{
 const row=(over:Record<string,unknown>={})=>({unitId:'u1',companyId:'c1',company:'Fictional Alpha Sdn Bhd',businessUnitCode:'CHCE',businessUnitName:'Fictional Construction',planType:'standard',
  snapshotDate:'2026-09-30',opened:false,openedAt:null,openedByName:null,openReason:null,failing:[],missingRoles:[],dataBlockers:0,canOpen:true,...over});
 it('has the nine checks in the approved order, each with a real page to fix it and English words',()=>{
  expect([...REWARD_COMPANY_CHECKS]).toEqual(['pat','salaryStructure','bonusMatrix','companyCeo','buCeo','pbp','approvalRoles','dataCertified','dataBlockers']);
  for(const check of REWARD_COMPANY_CHECKS){
   const path=REWARD_COMPANY_CHECK_PAGES[check].split('?')[0];
   expect(existsSync(join('app',path,'page.tsx')),`${check} → ${path}`).toBe(true);
   expect(typeof (enMessages.rewardReadiness.companies.checks as Record<string,string>)[check]).toBe('string');
   expect(typeof (enMessages.rewardReadiness.companies.missing as Record<string,string>)[check]).toBe('string');
  }
 });
 it('is Opened when opened, else Ready only when no check fails, and opens only what the viewer configures',()=>{
  expect(rewardCompanyStatus(row())).toBe('ready');
  expect(rewardCompanyStatus(row({failing:['pat']}))).toBe('notReady');
  expect(rewardCompanyStatus(row({opened:true,failing:['pat']}))).toBe('opened');
  expect([rewardCompanyOpenable(row()),rewardCompanyOpenable(row({opened:true})),rewardCompanyOpenable(row({canOpen:false}))]).toEqual([true,false,false]);
 });
 it('filters by Business Unit code, status and company name at once',()=>{
  const rows=rewardCompanyRows([row(),row({unitId:'u2',company:'Fictional Beta Bhd',businessUnitCode:'CHGB',failing:['companyCeo']}),row({unitId:'u3',company:'Fictional Gamma',opened:true})]);
  expect(rewardCompanyRowsShown(rows,{}).map(r=>r.unitId)).toEqual(['u1','u2','u3']);
  expect(rewardCompanyRowsShown(rows,{businessUnit:'CHCE'}).map(r=>r.unitId)).toEqual(['u1','u3']);
  expect(rewardCompanyRowsShown(rows,{status:'notReady'}).map(r=>r.unitId)).toEqual(['u2']);
  expect(rewardCompanyRowsShown(rows,{status:'opened',businessUnit:'CHCE'}).map(r=>r.unitId)).toEqual(['u3']);
  expect(rewardCompanyRowsShown(rows,{query:' beta '}).map(r=>r.unitId)).toEqual(['u2']);
 });
 it('drops unknown check codes and malformed rows from the database read',()=>{
  expect(rewardCompanyRows([row({failing:['pat','unknown'],dataBlockers:'3'}),{unitId:1},null])).toEqual([{...row({failing:['pat'],dataBlockers:3})}]);
  expect(rewardCompanyRows(null)).toEqual([]);
 });
});

/* Board c0d8f827 — every result says what it counted, "Not applicable" where nothing applies, the ratings year from
 * Eligibility & dates, real dates beside the weeks, and companies without a review. */
describe('c0d8f827 counted checks',()=>{
 const totals:RewardReadinessFacts={...clean,c01Total:52,c01Early:0,c02Total:52,c04Total:12,o02Total:52,d02Total:1210,d03Total:1210,d05Total:40,branchCompanies:2,d06Total:3,d07Total:1210,
  m01Total:9,m05Total:4,b02Total:52,b06Total:1,e01Total:12,e02Total:12,g01Total:12,companies:52,reviewedCompanies:12};
 const t=createTranslator({locale:'en',messages:enMessages,namespace:'rewardReadiness'});
 const text=(check:RewardReadinessCheck)=>check.messages.map(m=>t(`checks.${m.key}` as 'checks.noIssues',m.values as Record<string,string>)).join(' · ');
 it('says "x of n" on an issue and "n of n" when in place, with the staff checks naming how many companies they covered',()=>{
  const ok=rewardReadinessChecks(totals,2026);
  expect(Object.values(ok).every(c=>c.status==='ok')).toBe(true);
  expect(ok.B02).toEqual({status:'ok',count:0,total:52,messages:[{key:'B02.okOf',values:{total:52}}]});
  expect(text(ok.B02)).toBe('52 of 52 companies have PAT target and achieved');
  expect(text(ok.D03)).toBe('1,210 of 1,210 eligible people have both 2026 ratings · checked in 12 of 52 companies – the rest once their reviews are created');
  // The coverage note is on staff checks only (they read each review's own staff list).
  expect(ok.B02.messages.some(m=>m.key==='coverage')).toBe(false);expect(ok.M01.messages.at(-1)).toEqual({key:'coverage',values:{reviewed:12,companies:52}});
  const bad=rewardReadinessChecks({...totals,d03:6,b02:3},2026);
  expect(bad.D03).toEqual({status:'issue',count:6,total:1210,messages:[{key:'D03.issueOf',values:{count:6,total:1210,year:2026}},{key:'coverage',values:{reviewed:12,companies:52}}]});
  expect(text(bad.D03)).toBe('6 of 1,210 eligible people are without a 2026 talent or performance rating · checked in 12 of 52 companies – the rest once their reviews are created');
  expect(text(bad.B02)).toBe('3 of 52 companies are without PAT target and achieved');
  // Every company reviewed: no coverage note.
  expect(rewardReadinessChecks({...totals,reviewedCompanies:52},2026).D03.messages).toEqual([{key:'D03.okOf',values:{total:1210,year:2026}}]);
 });
 it('is Not applicable (grey, neither ok nor an issue) where there is nothing to count, and the summary ignores it',()=>{
  const none=rewardReadinessChecks({...totals,d05Total:0,m05Total:0,branchCompanies:0,b06Total:0,d06Total:0,g01Total:0,m01Total:0},2026);
  expect(none.D05).toEqual({status:'na',count:0,total:0,messages:[{key:'D05.na'},{key:'coverage',values:{reviewed:12,companies:52}}]});
  expect(text(none.M05)).toBe('Not applicable – no PPCH companies in this cycle');
  expect([none.B06.messages[0].key,none.D06.messages[0].key,none.G01.messages[0].key,none.M01.messages[0].key]).toEqual(['B06.na','D06.na','G01.na','na']);
  expect(rewardReadinessSummary(new Set(),none)).toEqual({total:34,signedOff:0,open:34,liveIssues:0});
  expect(rewardReadinessShows('issues','D05',new Set(),none)).toBe(false);
  // No PPCH company: D05/M05 are not applicable even if the denominators were read from elsewhere.
  expect(rewardReadinessChecks({...totals,branchCompanies:0,d05:0,m05:0},2026).M05.status).toBe('na');
  // A PPCH company with nothing missing is in place, not "Not applicable".
  expect(rewardReadinessChecks(totals,2026).M05.status).toBe('ok');
  // No review created yet: the review-level checks are not applicable, the company-level ones still count.
  const empty=rewardReadinessChecks({...totals,c04Total:0,e01Total:0,e02Total:0,reviewedCompanies:0,d03Total:0,b02:52},2026);
  expect([empty.C04.status,empty.E01.status,empty.D03.status,empty.B02.status]).toEqual(['na','na','na','issue']);
  expect(text(empty.D03)).toBe('Not applicable – nothing to check yet · checked in 0 of 52 companies – the rest once their reviews are created');
 });
 it('flags a Company CEO due date on or before the window opening date beside the route order',()=>{
  const early=rewardReadinessChecks({...totals,c01Early:2,c01Window:'2026-08-20'},2026).C01;
  expect(early).toEqual({status:'issue',count:2,total:52,messages:[{key:'C01.early',values:{count:2,date:'2026-08-20'}}]});
  const both=rewardReadinessChecks({...totals,c01Bad:1,c01Early:2,c01Window:'2026-08-20'},2026).C01;
  expect(both.messages.map(m=>m.key)).toEqual(['C01.issueOf','C01.early']);expect(both.count).toBe(3);
  expect(t('checks.C01.early',{count:2,date:'20 Aug'})).toBe('2 companies have their Company CEO due date on or before the window opens (20 Aug)');
 });
 it('every key a check can produce is an English message',()=>{
  const sets:Partial<RewardReadinessFacts>[]=[clean,totals,{...totals,c01Bad:1,c01Early:1,c02Bad:1,c04Reviews:1,c04MissingRoles:['gr'],o02:1,o04Inactive:1,d02:1,d03:1,d05:1,d06:1,d07:1,m01:1,m05:1,b02:1,b06:1,e01:1,e02:1,g01:1},
   {...totals,d05Total:0,m05Total:0,branchCompanies:0,b06Total:0,d06Total:0,g01Total:0,m01Total:0,c01Total:0,c02Total:0,c04Total:0,o02Total:0,d02Total:0,d03Total:0,d07Total:0,b02Total:0,e01Total:0,e02Total:0},
   {...clean,c01Bad:1,c02Bad:1,c04Reviews:1,o02:1,d02:1,d03:1,d05:1,d06:1,d07:1,m01:1,m05:1,b02:1,b06:1,e01:1,e02:1,g01:1}];
  const checks=enMessages.rewardReadiness.checks as Record<string,unknown>;
  const has=(key:string)=>typeof key.split('.').reduce<unknown>((n,k)=>(n as Record<string,unknown>|undefined)?.[k],checks)==='string';
  const keys=new Set(sets.flatMap(f=>Object.values(rewardReadinessChecks(f,2026)).flatMap(c=>c.messages.map(m=>m.key))));
  expect(keys.size).toBeGreaterThan(40);
  for(const key of keys)expect(has(key),key).toBe(true);
 });
});

describe('c0d8f827 ratings year and dates',()=>{
 it('names the ratings year from the performance year in Eligibility & dates, else the reward year',()=>{
  expect(rewardReadinessRatingsYear('2026-12-31',2026)).toBe(2026);
  expect(rewardReadinessRatingsYear('2025-12-31',2026)).toBe(2025);
  expect(rewardReadinessRatingsYear(null,2026)).toBe(2026);expect(rewardReadinessRatingsYear('2026-13-40',2027)).toBe(2027);
  expect(rewardReadinessTask('D03',rewardReadinessRatingsYear(null,2026))).toBe('Load 2026 talent and performance ratings');
 });
 it('counts each item\'s weeks back from the window opening date (T-0 is the day it opens)',()=>{
  expect(['T-8 wks','T-1 wk','T-0','T-6 to T-3 weeks',''].map(rewardReadinessWeeks)).toEqual([8,1,0,null,null]);
  // Every catalogue timing is a single week count.
  for(const item of REWARD_READINESS_ITEMS)expect(rewardReadinessWeeks(item.timing),item.code).not.toBeNull();
  expect(rewardReadinessDue('T-6 wks','2026-08-20')).toBe('2026-07-09');
  expect(rewardReadinessDue('T-0','2026-08-20')).toBe('2026-08-20');
  expect(rewardReadinessDue('T-2 wks','2026-01-05')).toBe('2025-12-22');
  expect([rewardReadinessDue('T-6 wks',null),rewardReadinessDue('T-6 wks','not a date'),rewardReadinessDue('T-6 to T-3 weeks','2026-08-20')]).toEqual([null,null,null]);
 });
 it('is overdue only before today and not signed off',()=>{
  expect(rewardReadinessOverdue('2026-12-03','2026-12-04',false)).toBe(true);
  expect(rewardReadinessOverdue('2026-12-04','2026-12-04',false)).toBe(false);
  expect(rewardReadinessOverdue('2026-12-05','2026-12-04',false)).toBe(false);
  expect(rewardReadinessOverdue('2026-12-03','2026-12-04',true)).toBe(false);
  expect(rewardReadinessOverdue(null,'2026-12-04',false)).toBe(false);
 });
});

describe('c0d8f827 companies without a review',()=>{
 const row=(over:Record<string,unknown>={})=>({unitId:null,companyId:'c9',company:'Fictional Delta Bhd',businessUnitCode:'CHGB',businessUnitName:'Fictional Group',planType:'standard',
  snapshotDate:null,opened:false,openedAt:null,openedByName:null,openReason:null,failing:['pat'],missingRoles:[],dataBlockers:0,canOpen:false,...over});
 it('reads a null review as "Review not created", never openable, with only the checks that need no review',()=>{
  const [r]=rewardCompanyRows([row()]);
  expect(r.unitId).toBeNull();
  expect(rewardCompanyStatus(r)).toBe('noReview');expect(rewardCompanyStatus({...r,failing:[]})).toBe('noReview');
  expect(rewardCompanyOpenable({...r,canOpen:true})).toBe(false);
  expect([...REWARD_COMPANY_STATUSES]).toEqual(['noReview','notReady','ready','opened']);
  expect([...REWARD_COMPANY_NO_REVIEW_CHECKS]).toEqual(['pat','salaryStructure','bonusMatrix','companyCeo','buCeo','pbp']);
  expect(existsSync(join('app',REWARD_COMPANY_NO_REVIEW_PAGE,'page.tsx'))).toBe(true);
  expect(enMessages.rewardReadiness.companies.status.noReview).toBe('Review not created');
  expect(rewardCompanyRowsShown(rewardCompanyRows([row(),row({unitId:'u1',companyId:'c1',failing:[]})]),{status:'noReview'}).map(x=>x.companyId)).toEqual(['c9']);
 });
 it('keys a row by its review, or by its company when there is none',()=>{
  const [a,b]=rewardCompanyRows([row(),row({unitId:'u1',companyId:'c1'})]);
  expect([rewardCompanyRowKey(a),rewardCompanyRowKey(b)]).not.toContain(undefined);
  expect(rewardCompanyRowKey(a)).not.toBe(rewardCompanyRowKey(b));
  expect(rewardCompanyRowKey(b)).toBe('u1');
 });
});

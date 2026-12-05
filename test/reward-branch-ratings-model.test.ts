/** Boards 36a2e10b + a40dcebd — the pure half of the Branch performance rating table and Data Centre's YER Branch
 * (packs/rewards/branch-ratings-model.ts). The engine prices a branch-factor review from the table: each person's factor
 * is the branch factors row of their Data Centre segment at their YER Branch's rating; a UA rating means nil; a person
 * whose YER Branch has no rating (or who has no YER Branch or segment) is nil and blocks (PPCH-01). The stored entries
 * are never changed. Uploads are classified with the plan's reasons. Fictional values only. */
import {describe,expect,it} from 'vitest';
import {calculateRewards} from '../packs/rewards/engine';
import {defaultPolicy,emptyFacts,emptyRecommendation,type RewardEntry,type RewardPolicy} from '../packs/rewards/model';
import {BRANCH_RATING_TEMPLATE_HEADERS,YER_BRANCH_TEMPLATE_HEADERS,branchFactorText,canonicalSegment,classifyBranchRatingUpload,classifyYerUpload,withBranchTable,yerUploadCodes,
 type RewardBranchFacts} from '../packs/rewards/branch-ratings-model';

const entry=(id:string,branch='Old review branch',segment='Non-exec'):RewardEntry=>({id,source:{employmentId:id,personId:'person-'+id,compensationId:'comp-'+id,gradeId:null,employeeCode:id,
 name:'Fictional '+id,grade:'21',basicCents:500000,currency:'MYR',payMode:'monthly',hiredOn:'2020-01-01',confirmedOn:'2020-04-01',notice:false,lastPayChange:null,confirmationPayChange:false,
 performanceReviewId:null,performanceRating:null},facts:{...emptyFacts(),talent:'STAR',performance:'ME',reviewed:true,branch,segment},recommendation:emptyRecommendation()} as RewardEntry);
const policy=():RewardPolicy=>({...defaultPolicy(2026),patActual:100000,patTarget:100000,multiplierBp:10000,bonusStructure:'branch' as const,ranges:{'21':[300000,500000,700000] as [number,number,number]},
 branchRatings:{'Old review branch':'OU' as const},branchFactors:{Sales:[4000,8000,10000,12000,14000],'Non-sales':[4000,9000,10000,11000,12000],'Non-exec':[4000,9000,10000,11000,12000]}});
const facts:RewardBranchFacts={year:2026,ratings:{KLG:'AE',BTW:'UA'},names:{KLG:'Klang',BTW:'Butterworth',IPH:'Ipoh'},
 people:{a:['KLG','Sales'],b:['BTW','Non-sales'],c:['IPH','Sales'],d:['KLG','']}};

describe('36a2e10b withBranchTable: the table and Data Centre price the review',()=>{
 it('reads each rating from the table and each YER Branch and segment from Data Centre; UA is nil; no rating or segment blocks',()=>{
  const entries=['a','b','c','d','e'].map(id=>entry(id));
  const before=JSON.stringify(entries);
  const priced=withBranchTable(policy(),entries,facts);
  expect(JSON.stringify(entries),'the stored entries are never changed').toBe(before);
  expect(priced.policy.branchRatings).toEqual({KLG:'AE',BTW:'UA'});
  expect(priced.policy.branchFactors.Sales).toEqual([0,8000,10000,12000,14000]);
  expect(priced.entries.map(e=>[e.facts.branch,e.facts.segment])).toEqual([['KLG','Sales'],['BTW','Non-sales'],['IPH','Sales'],['KLG',''],['','']]);
  const result=calculateRewards(priced.entries,priced.policy);
  const rows=priced.entries.map(e=>result.rows.find(r=>r.id===e.id)!);
  expect(rows.every(Boolean)).toBe(true);
  // KLG is AE: the Sales factor at AE (index 3) is 1.20.
  expect(rows[0].suggestedMultiplierBp).toBe(12000);expect(rows[0].bonusCents).toBeGreaterThan(0);
  // BTW is UA: nil for a review on the table (5cbc73b6's UA factor applies only to reviews that do not use it).
  expect(rows[1].suggestedMultiplierBp).toBe(0);expect(rows[1].bonusCents).toBe(0);
  // IPH has no rating, d has no segment and e has no YER Branch: nil and blocked.
  for(const row of rows.slice(2)){expect(row.suggestedMultiplierBp).toBe(0);expect(row.bonusCents).toBe(0);}
  expect(result.flags.filter(f=>f.code==='PPCH-01').map(f=>f.entryId).sort()).toEqual(['c','d','e']);
 });
 it('leaves a review that does not use the table as it was (no facts, or not on branch factors)',()=>{
  const entries=[entry('a')];
  expect(withBranchTable(policy(),entries,null)).toEqual({policy:policy(),entries});
  expect(withBranchTable(policy(),entries,undefined)).toEqual({policy:policy(),entries});
  const standard={...policy(),bonusStructure:'standard' as const};
  expect(withBranchTable(standard,entries,facts)).toEqual({policy:standard,entries});
 });
 it('drops a rating the engine does not know rather than pricing it',()=>{
  const priced=withBranchTable(policy(),[entry('a')],{year:2026,ratings:{KLG:'XX' as never},people:{a:['KLG','Sales']}});
  expect(priced.policy.branchRatings).toEqual({});
 });
 it('shows the factor per segment, UA as nil and nothing without a rating',()=>{
  const factors=policy().branchFactors;
  expect(branchFactorText('ME',factors)).toBe('ME → 1.00 / 1.00 / 1.00');
  expect(branchFactorText('AE',factors)).toBe('AE → 1.20 / 1.10 / 1.10');
  expect(branchFactorText('UA',factors)).toBe('UA → nil');
  expect(branchFactorText(null,factors)).toBeNull();
  expect(branchFactorText('ME',{})).toBe('ME → — / — / —');
  expect([canonicalSegment('non sales'),canonicalSegment(' Non-Exec '),canonicalSegment('SALES'),canonicalSegment('Exec')]).toEqual(['Non-sales','Non-exec','Sales',null]);
 });
});

describe('36a2e10b rating table upload',()=>{
 const companies=[{id:'11111111-1111-4111-8111-111111111111',name:'Example Hardware Sdn Bhd'},{id:'22222222-2222-4222-8222-222222222222',name:'Twin Sdn Bhd'},
  {id:'33333333-3333-4333-8333-333333333333',name:'Twin Sdn Bhd'}];
 const existing=[{id:'row-klg',revision:3,code:'KLG',name:'Klang',companyId:companies[0].id,rating:'ME' as const,note:null,archived:false,systemLabelId:'label-klg',suppliedByPersonId:'pbp-1'},
  {id:'row-sal',revision:1,code:'SAL',name:'Shah Alam',companyId:companies[0].id,rating:null,note:null,archived:false,systemLabelId:null,suppliedByPersonId:null},
  {id:'row-old',revision:1,code:'OLD',name:'Closed',companyId:companies[0].id,rating:'UA' as const,note:null,archived:true,systemLabelId:null,suppliedByPersonId:null}];
 it('adds new codes, updates changed live rows, counts unchanged ones and rejects with a reason',()=>{
  const rows=[[...BRANCH_RATING_TEMPLATE_HEADERS],
   ['klg','Klang','Example Hardware Sdn Bhd','me',''],
   ['SAL','Shah Alam',companies[0].id,'AE','Above target in Q4'],
   ['IPH','Ipoh','example hardware sdn bhd','',''],
   ['OLD','Closed again','Example Hardware Sdn Bhd','BE',''],
   ['','No code','Example Hardware Sdn Bhd','ME',''],
   ['IPH','Ipoh twice','Example Hardware Sdn Bhd','ME',''],
   ['TWN','Twin','Twin Sdn Bhd','ME',''],
   ['NOP','Nowhere','Unknown Sdn Bhd','ME',''],
   ['BAD','Bad rating','Example Hardware Sdn Bhd','XX',''],
   ['LNG','Long note','Example Hardware Sdn Bhd','ME','x'.repeat(501)],
   ['NNM','','Example Hardware Sdn Bhd','ME',''],
   ['','','','',''],
  ];
  const preview=classifyBranchRatingUpload(rows,rows.map((_,i)=>i+1),existing,companies);
  expect(preview.headers).toBe(true);
  expect(preview.unchanged).toBe(1);
  expect(preview.update).toEqual([{line:3,id:'row-sal',revision:1,code:'SAL',name:'Shah Alam',companyId:companies[0].id,rating:'AE',note:'Above target in Q4',systemLabelId:null,suppliedByPersonId:null}]);
  // An archived code is a new live row; a blank rating is Not rated.
  expect(preview.add.map(r=>[r.code,r.rating,r.id])).toEqual([['IPH',null,null],['OLD','BE',null]]);
  expect(preview.rejected).toEqual([{line:6,code:'',reason:'code'},{line:7,code:'IPH',reason:'duplicate'},{line:8,code:'TWN',reason:'company'},{line:9,code:'NOP',reason:'company'},
   {line:10,code:'BAD',reason:'rating'},{line:11,code:'LNG',reason:'note'},{line:12,code:'NNM',reason:'name'}]);
 });
 it('keeps the supplied-by person only while the rating is unchanged, and needs the template header',()=>{
  const rows=[[...BRANCH_RATING_TEMPLATE_HEADERS],['KLG','Klang (renamed)','Example Hardware Sdn Bhd','ME',''],['SAL','Shah Alam','Example Hardware Sdn Bhd','',''] ];
  const preview=classifyBranchRatingUpload(rows,[1,2,3],existing,companies);
  expect(preview.update.map(r=>[r.code,r.suppliedByPersonId,r.systemLabelId])).toEqual([['KLG','pbp-1','label-klg']]);
  expect(preview.unchanged).toBe(1);
  expect(classifyBranchRatingUpload([['Code','Name']],[1],existing,companies)).toEqual({add:[],update:[],unchanged:0,rejected:[],headers:false});
  expect(classifyBranchRatingUpload([],[],existing,companies).headers).toBe(false);
 });
});

describe('a40dcebd YER Branch upload',()=>{
 const facts={people:{P20114:{employmentId:'e1',companyId:'c1',branchId:null,segment:null,revision:null},P20187:{employmentId:'e2',companyId:'c1',branchId:'b-sal',segment:'Non-sales',revision:2},
  P20255:{employmentId:'e3',companyId:'c1',branchId:'b-iph',segment:'Non-exec',revision:1}},known:['P20114','P20187','P20255','E10231'],branches:{klg:'b-klg',sal:'b-sal',iph:'b-iph'}};
 it('reads the IDs once, then adds, updates, keeps and rejects rows with the plan\'s reasons',()=>{
  const rows=[[...YER_BRANCH_TEMPLATE_HEADERS],
   ['P20114','Fictional Farid','Example Hardware Sdn Bhd','Klang','KLG · Klang','Sales'],
   ['P20187','Fictional Mei Ling','Example Hardware Sdn Bhd','Klang','SAL','non sales'],
   ['P20255','Fictional Arjun','Example Hardware Sdn Bhd','Ipoh','IPH','Sales'],
   ['P29999','Fictional nobody','','','KLG','Sales'],
   ['E10231','Fictional other company','','','KLG','Sales'],
   ['P20114','Fictional Farid again','','','KLG','Sales'],
  ];
  expect(yerUploadCodes(rows)).toEqual(['P20114','P20187','P20255','P29999','E10231']);
  const preview=classifyYerUpload(rows,[1,2,3,4,5,6,7],facts);
  expect(preview.add).toEqual([{line:2,employeeCode:'P20114',employmentId:'e1',branchId:'b-klg',segment:'Sales'}]);
  expect(preview.update).toEqual([{line:4,employeeCode:'P20255',employmentId:'e3',branchId:'b-iph',segment:'Sales'}]);
  expect(preview.unchanged).toBe(1);
  expect(preview.rejected).toEqual([{line:5,employeeCode:'P29999',reason:'notFound'},{line:6,employeeCode:'E10231',reason:'notBranchCompany'},{line:7,employeeCode:'P20114',reason:'duplicate'}]);
 });
 it('names the YER Branch or segment it could not use',()=>{
  const rows=[[...YER_BRANCH_TEMPLATE_HEADERS],['P20114','','','','BTW · Butterworth','Sales'],['P20187','','','','SAL','Exec'],['P20255','','','','','Sales']];
  expect(classifyYerUpload(rows,[1,2,3,4],facts).rejected).toEqual([{line:2,employeeCode:'P20114',reason:'branch',value:'BTW'},{line:3,employeeCode:'P20187',reason:'segment',value:'Exec'},
   {line:4,employeeCode:'P20255',reason:'branch',value:''}]);
  expect(classifyYerUpload([['Employee ID','Name']],[1],facts).headers).toBe(false);
 });
});

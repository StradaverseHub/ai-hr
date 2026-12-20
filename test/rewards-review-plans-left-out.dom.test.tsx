// @vitest-environment jsdom
/** Board 347ff415: "Companies left out" names each reason with where it is fixed, shows its count, and opens on its own
 * with a plain message when a created year has no company in the grid. Real page and translations; mocked reader. */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,render,screen,within} from '@testing-library/react';
import {createTranslator} from 'next-intl';
import en from '../messages/en.json';
import type {RewardReviewPlans} from '../packs/rewards/review-plans-model';
const {read,grid}=vi.hoisted(()=>({read:vi.fn(),grid:vi.fn((_props:unknown)=>null)}));
vi.mock('next-intl/server',()=>({getTranslations:async(namespace:any)=>createTranslator({locale:'en',messages:en,namespace})}));
vi.mock('next/navigation',()=>({notFound:()=>{throw new Error('not found');}}));
vi.mock('next/link',()=>({default:({children,...props}:any)=><a {...props}>{children}</a>}));
vi.mock('../lib/authz',()=>({requireModule:async()=>({tenantId:'tenant',userId:'user'})}));
vi.mock('../packs/rewards/review-plans',()=>({rewardReviewPlans:read}));
vi.mock('../app/admin/rewards/review-plans/new-year',()=>({NewRewardYear:()=>null}));
vi.mock('../app/admin/rewards/review-plans/actions',()=>({classifyCompanyAction:vi.fn()}));
vi.mock('../app/admin/rewards/review-plans/editor',()=>({ReviewPlanGrid:grid}));
import ReviewPlansPage from '../app/admin/rewards/review-plans/page';
const settings={effectiveFrom:'2026-04-01',joinedBefore:'2025-12-31',confirmedBy:'2026-03-31',activeAsOf:'2026-04-01',blockedFrom:'2025-10-01',blockedTo:'2026-03-31',snapshotDate:'2026-03-31'};
const leftOut:RewardReviewPlans['excludedCompanies']=[
 {id:'c1',name:'Alpha Glass Fictional Sdn Bhd',reason:'no_business_unit'},
 {id:'c2',name:'Gamma Blocks Fictional Sdn Bhd',reason:'parent_unavailable'},
 {id:'c3',name:'Delta Trading Fictional Sdn Bhd',reason:'structure_not_published'},
 {id:'c4',name:'Epsilon Fictional Construction',reason:'archived'},
];
const empty={total:0,ready:0,missingSalary:0,missingBonus:0,missingPat:0,unreviewed:0,reviewsCreated:0};
function data(overrides:Partial<RewardReviewPlans>={}){return{years:[2026],classificationCompanies:[],classifications:[],canClassify:false,businessUnits:[],excludedCompanies:leftOut,yearSettings:settings,suggestedYearSettings:settings,rows:[],coverage:empty,libraries:[],canCreateYear:true,canEdit:true,canCreateReviews:true,page:1,hasMore:false,...overrides};}
async function show(value:ReturnType<typeof data>,params:Record<string,string>={}){read.mockResolvedValue(value);return render(await ReviewPlansPage({searchParams:Promise.resolve({year:'2026',...params})}));}
const details=()=>screen.getByText('Companies left out',{selector:'summary'}).closest('details')!;
afterEach(()=>{cleanup();vi.clearAllMocks();});
describe('Review Plans companies left out',()=>{
 it('says no company is ready for a created year, opens the left-out list and links each Group structure reason to its fix',async()=>{
  await show(data());
  const status=screen.getByRole('status');expect(status).toHaveTextContent('No companies are ready for 2026 yet.');
  expect(status).toHaveTextContent('4 companies are left out. The reasons and where to fix them are listed below. Once a company is set up, it joins this grid on its own.');
  expect(grid).not.toHaveBeenCalled();expect(screen.queryByRole('combobox',{name:'Business Group'})).toBeNull();expect(screen.queryByText('No companies match these filters.')).toBeNull();
  expect(details().open).toBe(true);expect(within(details()).getByText('4 companies left out')).toBeTruthy();
  const rows=within(details()).getAllByRole('listitem');expect(rows).toHaveLength(4);
  const expected=[['Alpha Glass Fictional Sdn Bhd','No Business Group in the Group structure','Set up in People Management'],['Gamma Blocks Fictional Sdn Bhd','Parent company is not available in the Group structure','Check it in People Management'],['Delta Trading Fictional Sdn Bhd','Group structure not published yet','Publish it in People Management']] as const;
  expected.forEach(([company,reason,fix],index)=>{const row=rows[index];expect(row).toHaveTextContent(company);expect(row).toHaveTextContent(reason);expect(within(row).getByRole('link',{name:fix})).toHaveAttribute('href','/admin/organization/organisation-tagging');});
  expect(rows[3]).toHaveTextContent('Archived company');expect(within(rows[3]).queryByRole('link')).toBeNull();
 });
 it('keeps the grid and a closed list when companies are ready, and the filter message when only filters empty it',async()=>{
  await show(data({coverage:{...empty,total:2},excludedCompanies:leftOut.slice(3)}));
  expect(grid).toHaveBeenCalledTimes(1);expect(screen.queryByText('No companies are ready for 2026 yet.')).toBeNull();expect(details().open).toBe(false);expect(within(details()).getByText('1 company left out')).toBeTruthy();
  cleanup();grid.mockClear();
  await show(data(),{planType:'uploaded'});
  expect(grid).toHaveBeenCalledTimes(1);expect(screen.queryByText('No companies are ready for 2026 yet.')).toBeNull();expect(details().open).toBe(false);
 });
 it('keeps the no-year message when the reward year is not created, with the reasons still available',async()=>{
  await show(data({yearSettings:null}),{year:'2027'});
  expect(screen.getByText('No reward year has been created for 2027.')).toBeTruthy();expect(screen.queryByText(/No companies are ready/)).toBeNull();
  expect(details().open).toBe(false);expect(within(details()).getAllByRole('listitem')).toHaveLength(4);
 });
});

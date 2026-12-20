/** Board ab2ec873 (Reward Desk v42 menu): every old Rewards address opens its new page and carries its filters. No database:
 *  each old page is called as the server renders it and the redirect it throws is read. The redirects read nothing, so they
 *  can leak nothing; the new pages refuse a viewer without access (test/reward-desk-v42-rendered.test.ts follows each old
 *  address in a browser as Group Rewards, who opens it, and as a Company CEO, who is refused). */
import {describe,expect,it,vi} from 'vitest';

const redirect=vi.hoisted(()=>vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),redirect,
 notFound:vi.fn(()=>{throw new Error('NEXT_NOT_FOUND');})}));
vi.mock('../lib/authz',async importOriginal=>({...await importOriginal<typeof import('../lib/authz')>(),requireModule:vi.fn(async()=>({tenantId:'t',userId:'u'}))}));
vi.mock('../lib/scope',async importOriginal=>({...await importOriginal<typeof import('../lib/scope')>(),
 scopedSession:vi.fn(async()=>({s:{tenantId:'t',userId:'u'},scopeIds:[]})),getScopeIds:vi.fn(async(ids:string[])=>ids)}));

import AllReviews from '../app/rewards/reviews/page';
import Promotions from '../app/rewards/promotions/page';
import ReviewSetup from '../app/admin/rewards/review-setup/page';
import HistoryUpload from '../app/rewards/history-upload/page';
import SalaryStructures from '../app/admin/rewards/salary-structures/page';
import BonusMatrices from '../app/admin/rewards/bonus-matrices/page';
import LimitControls from '../app/admin/rewards/limit-controls/page';
import ChangeLog from '../app/admin/rewards/change-log/page';
import RewardsHome from '../app/rewards/page';
import {rewardReviewsRedirect} from '../packs/rewards/review-list-model';

const company='11111111-1111-4111-8111-111111111111',unit='22222222-2222-4222-8222-222222222222',group='33333333-3333-4333-8333-333333333333';
const cycle='44444444-4444-4444-8444-444444444444',plan='55555555-5555-4555-8555-555555555555';
const target=async(run:()=>Promise<unknown>)=>{
 redirect.mockClear();
 await expect(run()).rejects.toThrow(/^NEXT_REDIRECT /);
 expect(redirect).toHaveBeenCalledOnce();
 const url=new URL(redirect.mock.calls[0][0],'https://example.test');
 return {path:url.pathname,query:Object.fromEntries(url.searchParams)};
};
const sp=<T,>(value:T)=>({searchParams:Promise.resolve(value)});

describe('Reward Desk old addresses (board ab2ec873)',()=>{
 it('opens Approvals › List from All reviews with company, business unit, cycle, stage, waiting and plan',async()=>{
  expect(await target(()=>AllReviews(sp({company,unit,businessGroup:group,cycle,stage:'bg',waiting:'1',plan})))).toEqual({path:'/rewards/approvals',
   query:{view:'list',co:company,bu:unit,cycle,stage:'bg',waiting:'1',plan}});
  // A business group stands in for the business unit only when no unit is given.
  expect((await target(()=>AllReviews(sp({businessGroup:group})))).query).toEqual({view:'list',bu:group});
  expect(await target(()=>AllReviews(sp({})))).toEqual({path:'/rewards/approvals',query:{view:'list'}});
  // A cancel or delete outcome travels with it.
  expect((await target(()=>AllReviews(sp({deleted:'1'})))).query).toEqual({view:'list',deleted:'1'});
 });

 it('sends the legacy review-list filters on Home to the same place',async()=>{
  expect(await target(()=>RewardsHome(sp({stage:'bg',company})))).toEqual({path:'/rewards/approvals',query:{view:'list',co:company,stage:'bg'}});
  expect(rewardReviewsRedirect({plan})).toBe(`/rewards/approvals?view=list&plan=${plan}`);
 });

 it('opens Approvals › Promotions from Promotion nominations with company, year and page, dropping anything else',async()=>{
  expect(await target(()=>Promotions(sp({company,year:'2026',page:'3'})))).toEqual({path:'/rewards/approvals',
   query:{view:'promotions',company,year:'2026',page:'3'}});
  expect((await target(()=>Promotions(sp({company:'not-a-company',year:'1999',page:'x'})))).query).toEqual({view:'promotions'});
 });

 it('opens Cycle readiness › Companies from the Review Set-up list (board 3d3b46d4)',async()=>{
  expect(await target(()=>ReviewSetup())).toEqual({path:'/admin/rewards/cycle-readiness',query:{tab:'companies'}});
 });

 it('keeps the earlier redirects: history upload and salary structure to Data Centre, matrices, budgets and Activity',async()=>{
  expect(await target(()=>HistoryUpload(sp({})))).toEqual({path:'/admin/rewards/data-centre',query:{tab:'up',panel:'history'}});
  expect(await target(()=>SalaryStructures(sp({})))).toEqual({path:'/admin/rewards/data-centre',query:{tab:'up',panel:'structure'}});
  expect(await target(()=>BonusMatrices(sp({year:'2026'})))).toEqual({path:'/admin/rewards/matrices',query:{year:'2026'}});
  expect(await target(()=>LimitControls(sp({year:'2026'})))).toEqual({path:'/admin/rewards/budgets-limits',query:{year:'2026'}});
  const log=await target(()=>ChangeLog(sp({company,from:'2026-01-01'})));
  expect(log.path).toBe('/rewards/activity');
  expect(log.query).toMatchObject({type:'configuration',company,from:'2026-01-01'});
 });
});

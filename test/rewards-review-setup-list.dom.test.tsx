import {describe,expect,it,vi} from 'vitest';
// 70d5e7c5 — Configuration › Review Set-up list. Board ab2ec873: the list became Cycle readiness; the old address opens it
// without reading anything (Cycle readiness refuses anyone who is not Group Rewards, test/reward-desk-v42-rendered.test.ts).
const redirect=vi.hoisted(()=>vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),redirect}));
import ReviewSetupList from '../app/admin/rewards/review-setup/page';
describe('Review Set-up list (70d5e7c5, ab2ec873)',()=>{
 it('opens Cycle readiness › Companies from the old address (3d3b46d4)',async()=>{
  await expect(ReviewSetupList()).rejects.toThrow('NEXT_REDIRECT /admin/rewards/cycle-readiness?tab=companies');
  expect(redirect).toHaveBeenCalledExactlyOnceWith('/admin/rewards/cycle-readiness?tab=companies');
 });
});

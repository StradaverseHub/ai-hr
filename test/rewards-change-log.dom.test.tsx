/** Boards 60f1fdcd, f156ce40 and efe64e48: the Rewards change log is part of Reward Desk › Activity. Old change-log links
 * open Activity's configuration (or access) entries with the same company, person and date filters; malformed values
 * are dropped, never trusted. The log itself (rewardConfigChangeLog) and its Excel export are unchanged. */
import {describe,expect,it,vi} from 'vitest';
vi.mock('next/navigation',()=>({redirect:(href:string)=>{throw new Error(`REDIRECT ${href}`);}}));
import Page from '../app/admin/rewards/change-log/page';
const open=(params:Record<string,string>)=>Page({searchParams:Promise.resolve(params)});

describe('Rewards change log route',()=>{
 it('opens Activity with the configuration entries and the same filters',async()=>{
  await expect(open({area:'bonus',high:'1',page:'2'})).rejects.toThrow('REDIRECT /rewards/activity?type=configuration');
  await expect(open({company:'11111111-1111-4111-8111-000000000001',actor:'Fictional Mei',from:'2026-11-01',to:'2026-11-30'}))
   .rejects.toThrow('REDIRECT /rewards/activity?type=configuration&company=11111111-1111-4111-8111-000000000001&user=Fictional+Mei&from=2026-11-01&to=2026-11-30');
 });
 it('opens the access entries for access, whole-group role and role permission changes',async()=>{
  for(const area of ['access','group_role','role_permission'])await expect(open({area})).rejects.toThrow('REDIRECT /rewards/activity?type=access');
 });
 it('drops malformed filters instead of trusting them',async()=>{
  await expect(open({company:'not-a-uuid',from:'12/11/2026'})).rejects.toThrow(/^REDIRECT \/rewards\/activity\?type=configuration$/);
 });
});

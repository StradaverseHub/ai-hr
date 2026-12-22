/** @vitest-environment jsdom */
/** Board cd72cebb Stage 2 — what the application page tells HR next to Withdraw, before they withdraw an approved overtime plan:
 * that a new plan is filed, or that the day's overtime waits for a new request, with the limit when Overtime Backdate Control
 * already refuses one. In all six languages, nothing for any other application, and only to someone who may withdraw it. */
import {cleanup,render} from '@testing-library/react';
import {createTranslator} from 'next-intl';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';

const catalogues={en,ms,zh,ta,th,vi:viMessages} as unknown as Record<string,typeof en>;
const {service,language}=vi.hoisted(()=>({service:{attendanceApplicationDetail:vi.fn()},language:{current:'en'}}));
vi.mock('../lib/scope',()=>({scopedAdmin:async()=>({s:{actor:'scoped HR'},scopeIds:['00000000-0000-4000-8000-0000000000c1']})}));
vi.mock('../packs/attendance/service',()=>service);
vi.mock('next-intl/server',()=>({getLocale:async()=>language.current,getTranslations:async(namespace:string)=>createTranslator({locale:language.current,
 messages:{attendanceHistory:catalogues[language.current].attendanceHistory,attendanceWorkflow:catalogues[language.current].attendanceWorkflow} as never,namespace:namespace as never,onError:error=>{throw error;}})}));
vi.mock('next/navigation',()=>({notFound:()=>{throw new Error('NOT_FOUND');}}));
vi.mock('../app/attendance/application-history/actions',()=>({attendanceHistoryAction:vi.fn()}));
vi.mock('../components/ui/confirm-submit',()=>({ConfirmSubmit:({children}:{children:React.ReactNode})=><button type="submit">{children}</button>}));
vi.mock('../components/attendance-workflow-progress',()=>({AttendanceWorkflowProgress:()=><div />}));
import type React from 'react';
import Page from '../app/attendance/application-history/[id]/page';

const id='00000000-0000-4000-8000-0000000000a1';
type Effect={outcome:'filedAgain'|'newRequest'|'movedAway';tooOld:{limitDays:number;earliestDate:string}|null}|null;
async function note(planWithdrawal:Effect,canCancel=true){
 service.attendanceApplicationDetail.mockResolvedValue({application:{id,status:'approved',attendanceDate:'2027-02-04',createdAt:new Date('2027-02-01T01:00:00Z'),reason:'Auto Pre-Planned Overtime',proposedCheckIn:null,proposedCheckOut:null},
  employee:'Siti Fictional',employeeCode:'FIC-001',company:'Fictional A Sdn Bhd',applicationType:'self_overtime',workflow:null,hasAttachment:false,canDecide:false,canReassign:false,canCancel,events:[],planWithdrawal});
 const {container}=render(await Page({params:Promise.resolve({id}),searchParams:Promise.resolve({})})),found=container.querySelector('[data-plan-withdrawal]');
 return found&&{outcome:found.getAttribute('data-plan-withdrawal'),text:(found.textContent??'').replace(/\s+/g,' ').trim()};
}
beforeEach(()=>{language.current='en';});
afterEach(cleanup);

describe('next to Withdraw on an approved overtime plan',()=>{
 it('says that a new plan is filed for a date still ahead',async()=>{
  expect(await note({outcome:'filedAgain',tooOld:null})).toEqual({outcome:'filedAgain',text:expect.stringContaining('After you withdraw it, a new plan for this date is filed for approval automatically.')});
 });
 it('says that the overtime waits for a new request, and which date the group still allows when that date is too old',async()=>{
  const waits='After you withdraw this plan, the overtime of this date is not paid until a new overtime request for it is submitted and approved.';
  expect(await note({outcome:'newRequest',tooOld:null})).toEqual({outcome:'newRequest',text:waits});cleanup();
  expect(await note({outcome:'newRequest',tooOld:{limitDays:3,earliestDate:'2027-02-05'}})).toEqual({outcome:'newRequest',
   text:`${waits} The group’s Overtime Backdate Control allows requests for the last 3 days only, from 05-Feb-2027, so a request for this date is refused.`});
 });
 it('says that withdrawing changes nothing for a day clocked under the earlier company, and what does',async()=>{
  expect(await note({outcome:'movedAway',tooOld:null})).toEqual({outcome:'movedAway',text:'This day was clocked under the earlier company, before a transfer with an earlier date was entered. Payroll cannot use its overtime, and withdrawing this plan does not change that. '
   +'First change the transfer’s Effective Date to a later day, or roll the transfer back, in Employment History.'});
 });
 it('says nothing for another application, nor to someone who may not withdraw it',async()=>{
  expect(await note(null)).toBeNull();cleanup();
  expect(await note({outcome:'newRequest',tooOld:null},false)).toBeNull();
 });
 it.each(Object.keys(catalogues))('has every sentence in %s',async locale=>{
  language.current=locale;
  const [moved,filed,waits,late]=[await note({outcome:'movedAway',tooOld:null}),(cleanup(),await note({outcome:'filedAgain',tooOld:null})),(cleanup(),await note({outcome:'newRequest',tooOld:null})),(cleanup(),await note({outcome:'newRequest',tooOld:{limitDays:3,earliestDate:'2027-02-05'}}))];
  expect(late?.text.startsWith(waits?.text??'missing')).toBe(true);
  expect(late?.text).toContain('05-Feb-2027');expect(late?.text).toContain('3');
  if(locale!=='en')for(const [shown,key] of [[filed,'filedAgain'],[waits,'newRequest'],[moved,'movedAway']] as const)expect(shown?.text).not.toBe(en.attendanceHistory.planWithdrawal[key]);
 });
});

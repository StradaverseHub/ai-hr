import {afterEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,render,screen} from '@testing-library/react';
import {NextIntlClientProvider,type IntlError} from 'next-intl';
import en from '../messages/en.json';
import type {LeaveCohortScreenJob} from '../lib/leave-cohort-job';

const refresh=vi.fn(),replace=vi.fn();
vi.mock('next/navigation',()=>({useRouter:()=>({refresh,push:vi.fn(),replace})}));
const success=vi.fn(),failure=vi.fn();
vi.mock('sonner',()=>({toast:{success:(m:string)=>success(m),error:(m:string)=>failure(m)}}));
import {LeaveCohortJobPanel} from '../components/leave-cohort-job-panel';

afterEach(()=>{cleanup();vi.unstubAllGlobals();success.mockReset();failure.mockReset();refresh.mockReset();replace.mockReset();});
const running:LeaveCohortScreenJob={id:'00000000-0000-4000-8000-000000000002',kind:'leave_accrual',state:'running',total:3000,done:600,failedEmployees:0,error:null,
 updatedAt:new Date().toISOString(),result:null,worker:'running'};
function panel(job:LeaveCohortScreenJob,onDone=vi.fn(),finishedAt?:string){
 const errors:string[]=[];
 render(<NextIntlClientProvider locale="en" messages={en} onError={(e:IntlError)=>errors.push(e.message)}><LeaveCohortJobPanel job={job} onDone={onDone} finishedAt={finishedAt}/></NextIntlClientProvider>);
 expect(errors).toEqual([]);
 return onDone;
}
const respond=(job:LeaveCohortScreenJob)=>vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({job}),{status:200})));

describe('background leave processing panel',()=>{
 it('shows the run and its progress in the viewer language',async()=>{
  respond({...running,done:1500});
  panel(running);
  await act(async()=>{await Promise.resolve();await Promise.resolve();});
  expect(screen.getByText(en.admin.leave.processingJob.title.leave_accrual)).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe(en.admin.leave.processingJob.state.running);
  expect(screen.getByText('1500 of 3000 employees processed')).toBeTruthy();
 });
 it('ends Run Earned Accrual with the same toast the synchronous run showed, and reports employees left unchanged',async()=>{
  respond({...running,state:'completed',done:3000,failedEmployees:20,error:'Leave source is unavailable; review it again.',result:{granted:2950,forfeits:12}});
  const done=panel(running);
  await vi.waitFor(()=>expect(done).toHaveBeenCalled());
  expect(success).toHaveBeenCalledWith('2950 entitlement top-up(s) generated, 12 carry-forfeit(s).');
  expect(failure).toHaveBeenCalledWith('20 employee(s) could not be processed and were left unchanged: Leave source is unavailable; review it again. Run it again to complete them.');
  expect(refresh).toHaveBeenCalled();
  expect(screen.queryByRole('status')).toBeNull();
 });
 it('ends Generate Entitlement with the generation message composed from the job result',async()=>{
  // fed8129b — UPDATED ON PURPOSE: employees, where it said 4 records of two employees; and who is left to look at.
  const result={year:2027,forfeits:1,accrual:null,people:{total:4,ready:2,granted:1,notEligible:0,needsReview:1}};
  respond({...running,kind:'leave_generation',state:'completed',done:2,total:2,result});
  panel({...running,kind:'leave_generation'});
  await vi.waitFor(()=>expect(success).toHaveBeenCalled());
  expect(success.mock.calls[0][0]).toBe('Leave year 2027: 2 employees received new entitlement. 1 employee still needs review. 1 carry-forward forfeit was posted.');
  expect(failure).not.toHaveBeenCalled();
  expect(refresh).toHaveBeenCalled();expect(replace).not.toHaveBeenCalled();
 });
 it('fed8129b: a finished Generate Entitlement opens the address that shows its result; a run nobody needed says so',async()=>{
  const result={year:2027,forfeits:0,accrual:null,people:{total:4,ready:0,granted:4,notEligible:0,needsReview:0}};
  respond({...running,kind:'leave_generation',state:'completed',done:4,total:4,result});
  panel({...running,kind:'leave_generation'},vi.fn(),'/admin/leave-config/generate?job=x');
  await vi.waitFor(()=>expect(replace).toHaveBeenCalledWith('/admin/leave-config/generate?job=x',{scroll:false}));
  expect(success).toHaveBeenCalledWith('Leave year 2027: no new entitlement was needed.');
  expect(refresh).not.toHaveBeenCalled();
 });
 it('a stopped Generate Entitlement or A2C correction says nothing was changed (they are all-or-nothing); a stopped accrual keeps its wording',async()=>{
  respond({...running,kind:'leave_generation',state:'failed',error:'Leave generation was stopped.'});
  panel({...running,kind:'leave_generation'});
  await vi.waitFor(()=>expect(failure).toHaveBeenCalled());
  expect(failure).toHaveBeenCalledWith('The run stopped: Leave generation was stopped. Nothing was changed.');
  cleanup();failure.mockReset();
  respond({...running,state:'failed',error:'Access changed.'});
  panel(running);
  await vi.waitFor(()=>expect(failure).toHaveBeenCalled());
  expect(failure).toHaveBeenCalledWith('The run stopped: Access changed. Employees already processed keep their figures.');
 });
 it('a recalculation after a save shows its progress and ends quietly with a page refresh',async()=>{
  const recalc={...running,kind:'leave_recalc' as const,total:40,done:10};
  respond(recalc);
  panel(recalc);
  await act(async()=>{await Promise.resolve();await Promise.resolve();});
  expect(screen.getByText(en.admin.leave.processingJob.title.leave_recalc)).toBeTruthy();
  cleanup();
  respond({...recalc,state:'completed',done:40,result:{employees:40,affected:12,totalDelta:24}});
  const done=panel(recalc);
  await vi.waitFor(()=>expect(done).toHaveBeenCalled());
  expect(success).not.toHaveBeenCalled();expect(failure).not.toHaveBeenCalled();
  expect(refresh).toHaveBeenCalled();
 });
 it('says a queued run is waiting when no background service serves it',async()=>{
  const queued={...running,state:'queued' as const,done:0,worker:'unavailable' as const};
  respond(queued);
  panel(queued);
  await act(async()=>{await Promise.resolve();await Promise.resolve();});
  expect(screen.getByText(en.admin.leave.processingJob.waiting)).toBeTruthy();
 });
});

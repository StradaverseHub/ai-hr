/** ADR 0181 rule 4: a running job's page (Form TP3 import, invitation batch) is drawn again below the app frame on each
 * tick, never with router.refresh() (which draws the frame too); ticks pause while the tab is hidden and stop once the
 * page shows the job as finished. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,render} from '@testing-library/react';

const router=vi.hoisted(()=>({push:vi.fn(),refresh:vi.fn(),replace:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>router}));

import {BULK_JOB_WATCH_MS,BulkJobWatch} from '../components/bulk-job-watch';

const here=()=>`${window.location.pathname}${window.location.search}${window.location.hash}`;
let visibility:DocumentVisibilityState='visible';

beforeEach(()=>{
 vi.useFakeTimers();
 router.push.mockReset();router.refresh.mockReset();router.replace.mockReset();
 visibility='visible';
 vi.spyOn(document,'visibilityState','get').mockImplementation(()=>visibility);
 window.history.replaceState(null,'','/payroll/transactions/tp3/imports/11111111-1111-4111-8111-111111111111?outcome=failed');
});
afterEach(()=>{cleanup();vi.useRealTimers();vi.restoreAllMocks();});

describe('BulkJobWatch',()=>{
 it('redraws the current address below the frame on each tick, never with refresh',()=>{
  render(<BulkJobWatch running/>);
  expect(router.replace).not.toHaveBeenCalled();
  act(()=>{vi.advanceTimersByTime(BULK_JOB_WATCH_MS);});
  expect(router.replace).toHaveBeenCalledTimes(1);
  expect(router.replace).toHaveBeenCalledWith(here(),{scroll:false});
  act(()=>{vi.advanceTimersByTime(BULK_JOB_WATCH_MS*2);});
  expect(router.replace).toHaveBeenCalledTimes(3);
  expect(router.refresh).not.toHaveBeenCalled();
  expect(router.push).not.toHaveBeenCalled();
 });

 it('skips ticks while the tab is hidden and resumes when it is shown',()=>{
  render(<BulkJobWatch running/>);
  visibility='hidden';
  act(()=>{vi.advanceTimersByTime(BULK_JOB_WATCH_MS*3);});
  expect(router.replace).not.toHaveBeenCalled();
  visibility='visible';
  act(()=>{vi.advanceTimersByTime(BULK_JOB_WATCH_MS);});
  expect(router.replace).toHaveBeenCalledTimes(1);
 });

 it('stops once the page renders the job as finished, and never starts for a finished job',()=>{
  const {rerender}=render(<BulkJobWatch running/>);
  act(()=>{vi.advanceTimersByTime(BULK_JOB_WATCH_MS);});
  expect(router.replace).toHaveBeenCalledTimes(1);
  rerender(<BulkJobWatch running={false}/>);
  act(()=>{vi.advanceTimersByTime(BULK_JOB_WATCH_MS*5);});
  expect(router.replace).toHaveBeenCalledTimes(1);
  cleanup();
  render(<BulkJobWatch running={false}/>);
  act(()=>{vi.advanceTimersByTime(BULK_JOB_WATCH_MS*5);});
  expect(router.replace).toHaveBeenCalledTimes(1);
  expect(router.refresh).not.toHaveBeenCalled();
 });
});

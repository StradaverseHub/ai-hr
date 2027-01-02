/** Board 77cc26d7, step 2 — the four numbers below the filters of Attendance Payroll Results, which come after the page: their boxes are there
 * from the start, they are announced once, an answer for an older filter never shows, and what cannot be told is a sentence and not a zero. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,render,screen,waitFor} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import {AttendanceCloseCounts} from '../app/attendance/payroll-results/status-counts';

const HREFS={open:'/r?status=open',pending:'/r?status=pending',closed:'/r?status=closed',unlocked:'/r'};
type Asked={url:string;signal:AbortSignal;answer:(body:unknown,status?:number)=>Promise<void>};
let asked:Asked[]=[];
beforeEach(()=>{asked=[];vi.stubGlobal('fetch',vi.fn((url:string,init:{signal:AbortSignal})=>new Promise<Response>(resolve=>{asked.push({url,signal:init.signal,answer:async(body,status=200)=>{await act(async()=>{resolve(Response.json(body,{status}));await new Promise(done=>setTimeout(done,0));});}});})));});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
const at=(query:string)=><NextIntlClientProvider locale="en" messages={en as never} onError={error=>{throw error;}}><AttendanceCloseCounts query={query} hrefs={HREFS} status="unlocked" max={10_000}/></NextIntlClientProvider>;
const numbers=()=>['open','pending','closed','unlocked'].map(one=>document.querySelector(`[data-close-count="${one}"]`)!.lastElementChild!.textContent!.trim());
const said=()=>screen.getByRole('status').textContent;
/** The sentences stand in the same place as the boxes; only one of them is seen and read out. */
const sentence=()=>[...document.querySelectorAll('p:not([role])')].filter(one=>!one.hasAttribute('aria-hidden')).map(one=>one.textContent);
const counts=(open:number,pending:number,closed:number,unlocked:number)=>({counts:{open,pending,closed,unlocked}});

describe('77cc26d7 · the numbers for each Attendance Status',()=>{
 it('the boxes are there before the numbers, each leads to its employees, and the chosen one leads back',async()=>{
  render(at('month=2026-05'));
  expect(numbers()).toEqual(['','','','']);expect(said()).toBe('Counting the employees for each Attendance Status.');expect(sentence()).toEqual([]);expect(asked[0].url).toBe('/attendance/payroll-results/statuses?month=2026-05');
  // A number that is not there yet already has its line, so that its box does not grow when it comes.
  expect(document.querySelector('[data-close-count="pending"]')!.lastElementChild!.textContent).toBe('\u00a0');
  await asked[0].answer(counts(1234,2,0,1));
  expect(numbers()).toEqual(['1,234','2','0','1']);expect(said()).toBe('');
  const box=(name:string)=>screen.getByRole('link',{name:new RegExp(`^${name}`)});
  expect(box('Pending Closing')).toHaveAttribute('href','/r?status=pending');expect(box('Pending Closing')).not.toHaveAttribute('aria-current');expect(box('Unlocked')).toHaveAttribute('href','/r');expect(box('Unlocked')).toHaveAttribute('aria-current','true');
 });
 it('an answer for an older filter is thrown away, its numbers are not shown beside the new filter, and nothing is announced again',async()=>{
  const view=render(at('month=2026-05'));await asked[0].answer(counts(1,1,1,1));
  view.rerender(at('month=2026-06'));expect(numbers()).toEqual(['','','','']);expect(said()).toBe('');
  view.rerender(at('month=2026-07'));expect(asked.map(one=>one.signal.aborted)).toEqual([true,true,false]);
  // The newer question is answered first, then the older one.
  await asked[2].answer(counts(7,7,7,7));await asked[1].answer(counts(6,6,6,6));
  expect(numbers()).toEqual(['7','7','7','7']);expect(said()).toBe('');
 });
 it('too many employees, too slow and a failed read are said in words, without a number',async()=>{
  const view=render(at('month=2026-05'));await asked[0].answer({unknown:'many'});
  expect(sentence()).toEqual([expect.stringMatching(/up to 10,000 employees\. Choose a .* or a department, then select Apply\.$/)]);expect(numbers()).toEqual(['','','','']);
  view.rerender(at('month=2026-06'));expect(sentence()).toEqual([]);await asked[1].answer({unknown:'slow'});expect(sentence()).toEqual([expect.stringContaining('took too long. Choose a department or search for an employee, then select Apply.')]);
  view.rerender(at('month=2026-07'));await asked[2].answer({error:'x'},500);await waitFor(()=>expect(sentence()).toEqual([expect.stringContaining('could not be counted. Reload the page to try again.')]));
  // An expired session answers with another page instead of numbers.
  view.rerender(at('month=2026-08'));await asked[3].answer({});expect(sentence()).toEqual([expect.stringContaining('could not be counted')]);
 });
});

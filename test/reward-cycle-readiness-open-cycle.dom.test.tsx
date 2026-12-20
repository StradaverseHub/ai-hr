// @vitest-environment jsdom
/** Board c0d8f827 — "Open the cycle anyway" on Cycle readiness is a button, not a fold-out link. It opens a confirmation
 * that says how many items are not signed off, lists each live check with an issue, asks for a reason (10+ characters)
 * while any item is open, and only then posts the opening (openRewardCycleAction; the server rule is unchanged).
 * Rendered with the real messages in all six locales; fictional data only. */
import {afterEach,beforeAll,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';import ms from '../messages/ms.json';import zh from '../messages/zh.json';import ta from '../messages/ta.json';import th from '../messages/th.json';import viCopy from '../messages/vi.json';

const router=vi.hoisted(()=>({push:vi.fn(),refresh:vi.fn(),replace:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>router}));
vi.mock('sonner',()=>({toast:{success:vi.fn(),error:vi.fn()}}));
const posted=vi.hoisted(()=>({forms:[] as FormData[]}));
vi.mock('../app/admin/rewards/cycle-readiness/actions',()=>({openRewardCycleAction:async(form:FormData)=>{posted.forms.push(form);return{navigate:'/admin/rewards/cycle-readiness?toast=The+cycle+is+open'};}}));
import {OpenCycleButton,type OpenCycleIssue} from '../app/admin/rewards/cycle-readiness/open-cycle';

const copies={en,ms,zh,ta,th,vi:viCopy};
const t=en.rewardReadiness.openCycle;
const issues:OpenCycleIssue[]=[
 {code:'B02',task:'Enter PAT target and achieved for every company',message:'3 of 52 companies are without PAT target and achieved'},
 {code:'D03',task:'Load 2026 talent and performance ratings',message:'6 of 1,210 eligible people are without a 2026 talent or performance rating'},
];
beforeAll(()=>{
 HTMLDialogElement.prototype.showModal=function(this:HTMLDialogElement){this.setAttribute('open','');};
 HTMLDialogElement.prototype.close=function(this:HTMLDialogElement){this.removeAttribute('open');};
});
afterEach(()=>{cleanup();posted.forms=[];router.push.mockReset();});
function show(props:Partial<Parameters<typeof OpenCycleButton>[0]>={},locale:keyof typeof copies='en'){
 return render(<NextIntlClientProvider locale={locale} messages={copies[locale]} onError={error=>{throw error;}}>
  <OpenCycleButton cycleId="cycle-2026" filter="issues" open={34} issues={issues} {...props}/></NextIntlClientProvider>);
}
const dialog=()=>document.querySelector('dialog')!;

describe('c0d8f827 Open the cycle anyway',()=>{
 it.each(Object.keys(copies) as (keyof typeof copies)[])('renders every label in %s',locale=>{
  show({},locale);
  fireEvent.click(screen.getByRole('button',{name:copies[locale].rewardReadiness.openCycle.anyway}));
  expect(dialog().hasAttribute('open')).toBe(true);
 });
 it('is a button that opens a confirmation listing the open items and each live issue, and asks for a reason',async()=>{
  show();
  expect(screen.queryByText(t.anyway,{selector:'summary'})).toBeNull();
  expect(dialog().hasAttribute('open')).toBe(false);
  fireEvent.click(screen.getByRole('button',{name:t.anyway}));
  const d=within(dialog());
  expect(dialog().hasAttribute('open')).toBe(true);
  expect(d.getByRole('heading').textContent).toBe('Open the cycle to Company CEOs?');
  expect(d.getByText('34 items are not yet signed off.')).toBeTruthy();
  expect(d.getByText('2 live checks have issues:')).toBeTruthy();
  expect(d.getAllByRole('listitem').map(li=>li.textContent)).toEqual([
   'B02 Enter PAT target and achieved for every company: 3 of 52 companies are without PAT target and achieved',
   'D03 Load 2026 talent and performance ratings: 6 of 1,210 eligible people are without a 2026 talent or performance rating']);
  const confirm=d.getByRole('button',{name:t.confirm});
  expect(confirm).toBeDisabled();
  fireEvent.change(d.getByLabelText(t.reason),{target:{value:'too short'}});
  expect(confirm).toBeDisabled();
  fireEvent.change(d.getByLabelText(t.reason),{target:{value:'Fictional board agreed to open before sign-off'}});
  expect(confirm).toBeEnabled();
  await act(async()=>{fireEvent.click(confirm);});
  await waitFor(()=>expect(posted.forms).toHaveLength(1));
  expect(posted.forms[0].get('cycleId')).toBe('cycle-2026');expect(posted.forms[0].get('filter')).toBe('issues');
  expect(posted.forms[0].get('reason')).toBe('Fictional board agreed to open before sign-off');
  await waitFor(()=>expect(router.push).toHaveBeenCalledWith('/admin/rewards/cycle-readiness'));
 });
 it('posts nothing when cancelled',()=>{
  show();
  fireEvent.click(screen.getByRole('button',{name:t.anyway}));
  fireEvent.click(within(dialog()).getByRole('button',{name:t.cancel}));
  expect(dialog().hasAttribute('open')).toBe(false);
  expect(posted.forms).toHaveLength(0);
 });
 it('opens without a reason once every item is signed off, and says no live check has an issue',async()=>{
  show({open:0,issues:[]});
  expect(screen.queryByRole('button',{name:t.anyway})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:t.open}));
  const d=within(dialog());
  expect(d.getByText(t.complete)).toBeTruthy();expect(d.getByText(t.noLiveIssues)).toBeTruthy();expect(d.getByText(t.logged)).toBeTruthy();
  expect(d.queryByLabelText(t.reason)).toBeNull();
  await act(async()=>{fireEvent.click(d.getByRole('button',{name:t.confirm}));});
  await waitFor(()=>expect(posted.forms).toHaveLength(1));
  expect(posted.forms[0].get('reason')).toBeNull();
 });
 it('opens the confirmation again when the page comes back with a refusal',()=>{
  show({startOpen:true});
  expect(dialog().hasAttribute('open')).toBe(true);
 });
});

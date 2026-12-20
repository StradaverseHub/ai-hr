// @vitest-environment jsdom
/** Board c0085e6b: Configuration › Eligibility & dates › Off-cycle, rendered with the real messages (fictional data). */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';import zh from '../messages/zh.json';import ta from '../messages/ta.json';import th from '../messages/th.json';import viCopy from '../messages/vi.json';
import type {RewardOffcycleSection} from '../packs/rewards/offcycle-section';

vi.mock('next/link',()=>({default:({children,...props}:any)=><a {...props}>{children}</a>}));
const {refresh,replace}=vi.hoisted(()=>({refresh:vi.fn(),replace:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({refresh,replace})}));
const actions=vi.hoisted(()=>({preview:vi.fn(),save:vi.fn()}));
vi.mock('../app/rewards/offcycle/settings/actions',()=>({previewOffcycleYearAction:actions.preview,saveOffcycleYearAction:actions.save}));
import {OffcycleSection} from '../app/admin/rewards/eligibility/offcycle-section';

const copies={en,ms,zh,ta,th,vi:viCopy};
const value:RewardOffcycleSection={cycleId:'cycle-2026',year:2026,budgetYear:2027,readiness:{total:52,posted:49,inProgress:3},opened:null,
 blocked:{from:'2026-10-01',to:'2027-01-31'},ecGrade:22,
 balances:[{companyId:'a',company:'Fictional Company 01',startCents:94340},{companyId:'b',company:'Fictional Company 02',startCents:61200},{companyId:'c',company:'Fictional Company 03',startCents:120575},{companyId:'d',company:'Fictional Company 04',startCents:0}],
 totalCents:276115,earlier:false,canEdit:true,canOpen:false};
const summary={area:'offcycle',itemLabel:'Off-cycle year · Fictional 2026',lines:[{key:'state',label:'Off-cycle year',before:'Closed',after:'Open'}],changedCount:1,affected:[],highImpact:['open-offcycle']};
const show=(v:RewardOffcycleSection,locale:keyof typeof copies='en')=>render(<NextIntlClientProvider locale={locale} messages={copies[locale]} onError={error=>{throw error;}}><OffcycleSection value={v}/></NextIntlClientProvider>);
beforeEach(()=>{
 actions.preview.mockReset();actions.save.mockReset();refresh.mockReset();replace.mockReset();
 actions.preview.mockResolvedValue({error:'',review:{summary,digest:'digest-1'}});actions.save.mockResolvedValue({ok:true});
 // jsdom has no modal dialog: open and close by the attribute, as the other dialog tests do.
 Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.setAttribute('open','');}});
 Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.removeAttribute('open');}});
});
afterEach(cleanup);

describe('Off-cycle section (c0085e6b)',()=>{
 it('shows the status, the windows, the threshold and each company\'s starting balance with the total before opening',()=>{
  show(value);
  expect(screen.getByTestId('offcycle-readiness').textContent).toBe('Year-end 2026: 49 of 52 reviews handed to Payroll · 3 in progress');
  expect(screen.getByTestId('offcycle-open-state').textContent).toBe('Off-cycle budget year 2027:Not open');
  expect(screen.getByTestId('offcycle-blocked').textContent).toBe('1 Oct 2026 – 31 Jan 2027');
  expect(screen.getByText('No off-cycle changes take effect in this period. It is the off-cycle blocked window under Eligibility.')).toBeTruthy();
  expect(screen.getByTestId('offcycle-ec').textContent).toBe('JG 22');
  expect(screen.getByRole('link',{name:/Set on Organisation & route/}).getAttribute('href')).toBe('/admin/rewards/organisation?cycle=cycle-2026#org-grades');
  const table=screen.getByTestId('offcycle-balances');
  expect(within(table).getAllByRole('row').map(r=>r.textContent)).toEqual([
   'CompanyStarting balance (a month)',
   expect.stringMatching(/^Fictional Company 01.*943\.40$/),expect.stringMatching(/^Fictional Company 02.*612\.00$/),
   expect.stringMatching(/^Fictional Company 03.*1,205\.75$/),expect.stringMatching(/^Fictional Company 04.*0\.00$/),
   expect.stringMatching(/^Total.*2,761\.15$/)]);
  // Not every review is with Payroll: greyed out, saying how many are still in progress.
  const open=screen.getByRole('button',{name:'Open the off-cycle year'});
  expect((open as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText('Available when all 52 year-end reviews are handed to Payroll (3 still in progress).')).toBeTruthy();
  expect(document.getElementById('offcycle')).not.toBeNull();
 });

 it('opens through a confirmation that lists the starting balances and needs a reason, then redraws the page below the frame',async()=>{
  show({...value,readiness:{total:52,posted:52,inProgress:0},canOpen:true});
  expect(screen.getByTestId('offcycle-readiness').textContent).toBe('Year-end 2026: 52 of 52 reviews handed to Payroll');
  fireEvent.change(screen.getByLabelText('Opens'),{target:{value:'2027-06-01'}});fireEvent.change(screen.getByLabelText('Closes'),{target:{value:'2027-06-30'}});
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Open the off-cycle year'}));});
  expect(actions.preview).toHaveBeenCalledWith({cycleId:'cycle-2026',expectedRevision:0,midyearFrom:'2027-06-01',midyearTo:'2027-06-30'});
  const dialog=screen.getByRole('dialog',{hidden:true});
  expect(within(dialog).getByText('Company CEOs can then raise mid-year and ad hoc recommendations for 2027, and are notified.')).toBeTruthy();
  const balances=within(dialog).getByTestId('offcycle-balances');
  expect(within(balances).getByTestId('offcycle-balance-total').textContent).toMatch(/2,761\.15$/);
  expect(within(balances).getAllByRole('row',{hidden:true})).toHaveLength(6);
  const reason=within(dialog).getByRole('textbox',{hidden:true}) as HTMLTextAreaElement;
  expect(reason.required).toBe(true);expect(reason.minLength).toBe(10);
  fireEvent.change(reason,{target:{value:'Fictional: all year-end reviews are with Payroll'}});
  await act(async()=>{fireEvent.submit(reason.form!);});
  expect(actions.save).toHaveBeenCalledWith({cycleId:'cycle-2026',expectedRevision:0,midyearFrom:'2027-06-01',midyearTo:'2027-06-30'},'Fictional: all year-end reviews are with Payroll','digest-1');
  expect(replace).toHaveBeenCalledWith(`${window.location.pathname}${window.location.search}${window.location.hash}`,{scroll:false});expect(refresh).not.toHaveBeenCalled();
 });

 it('after opening shows since when and saves the mid-year window; earlier years and readers only view',async()=>{
  const opened={...value,readiness:{total:52,posted:52,inProgress:0},opened:{openedAt:'2027-02-15T01:00:00.000Z',revision:1,midyearFrom:'2027-06-01',midyearTo:'2027-06-30'}};
  const {unmount}=show(opened);
  expect(screen.getByTestId('offcycle-open-state').textContent).toBe('Off-cycle budget year 2027:Open (since 15 Feb 2027)');
  expect(screen.queryByRole('button',{name:'Open the off-cycle year'})).toBeNull();
  const save=screen.getByRole('button',{name:'Save mid-year window'}) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Closes'),{target:{value:'2027-07-15'}});
  expect(save.disabled).toBe(false);
  await act(async()=>{fireEvent.click(save);});
  expect(actions.preview).toHaveBeenCalledWith({cycleId:'cycle-2026',expectedRevision:1,midyearFrom:'2027-06-01',midyearTo:'2027-07-15'});
  unmount();
  const view=show({...opened,earlier:true,canEdit:false});
  expect(screen.queryByRole('button')).toBeNull();expect(screen.queryByLabelText('Opens')).toBeNull();
  expect(screen.getByTestId('offcycle-window').textContent).toBe('1 Jun 2027 – 30 Jun 2027');
  expect(screen.getByText('Earlier reward years can be viewed but not changed.')).toBeTruthy();
  view.unmount();
  show({...value,canEdit:false});
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByText('Group Rewards, HR Admin and CTRO change the off-cycle set-up.')).toBeTruthy();
 });

 it.each(Object.keys(copies) as (keyof typeof copies)[])('renders every string in %s',locale=>{
  const view=show({...value,readiness:{total:52,posted:52,inProgress:0},canOpen:true},locale);
  expect(view.container.textContent).not.toMatch(/rewardEligibility\.|offcycle\./);
 });
});

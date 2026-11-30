// @vitest-environment jsdom
/** Boards fc804e8c + ce856fee: Reward Desk › Configuration › Budgets & limits (v42) and Exemptions. Budgets & limits shows
 * v42's four cards in every locale; Group Rewards changes a value and saves it through "Review before saving" (board
 * 60f1fdcd: no second person), with only the changed values sent; CTRO and EC see the same cards read-only; the reset
 * goes through the same review. Exemptions lists the exempt companies, adds one with a required reason and removes one
 * through the review. The reviews already in the approval route keep their version until it is applied. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';import ms from '../messages/ms.json';import zh from '../messages/zh.json';import ta from '../messages/ta.json';import th from '../messages/th.json';import viCopy from '../messages/vi.json';
const actions=vi.hoisted(()=>({preview:vi.fn(),save:vi.fn(),previewReapply:vi.fn(),reapply:vi.fn(),previewExemption:vi.fn(),saveExemption:vi.fn(),push:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:vi.fn(),push:actions.push})}));
vi.mock('../app/admin/rewards/limit-controls/actions',()=>({previewReapplyAction:actions.previewReapply,reapplyAction:actions.reapply}));
vi.mock('../app/admin/rewards/budgets-limits/actions',()=>({previewBudgetsAction:actions.preview,saveBudgetsAction:actions.save}));
vi.mock('../app/admin/rewards/exemptions/actions',()=>({previewExemptionAction:actions.previewExemption,saveExemptionAction:actions.saveExemption}));
import {BudgetsLimitsEditor,type BudgetsLimitsValues} from '../app/admin/rewards/budgets-limits/editor';
import {ExemptionsEditor} from '../app/admin/rewards/exemptions/editor';
import {LimitControlReviews} from '../app/admin/rewards/limit-controls/reviews';
import {baselineRewardLimitValues,rewardBudgetsLimitsKeys} from '../packs/rewards/limit-controls-model';
import {rewardConfigSummary} from '../packs/rewards/config-change-model';

const copies={en,ms,zh,ta,th,vi:viCopy};
const values=Object.fromEntries(rewardBudgetsLimitsKeys.map(k=>[k,baselineRewardLimitValues()[k].value])) as BudgetsLimitsValues;
const months={defaultBp:20000,companies:[{companyId:'00000000-0000-4000-8000-0000000000c1',company:'Fictional PPCH Sdn Bhd',monthsBp:25000}]};
const show=(canEdit:boolean,locale:keyof typeof copies='en')=>render(<NextIntlClientProvider locale={locale} messages={copies[locale]} timeZone="Asia/Kuala_Lumpur" onError={error=>{throw error;}}>
 <BudgetsLimitsEditor year={2026} revision={1} canEdit={canEdit} values={values} targetMonths={months}/></NextIntlClientProvider>);
beforeEach(()=>{HTMLDialogElement.prototype.showModal??=function(this:HTMLDialogElement){this.setAttribute('open','');};HTMLDialogElement.prototype.close??=function(this:HTMLDialogElement){this.removeAttribute('open');};});
afterEach(()=>{cleanup();vi.clearAllMocks();});

describe('Budgets & limits (v42)',()=>{
 it('renders v42\'s four cards in every locale',()=>{
  for(const locale of Object.keys(copies) as (keyof typeof copies)[]){show(false,locale);expect(screen.getAllByRole('region')).toHaveLength(4);cleanup();}
 });
 it('shows the values, totals and company target months read-only for CTRO and EC',()=>{
  show(false);
  expect(screen.queryAllByRole('textbox')).toHaveLength(0);expect(screen.queryByRole('button',{name:/Review before saving/})).toBeNull();
  const standard=screen.getByRole('region',{name:'Standard plan · salary increase pools'});
  expect(within(standard).getByText('7.0%')).toBeTruthy();expect(within(standard).getByText('5%')).toBeTruthy();
  const person=screen.getByRole('region',{name:'Per-person limits and standards'});
  expect(within(person).getByText('16 JG')).toBeTruthy();expect(within(person).getByText('0.9 CR')).toBeTruthy();
  const bonus=screen.getByRole('region',{name:'Bonus budget'});
  expect(within(bonus).getByText('2.00 months')).toBeTruthy();expect(within(bonus).getByText('Fictional PPCH Sdn Bhd')).toBeTruthy();expect(within(bonus).getByText('2.50 months')).toBeTruthy();
 });
 it('sends only the changed values and saves them with the reviewed reason',async()=>{
  const summary=rewardConfigSummary({area:'limit',itemLabel:'Budgets & limits 2026',lines:[{key:'pool.standard.merit:value',label:'Merit pool (Standard plan) · Value',before:'5%',after:'6%'}],highImpact:['released-limit']});
  actions.preview.mockResolvedValue({error:'',review:{summary,digest:'d'.repeat(64)}});actions.save.mockResolvedValue({ok:true,revision:2});
  show(true);
  const merit=within(screen.getByRole('region',{name:'Standard plan · salary increase pools'})).getByLabelText('Merit');
  fireEvent.change(merit,{target:{value:'6'}});
  fireEvent.change(screen.getByLabelText('Successor compulsory from'),{target:{value:'17'}});
  expect(within(screen.getByRole('region',{name:'Standard plan · salary increase pools'})).getByText('8.0%')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Review before saving (2 changes)'}));
  await waitFor(()=>expect(actions.preview).toHaveBeenCalledWith({year:2026,expectedRevision:1,mode:'save',changes:{'pool.standard.merit':600,'promotion.successorFrom':17}}));
  await screen.findByText('A budget limit changes for a review that has already been released.');
  fireEvent.change(screen.getByLabelText('Reason for this change'),{target:{value:'Fictional Group Rewards decision'}});
  fireEvent.click(await screen.findByRole('button',{name:'Save',hidden:true}));
  await waitFor(()=>expect(actions.save).toHaveBeenCalledWith({year:2026,expectedRevision:1,mode:'save',changes:{'pool.standard.merit':600,'promotion.successorFrom':17}},'Fictional Group Rewards decision','d'.repeat(64)));
  await waitFor(()=>expect(actions.push).toHaveBeenCalledWith('/admin/rewards/budgets-limits?year=2026&version=2'));
 });
 it('refuses a value that is not a number before any request, and resets through the review',async()=>{
  show(true);
  fireEvent.change(screen.getByLabelText('Under-utilisation floor'),{target:{value:'eighty'}});
  expect((screen.getByRole('button',{name:'Review before saving (1 change)'}) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole('alert').textContent).toBe('Enter a number of zero or more for each highlighted value.');
  fireEvent.click(screen.getByRole('button',{name:'Discard'}));
  actions.preview.mockResolvedValue({error:'',review:{summary:rewardConfigSummary({area:'limit',itemLabel:'Budgets & limits 2026',lines:[]}),digest:'e'.repeat(64)}});
  fireEvent.click(screen.getByRole('button',{name:'Reset budgets and limits to default'}));
  await waitFor(()=>expect(actions.preview).toHaveBeenCalledWith({year:2026,expectedRevision:1,mode:'reset',changes:{}}));
 });
});

describe('Exemptions (v42)',()=>{
 const rows=[{companyId:'00000000-0000-4000-8000-0000000000a6',company:'Fictional Company 06',businessUnits:'Fictional BU Gamma',stage:'With Executive Chairman',tone:'exc' as const,
  reason:'New acquisition in its integration year',revision:1,legacy:false,lastChange:'Fictional Rewards lead · 01 Dec'}];
 const choices=[{id:'00000000-0000-4000-8000-0000000000a1',name:'Fictional Company 01',revision:0}];
 const list=(canEdit:boolean)=>render(<NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Kuala_Lumpur" onError={error=>{throw error;}}>
  <ExemptionsEditor cycleId="00000000-0000-4000-8000-0000000000f1" canEdit={canEdit} rows={rows} choices={choices}/></NextIntlClientProvider>);
 it('shows the exempt companies with status, reason and last change, read-only for CTRO and EC',()=>{
  list(false);
  const row=screen.getByRole('rowheader',{name:'Fictional Company 06'}).closest('tr')!;
  expect(row.textContent).toContain('With Executive Chairman');expect(row.textContent).toContain('New acquisition in its integration year');expect(row.textContent).toContain('Fictional Rewards lead · 01 Dec');
  expect(screen.queryByRole('button')).toBeNull();
 });
 it('requires a company and a reason, then saves through the review',async()=>{
  const summary=rewardConfigSummary({area:'exemption',itemLabel:'Budget-limit exemption · Fictional Company 01 · Cycle',lines:[{key:'exemption',label:'Budget-limit exemption',before:'Not exempt',after:'Exempt'}]});
  actions.previewExemption.mockResolvedValue({error:'',review:{summary,digest:'f'.repeat(64)}});actions.saveExemption.mockResolvedValue({ok:true,revision:1});
  list(true);
  fireEvent.click(screen.getByRole('button',{name:'Exempt a company from the budget limits'}));
  fireEvent.click(screen.getByRole('button',{name:'Add'}));expect(screen.getByRole('alert').textContent).toBe('Choose a company.');
  fireEvent.change(screen.getByRole('combobox',{name:'Company'}),{target:{value:choices[0].id}});
  fireEvent.change(screen.getByRole('textbox',{name:'Reason'}),{target:{value:'short'}});
  fireEvent.click(screen.getByRole('button',{name:'Add'}));expect(screen.getByRole('alert').textContent).toBe('Give a reason of at least 10 characters.');
  fireEvent.change(screen.getByRole('textbox',{name:'Reason'}),{target:{value:'Fictional acquisition integration year'}});
  fireEvent.click(screen.getByRole('button',{name:'Add'}));
  const input={cycleId:'00000000-0000-4000-8000-0000000000f1',companyId:choices[0].id,active:true,reason:'Fictional acquisition integration year',expectedRevision:0};
  await waitFor(()=>expect(actions.previewExemption).toHaveBeenCalledWith(input));
  fireEvent.click(await screen.findByRole('button',{name:'Save exemption',hidden:true}));
  await waitFor(()=>expect(actions.saveExemption).toHaveBeenCalledWith(input,'Fictional acquisition integration year','f'.repeat(64)));
 });
 it('removes an exemption through the review',async()=>{
  actions.previewExemption.mockResolvedValue({error:'',review:{summary:rewardConfigSummary({area:'exemption',itemLabel:'x',lines:[{key:'exemption',label:'Budget-limit exemption',before:'Exempt',after:'Not exempt'}]}),digest:'a'.repeat(64)}});
  list(true);
  fireEvent.click(screen.getByRole('button',{name:'Remove the exemption for Fictional Company 06'}));
  await waitFor(()=>expect(actions.previewExemption).toHaveBeenCalledWith({cycleId:'00000000-0000-4000-8000-0000000000f1',companyId:rows[0].companyId,active:false,reason:'',expectedRevision:1}));
 });
});

describe('reviews of the reward year',()=>{
 const reviews=[
  {reviewId:'00000000-0000-4000-8000-000000000001',label:'Alpha Fictional · Retail 2026',stage:'draft',released:true,pinned:false,pinnedRevision:null},
  {reviewId:'00000000-0000-4000-8000-000000000002',label:'Beta Fictional · Retail 2026',stage:'ctro',released:true,pinned:true,pinnedRevision:1},
  {reviewId:'00000000-0000-4000-8000-000000000003',label:'Gamma Fictional · Retail 2026',stage:'approved',released:true,pinned:true,pinnedRevision:1},
 ];
 const list=(canEdit:boolean)=>render(<NextIntlClientProvider locale="en" messages={en} onError={error=>{throw error;}}><LimitControlReviews year={2026} revision={2} canEdit={canEdit} reviews={reviews} truncated={false}/></NextIntlClientProvider>);
 it('shows which version each review uses and offers re-application only for reviews in the approval route',()=>{
  list(true);
  expect(within(screen.getByText('Alpha Fictional · Retail 2026').closest('tr')!).getByText('Current (version 2)')).toBeTruthy();
  expect(within(screen.getByText('Beta Fictional · Retail 2026').closest('tr')!).getByText('Version 1')).toBeTruthy();
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  expect(screen.getByRole('checkbox',{name:'Select Beta Fictional · Retail 2026'})).toBeTruthy();
  cleanup();list(false);expect(screen.queryAllByRole('checkbox')).toHaveLength(0);expect(screen.queryByRole('button')).toBeNull();
 });
});

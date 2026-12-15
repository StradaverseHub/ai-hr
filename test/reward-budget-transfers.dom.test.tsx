// @vitest-environment jsdom
/** Board 189d139a — the Team Review budget-sharing panel, rendered: the "Own pool · Transferred in / out · Available"
 * line per plan with its hover list, the transfer list with the buttons each seat may use, and the Transfer budget form
 * (only the companies that may share; whole ringgit; a reason). The server's figures are shown as given; the commands
 * receive only what the person chose. */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
const ports=vi.hoisted(()=>({raise:vi.fn(async()=>({ok:true})),decide:vi.fn(async()=>({ok:true})),reverse:vi.fn(async()=>({ok:true})),redraw:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:vi.fn(),replace:vi.fn(),push:vi.fn()})}));
vi.mock('../lib/action-navigation',()=>({redrawPageKeepingFrame:ports.redraw}));
vi.mock('../app/rewards/[unitId]/team/transfer-actions',()=>({raiseTransferAction:ports.raise,decideTransferAction:ports.decide,reverseTransferAction:ports.reverse}));
import {BudgetTransfers,type BudgetTransfersProps} from '../app/rewards/[unitId]/team/budget-transfers';

const t=en.rewardTeamReview.transfers;
const base:BudgetTransfersProps={unitId:'ux',unitStatus:'draft',budget:'salary',
 lines:[{plan:'standard',ownCents:5000000,inCents:100000,outCents:20000,pendingOutCents:30000,availableCents:1050000},{plan:'h',ownCents:0,inCents:0,outCents:0,pendingOutCents:0,availableCents:0}],
 transfers:[
  {id:'t1',direction:'in',plan:'standard',pool:'merit',amountCents:100000,status:'approved',revision:2,otherCompany:'Fictional Sharing Company Y',otherStatus:'draft',raisedAt:'2026-12-14T00:00:00Z',reason:'Fictional surplus moved in',decisionReason:null},
  {id:'t2',direction:'out',plan:'standard',pool:'promotion',amountCents:30000,status:'requested',revision:1,otherCompany:'Fictional Sharing Company Z',otherStatus:'bg',raisedAt:'2026-12-14T00:00:00Z',reason:'Fictional surplus waiting',decisionReason:null},
 ],
 seat:{raise:true,reverse:true,decide:false},canRaise:true,
 units:[{unitId:'ux',company:'Fictional Sharing Company X',status:'draft',included:true,uploaded:false},{unitId:'uy',company:'Fictional Sharing Company Y',status:'bg',included:true,uploaded:false},
  {unitId:'uz',company:'Fictional Sharing Company Z',status:'draft',included:false,uploaded:false},{unitId:'ug',company:'Fictional Sharing Company G',status:'gr',included:true,uploaded:false}],
};
const show=(props:Partial<BudgetTransfersProps>={})=>render(<NextIntlClientProvider locale="en" messages={en}><BudgetTransfers {...base} {...props}/></NextIntlClientProvider>);
afterEach(()=>{cleanup();vi.clearAllMocks();});

describe('the budget-sharing panel',()=>{
 it('shows each plan\'s own pool, transfers in and out and what is available, with the transfers on hover',()=>{
  show();
  const line=document.querySelector('[data-transfer-line="standard"]') as HTMLElement;
  expect(line.textContent).toContain('Own pool');
  expect(line.textContent).toMatch(/50,000[\s\S]*1,000[\s\S]*200[\s\S]*10,500/);
  expect(line.textContent).toMatch(/300.*waiting for approval/);
  const tip=within(line).getByRole('tooltip',{hidden:true});
  expect(tip.textContent).toContain('in from Fictional Sharing Company Y');
  expect(tip.textContent).toContain('out to Fictional Sharing Company Z');
  expect(within(line).queryAllByText(/Returned/)).toHaveLength(0);
 });
 it('offers reverse to the raising seats and approve or return only to Group Rewards',()=>{
  show();
  const items=screen.getAllByRole('listitem').filter(li=>li.hasAttribute('data-transfer'));
  expect(items).toHaveLength(2);
  expect(within(items[0]).getByText(t.status.approved)).toBeTruthy();
  expect(within(items[1]).getByText(t.status.requested)).toBeTruthy();
  expect(screen.queryByRole('button',{name:t.approve})).toBeNull();
  expect(screen.getAllByRole('button',{name:t.reverse})).toHaveLength(2);
  cleanup();
  show({seat:{raise:false,reverse:false,decide:true},canRaise:false});
  expect(screen.getAllByRole('button',{name:t.approve})).toHaveLength(1);
  expect(screen.queryByRole('button',{name:t.reverse})).toBeNull();
  expect(screen.queryByRole('button',{name:t.raise})).toBeNull();
 });
 it('needs a reason to reverse and sends the transfer\'s revision',async()=>{
  show();
  fireEvent.click(screen.getAllByRole('button',{name:t.reverse})[0]);
  const confirm=screen.getByRole('button',{name:t.confirm.reverse}) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(t.reasonLabel),{target:{value:'Fictional reversal after the plan changed'}});
  expect(confirm.disabled).toBe(false);
  await act(async()=>{fireEvent.click(confirm);});
  expect(ports.reverse).toHaveBeenCalledWith('t1','Fictional reversal after the plan changed',2);
  expect(ports.redraw).toHaveBeenCalled();
 });
 it('raises a transfer between companies that may share, in whole ringgit, with a reason',async()=>{
  show();
  fireEvent.click(screen.getByRole('button',{name:t.raise}));
  const form=screen.getByRole('group',{name:t.formLabel});
  const from=within(form).getByLabelText(t.from) as HTMLSelectElement,to=within(form).getByLabelText(t.to) as HTMLSelectElement;
  // Left-out companies and reviews already with Group Rewards are not offered.
  expect([...from.options].map(o=>o.textContent)).toEqual([t.choose,'Fictional Sharing Company X','Fictional Sharing Company Y']);
  expect(from.value).toBe('ux');
  fireEvent.change(to,{target:{value:'uy'}});
  fireEvent.change(within(form).getByLabelText(t.poolLabel),{target:{value:'special'}});
  fireEvent.change(within(form).getByLabelText(t.amount),{target:{value:'12.50'}});
  fireEvent.change(within(form).getByLabelText(t.reasonLabel),{target:{value:'Fictional surplus for special adjustments'}});
  await act(async()=>{fireEvent.click(within(form).getByRole('button',{name:t.send}));});
  expect(ports.raise).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toBe(t.errors.input);
  fireEvent.change(within(form).getByLabelText(t.amount),{target:{value:'1250'}});
  await act(async()=>{fireEvent.click(within(form).getByRole('button',{name:t.send}));});
  expect(ports.raise).toHaveBeenCalledWith({fromUnitId:'ux',toUnitId:'uy',budget:'salary',plan:'standard',pool:'special',amountRinggit:1250,reason:'Fictional surplus for special adjustments'});
 });
 it('asks no pool for a bonus transfer and shows the server\'s refusal',async()=>{
  ports.raise.mockResolvedValueOnce({ok:false,error:'Only RM 100.00 is available to move from the giving company.'} as never);
  show({budget:'bonus',transfers:[]});
  fireEvent.click(screen.getByRole('button',{name:t.raise}));
  const form=screen.getByRole('group',{name:t.formLabel});
  expect(within(form).queryByLabelText(t.poolLabel)).toBeNull();
  fireEvent.change(within(form).getByLabelText(t.to),{target:{value:'uy'}});
  fireEvent.change(within(form).getByLabelText(t.amount),{target:{value:'500'}});
  fireEvent.change(within(form).getByLabelText(t.reasonLabel),{target:{value:'Fictional bonus surplus moved'}});
  await act(async()=>{fireEvent.click(within(form).getByRole('button',{name:t.send}));});
  expect(ports.raise).toHaveBeenCalledWith(expect.objectContaining({budget:'bonus',pool:null,amountRinggit:500}));
  expect(screen.getByRole('alert').textContent).toContain('Only RM 100.00');
 });
});

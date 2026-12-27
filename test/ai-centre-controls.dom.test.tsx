import {cleanup,render,screen} from '@testing-library/react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {createElement} from 'react';
import en from '../messages/ai-centre/en.json';

const owners=vi.hoisted(()=>({state:vi.fn(),reads:vi.fn(),withTenant:vi.fn(),keys:vi.fn()}));
vi.mock('next/link',()=>({default:({children,...props}:{children:unknown})=>createElement('a',props,children as never)}));
vi.mock('next-intl/server',()=>({getTranslations:async(namespace:string)=>Object.assign((key:string,values?:Record<string,unknown>)=>{
 let text=((namespace==='aiCentre.settings.stop'?en.aiCentre.settings.stop:en.aiCentre.controls) as Record<string,string>)[key]??key;
 for(const [name,value] of Object.entries(values??{}))text=text.replaceAll('{'+name+'}',String(value));
 return text;
},{has:()=>false})}));
vi.mock('../components/ui',()=>({Card:({children,...props}:{children:unknown})=>createElement('section',props,children as never),SectionHeader:({title}:{title:string})=>createElement('h2',null,title),btnGhost:'ghost',btnPrimary:'primary'}));
vi.mock('../db/client',()=>({withTenant:owners.withTenant}));
vi.mock('../core/ai-centre-control',()=>({aiCentreControlState:owners.state}));
vi.mock('../core/ai-centre-inventory',()=>({aiCentreReadControls:owners.reads,aiCentreJobTypes:()=>['daily_digest'],aiCentreFunctions:()=>[
 {key:'read:explain_pay_difference',name:'Pay difference explanation',control:'read',href:'#'},
 {key:'system:validation',name:'Required HR validation',control:'required',href:'#'},
]}));
vi.mock('../core/mandates/mandates',()=>({readMandateKeysTx:owners.keys}));
vi.mock('../app/control-tower/agents/centre-control-actions',()=>({setAiCentreFunctionAction:vi.fn(),setAiCentreJobAction:vi.fn(),setAiCentreStopAction:vi.fn()}));
import {AiCentreFunctions,AiRecurringWork,AiStopControl} from '../app/control-tower/agents/centre-controls';
const session={tenantId:'fixture'} as never;

afterEach(cleanup);
beforeEach(()=>{
 owners.state.mockResolvedValue({stopped:false,generation:0,pending:2});owners.reads.mockResolvedValue(new Map([['read:explain_pay_difference',false]]));
 owners.withTenant.mockResolvedValue([]);
});
describe('Stop all AI, at the top of AI settings',()=>{
 it('says AI can run, stops it in one press, and names the requests already sent',async()=>{
  const {container}=render(await AiStopControl({session,part:'on',ready:true}));
  expect(screen.getByRole('status').textContent).toBe('AI can run');
  const form=screen.getByRole('button',{name:'Stop all AI'}).closest('form')!;
  // The press returns to the part it was made on.
  expect([new FormData(form).get('stopped'),new FormData(form).get('generation'),new FormData(form).get('show')]).toEqual(['true','0','on']);
  expect(screen.getByText(/Unsettled provider requests: 2/)).toBeInTheDocument();
  expect(container.querySelector('[data-ai-centre-state="running"]')).not.toBeNull();
 });
 it('says only that nothing is stopped while there is no AI provider, and can still be stopped',async()=>{
  render(await AiStopControl({session,part:'people',ready:false}));
  expect(screen.getByRole('status').textContent).toBe('Not stopped');expect(screen.getByRole('button',{name:'Stop all AI'})).toBeInTheDocument();
 });
 it('offers resume only after a confirmed stopped state',async()=>{
  owners.state.mockResolvedValue({stopped:true,generation:3,pending:0});
  render(await AiStopControl({session,part:'people',ready:true}));
  expect(screen.getByRole('status').textContent).toBe('All AI is stopped');
  const form=screen.getByRole('button',{name:'Let AI run again'}).closest('form')!;
  expect([new FormData(form).get('stopped'),new FormData(form).get('generation')]).toEqual(['false','3']);
 });
 it('never presents an unreadable control as running or offers a stale resume',async()=>{
  owners.state.mockRejectedValue(Error('unavailable'));
  const {container}=render(await AiStopControl({session,part:'people',ready:true}));
  expect(screen.getByRole('status')).toHaveTextContent(/Control status could not be confirmed/);
  expect(container.querySelector('[data-ai-centre-state="unknown"]')).not.toBeNull();
  expect(container.querySelector('form,button')).toBeNull();
 });
});
describe('every function, in the full technical list',()=>{
 it('renders separate function controls, and no switch for one that is required',async()=>{
  render(await AiCentreFunctions({session}));
  expect(screen.getByRole('button',{name:'Turn on · Pay difference explanation'})).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:/Required HR validation/})).not.toBeInTheDocument();
 });
 it.each([['a missing registration',()=>owners.reads.mockResolvedValue(new Map())],['a failed read',()=>owners.reads.mockRejectedValue(Error('unavailable'))]] as const)('%s is not shown as on, and has no switch',async(_name,arrange)=>{
  arrange();
  render(await AiCentreFunctions({session}));
  expect(screen.getByText(/Control status could not be confirmed/)).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:/Turn (on|off)/})).not.toBeInTheDocument();
 });
});
describe('recurring work, under What is on',()=>{
 it('switches each kind of work on its own, and offers nothing when the state cannot be read',async()=>{
  owners.withTenant.mockResolvedValue([{jobType:'daily_digest',enabled:false,maxValidityDays:90,maxRunsPerDay:1}]);
  render(await AiRecurringWork({session}));
  const form=screen.getByRole('button',{name:'Turn on · daily digest'}).closest('form')!;
  expect([new FormData(form).get('jobType'),new FormData(form).get('enabled')]).toEqual(['daily_digest','true']);
  cleanup();owners.withTenant.mockRejectedValue(Error('unavailable'));
  render(await AiRecurringWork({session}));
  expect(screen.getByRole('status')).toHaveTextContent(/Control status could not be confirmed/);
  expect(screen.queryByRole('button')).toBeNull();
 });
});

/** AI-native S6b — the AI Centre's "Send no names to the AI" switch (app/control-tower/agents/disclosure-control.tsx),
 * RENDERED under the shipping AI Centre catalogues: it states the setting in words, offers the opposite action, posts
 * that value, and offers nothing when the setting could not be read (never a guessed state). Fictional data only. */
import {cleanup,render,screen,waitFor,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {createElement,type FormEvent,type ReactNode} from 'react';
import en from '../messages/ai-centre/en.json';
import ms from '../messages/ai-centre/ms.json';
import ta from '../messages/ai-centre/ta.json';
import th from '../messages/ai-centre/th.json';
import vi_ from '../messages/ai-centre/vi.json';
import zh from '../messages/ai-centre/zh.json';

const CATALOGUES={en,ms,ta,th,vi:vi_,zh} as const;
type Locale=keyof typeof CATALOGUES;
const controlsOf=(loc:Locale)=>(CATALOGUES[loc] as unknown as {aiCentre:{controls:Record<string,string>}}).aiCentre.controls;
const owners=vi.hoisted(()=>({read:vi.fn(),action:vi.fn(),locale:'en' as string,missing:[] as string[],namespaces:[] as string[]}));
vi.mock('next-intl/server',()=>({getTranslations:async(namespace:string)=>{
 owners.namespaces.push(namespace);
 return Object.assign((key:string)=>{
  const text=controlsOf(owners.locale as Locale)[key];
  if(typeof text!=='string'){owners.missing.push(key);return key;}
  return text;
 },{has:()=>true});
}}));
vi.mock('../components/ui',()=>({Card:({children,...props}:{children:ReactNode})=>createElement('section',props,children),SectionHeader:({title}:{title:string})=>createElement('h2',null,title),btnGhost:'ghost',btnPrimary:'primary'}));
vi.mock('../components/action-navigate-form',()=>({ActionNavigateForm:({action,children,...props}:{action:(fd:FormData)=>unknown;children:ReactNode})=>createElement('form',{...props,onSubmit:(event:FormEvent<HTMLFormElement>)=>{event.preventDefault();void action(new FormData(event.currentTarget));}},children)}));
vi.mock('../core/ai-sensitivity',()=>({readAiStrictDisclosure:owners.read}));
vi.mock('../app/control-tower/agents/disclosure-actions',()=>({setAiStrictDisclosureAction:owners.action}));
import {AiStrictDisclosureControl} from '../app/control-tower/agents/disclosure-control';

const session={tenantId:'fixture-tenant',userId:'fixture-user'};
beforeEach(()=>{owners.read.mockReset();owners.action.mockReset();owners.locale='en';owners.missing=[];owners.namespaces=[];});
afterEach(cleanup);

describe('S6b · Send no names to the AI',()=>{
 it.each(Object.keys(CATALOGUES) as Locale[])('%s — off: says so and offers to turn it on',async loc=>{
  owners.locale=loc;owners.read.mockResolvedValue(false);
  const m=controlsOf(loc);
  for(const key of ['strictTitle','strictOn','strictOff','strictHelp','strictTurnOn','strictTurnOff'])expect(m[key]?.trim(),loc+' '+key).toBeTruthy();
  render(await AiStrictDisclosureControl({session}));
  expect(owners.read).toHaveBeenCalledWith(session);
  const card=document.getElementById('ai-strict-disclosure')!;
  expect(within(card).getByRole('heading',{name:m.strictTitle})).toBeTruthy();
  const status=within(card).getByRole('status');
  expect(status.getAttribute('data-ai-strict-disclosure')).toBe('off');expect(status.textContent).toBe(m.strictOff);
  expect(within(card).getByText(m.strictHelp)).toBeTruthy();
  expect(within(card).getByRole('button',{name:m.strictTurnOn})).toBeTruthy();
  expect(within(card).queryByRole('button',{name:m.strictTurnOff})).toBeNull();
  expect((card.querySelector('input[type="hidden"][name="strict"]') as HTMLInputElement).value).toBe('true');
  expect(owners.missing).toEqual([]);
  expect(owners.namespaces).toEqual(['aiCentre.controls']);
 });

 it('on: says so, offers to turn it off and posts strict=false',async()=>{
  owners.read.mockResolvedValue(true);
  const m=controlsOf('en');
  render(await AiStrictDisclosureControl({session}));
  const status=screen.getByRole('status');
  expect(status.getAttribute('data-ai-strict-disclosure')).toBe('on');expect(status.textContent).toBe(m.strictOn);
  await userEvent.setup().click(screen.getByRole('button',{name:m.strictTurnOff}));
  await waitFor(()=>expect(owners.action).toHaveBeenCalledTimes(1));
  expect((owners.action.mock.calls[0][0] as FormData).get('strict')).toBe('false');
 });

 it('unreadable: says it could not be confirmed and offers no switch',async()=>{
  owners.read.mockRejectedValue(Error('unavailable'));
  const m=controlsOf('en');
  render(await AiStrictDisclosureControl({session}));
  const status=screen.getByRole('status');
  expect(status.getAttribute('data-ai-strict-disclosure')).toBe('unknown');expect(status.textContent).toBe(m.unknown);
  expect(screen.queryByRole('button')).toBeNull();
  expect(document.querySelector('form')).toBeNull();
 });
});

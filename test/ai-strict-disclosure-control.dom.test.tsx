/** AI-native S6b — the AI Centre's "Send no names to the AI" switch (app/control-tower/agents/disclosure-control.tsx),
 * one row per company, RENDERED under the shipping AI Centre catalogues: each row names its company, states the setting
 * in words, offers the opposite action and posts that company and value; it offers nothing when the settings could not
 * be read (never a guessed state). Fictional data only. */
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
vi.mock('../core/ai-sensitivity',()=>({readCompanyStrictDisclosure:owners.read}));
vi.mock('../app/control-tower/agents/disclosure-actions',()=>({setAiStrictDisclosureAction:owners.action}));
import {AiStrictDisclosureControl} from '../app/control-tower/agents/disclosure-control';

const session={tenantId:'fixture-tenant',userId:'fixture-user'};
const NORTH={companyId:'00000000-0000-4000-8000-0000000000a1',name:'Fixture North Sdn Bhd',strict:false};
const SOUTH={companyId:'00000000-0000-4000-8000-0000000000b2',name:'Fixture South Sdn Bhd',strict:true};
const rowOf=(companyId:string)=>document.querySelector(`[data-ai-strict-disclosure-company="${companyId}"]`) as HTMLElement;
beforeEach(()=>{owners.read.mockReset();owners.action.mockReset();owners.locale='en';owners.missing=[];owners.namespaces=[];});
afterEach(cleanup);

describe('S6b · Send no names to the AI, per company',()=>{
 it.each(Object.keys(CATALOGUES) as Locale[])('%s — one row per company, each saying its setting and offering the opposite',async loc=>{
  owners.locale=loc;owners.read.mockResolvedValue([NORTH,SOUTH]);
  const m=controlsOf(loc);
  for(const key of ['strictTitle','strictOn','strictOff','strictHelp','strictTurnOn','strictTurnOff','strictNoCompanies','unknown'])expect(m[key]?.trim(),loc+' '+key).toBeTruthy();
  render(await AiStrictDisclosureControl({session}));
  expect(owners.read).toHaveBeenCalledWith(session);
  const card=document.getElementById('ai-strict-disclosure')!;
  expect(within(card).getByRole('heading',{name:m.strictTitle})).toBeTruthy();
  expect(within(card).getByText(m.strictHelp)).toBeTruthy();
  expect(within(card).getAllByRole('listitem')).toHaveLength(2);
  const north=rowOf(NORTH.companyId),south=rowOf(SOUTH.companyId);
  expect(within(north).getByText(NORTH.name)).toBeTruthy();
  const northStatus=within(north).getByRole('status');
  expect(northStatus.getAttribute('data-ai-strict-disclosure')).toBe('off');expect(northStatus.textContent).toBe(m.strictOff);
  expect(within(north).getByRole('button',{name:`${m.strictTurnOn} · ${NORTH.name}`})).toBeTruthy();
  expect((north.querySelector('input[type="hidden"][name="strict"]') as HTMLInputElement).value).toBe('true');
  expect((north.querySelector('input[type="hidden"][name="companyId"]') as HTMLInputElement).value).toBe(NORTH.companyId);
  const southStatus=within(south).getByRole('status');
  expect(southStatus.getAttribute('data-ai-strict-disclosure')).toBe('on');expect(southStatus.textContent).toBe(m.strictOn);
  expect(within(south).getByRole('button',{name:`${m.strictTurnOff} · ${SOUTH.name}`})).toBeTruthy();
  expect(owners.missing).toEqual([]);
  expect(owners.namespaces).toEqual(['aiCentre.controls']);
 });

 it('turning one company off posts that company and strict=false, and nothing for the other',async()=>{
  owners.read.mockResolvedValue([NORTH,SOUTH]);
  const m=controlsOf('en');
  render(await AiStrictDisclosureControl({session}));
  await userEvent.setup().click(screen.getByRole('button',{name:`${m.strictTurnOff} · ${SOUTH.name}`}));
  await waitFor(()=>expect(owners.action).toHaveBeenCalledTimes(1));
  const posted=owners.action.mock.calls[0][0] as FormData;
  expect(posted.get('strict')).toBe('false');expect(posted.get('companyId')).toBe(SOUTH.companyId);
 });

 it('no active company: says so and offers no switch',async()=>{
  owners.read.mockResolvedValue([]);
  const m=controlsOf('en');
  render(await AiStrictDisclosureControl({session}));
  const status=screen.getByRole('status');
  expect(status.getAttribute('data-ai-strict-disclosure')).toBe('none');expect(status.textContent).toBe(m.strictNoCompanies);
  expect(screen.queryByRole('button')).toBeNull();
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

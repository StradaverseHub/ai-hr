/** AI-native S6b — the AI Centre's "Send no names to the AI" switch (app/control-tower/agents/disclosure-control.tsx),
 * RENDERED under the shipping AI Centre catalogues. The companies that have it on are listed, each with its name and the way
 * to turn it off; every other company is chosen in one picker, so a group of 70 stays one short list. A press posts that
 * company and value. It offers nothing when the settings could not be read (never a guessed state). Fictional data only. */
import {cleanup,render,screen,waitFor,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {createElement,type FormEvent,type ReactNode} from 'react';
import {createTranslator} from 'next-intl';
import en from '../messages/ai-centre/en.json';
import ms from '../messages/ai-centre/ms.json';
import ta from '../messages/ai-centre/ta.json';
import th from '../messages/ai-centre/th.json';
import vi_ from '../messages/ai-centre/vi.json';
import zh from '../messages/ai-centre/zh.json';

const CATALOGUES={en,ms,ta,th,vi:vi_,zh} as const;
type Locale=keyof typeof CATALOGUES;
const settingsOf=(loc:Locale)=>(CATALOGUES[loc] as unknown as {aiCentre:{settings:{on:Record<string,string>}}}).aiCentre.settings.on;
const controlsOf=(loc:Locale)=>(CATALOGUES[loc] as unknown as {aiCentre:{controls:Record<string,string>}}).aiCentre.controls;
const owners=vi.hoisted(()=>({read:vi.fn(),action:vi.fn(),locale:'en' as string,missing:[] as string[],namespaces:[] as string[]}));
vi.mock('next-intl/server',()=>({getTranslations:async(namespace:'aiCentre.controls'|'aiCentre.settings.on')=>{
 owners.namespaces.push(namespace);
 // The shipping text through the real formatter, so a plural is read as a person reads it; a missing word is noted.
 return createTranslator({locale:owners.locale,namespace,messages:CATALOGUES[owners.locale as Locale] as never,onError:()=>{},getMessageFallback:({key}:{key:string})=>{owners.missing.push(key);return key;}} as never);
}}));
vi.mock('../components/ui',()=>({Card:({children,...props}:{children:ReactNode})=>createElement('section',props,children),SectionHeader:({title}:{title:string})=>createElement('h2',null,title),btnGhost:'ghost',btnPrimary:'primary',inputCls:'input'}));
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
const EAST={companyId:'00000000-0000-4000-8000-0000000000c3',name:'Fixture East Sdn Bhd',strict:false};
const show=async()=>render(await AiStrictDisclosureControl({session,open:true}));
const picker=()=>document.querySelector('form[data-ai-strict-disclosure="add"]') as HTMLFormElement;

describe('S6b · Send no names to the AI, per company',()=>{
 it.each(Object.keys(CATALOGUES) as Locale[])('%s: lists the companies that have it on, and offers the others in one picker',async loc=>{
  owners.locale=loc;owners.read.mockResolvedValue([NORTH,SOUTH,EAST]);
  const m=controlsOf(loc),o=settingsOf(loc);
  for(const key of ['strictTitle','strictTurnOn','strictTurnOff','strictNoCompanies','unknown'])expect(m[key]?.trim(),loc+' '+key).toBeTruthy();
  for(const key of ['on','strictCount','strictHelp','strictPick','choose'])expect(o[key]?.trim(),loc+' '+key).toBeTruthy();
  await show();
  expect(owners.read).toHaveBeenCalledExactlyOnceWith(session);
  const fold=document.querySelector('details#ai-strict-disclosure') as HTMLDetailsElement;
  expect(fold.open).toBe(true);
  // The heading says how many companies have it on, so nobody has to open it to know.
  expect(fold.querySelector('summary')!.textContent).toContain(m.strictTitle);expect(fold.querySelector('summary')!.textContent).toMatch(/1/);
  expect(within(fold).getAllByRole('listitem')).toHaveLength(1);
  const south=rowOf(SOUTH.companyId);
  expect(within(south).getByText(SOUTH.name,{exact:false})).toBeTruthy();
  const status=within(south).getByRole('status');
  expect(status.getAttribute('data-ai-strict-disclosure')).toBe('on');expect(status.textContent).toBe('· '+o.on);
  expect(within(south).getByRole('button',{name:`${m.strictTurnOff} · ${SOUTH.name}`})).toBeTruthy();
  expect((south.querySelector('input[type="hidden"][name="strict"]') as HTMLInputElement).value).toBe('false');
  expect((south.querySelector('input[type="hidden"][name="companyId"]') as HTMLInputElement).value).toBe(SOUTH.companyId);
  // The picker holds only the companies that do not have it on, and starts on none of them.
  const select=within(picker()).getByRole('combobox') as HTMLSelectElement;
  expect([...select.options].map(option=>[option.value,option.textContent])).toEqual([['',o.choose],[NORTH.companyId,NORTH.name],[EAST.companyId,EAST.name]]);
  expect(select.value).toBe('');expect(select.required).toBe(true);
  expect((picker().querySelector('input[type="hidden"][name="strict"]') as HTMLInputElement).value).toBe('true');
  expect(within(picker()).getByRole('button',{name:m.strictTurnOn})).toBeTruthy();
  expect(owners.missing).toEqual([]);
  expect([...owners.namespaces].sort()).toEqual(['aiCentre.controls','aiCentre.settings.on']);
 });

 it('says all that is withheld: people, the names of leave, claim and pay item types, and an administrator\'s chats',async()=>{
  owners.read.mockResolvedValue([NORTH]);await show();
  expect(document.querySelector('#ai-strict-disclosure')!.textContent).toMatch(/no names of people, or of leave, claim and pay item types/);
  expect(document.querySelector('#ai-strict-disclosure')!.textContent).toMatch(/administrator’s chats/);
 });

 it('waits behind its heading until it is opened',async()=>{
  owners.read.mockResolvedValue([NORTH,SOUTH]);
  render(await AiStrictDisclosureControl({session}));
  expect((document.querySelector('details#ai-strict-disclosure') as HTMLDetailsElement).open).toBe(false);
 });

 it('turning one company off posts that company and strict=false, and nothing for the other',async()=>{
  owners.read.mockResolvedValue([NORTH,SOUTH]);
  const m=controlsOf('en');await show();
  await userEvent.setup().click(screen.getByRole('button',{name:`${m.strictTurnOff} · ${SOUTH.name}`}));
  await waitFor(()=>expect(owners.action).toHaveBeenCalledTimes(1));
  const posted=owners.action.mock.calls[0][0] as FormData;
  expect(posted.get('strict')).toBe('false');expect(posted.get('companyId')).toBe(SOUTH.companyId);
 });

 it('choosing a company in the picker posts that company and strict=true',async()=>{
  owners.read.mockResolvedValue([NORTH,SOUTH,EAST]);
  const m=controlsOf('en'),user=userEvent.setup();await show();
  await user.selectOptions(within(picker()).getByRole('combobox'),EAST.companyId);
  await user.click(within(picker()).getByRole('button',{name:m.strictTurnOn}));
  await waitFor(()=>expect(owners.action).toHaveBeenCalledTimes(1));
  const posted=owners.action.mock.calls[0][0] as FormData;
  expect(posted.get('strict')).toBe('true');expect(posted.get('companyId')).toBe(EAST.companyId);
 });

 it('every company on: no picker; none on: no list',async()=>{
  owners.read.mockResolvedValue([SOUTH]);await show();
  expect(picker()).toBeNull();expect(screen.getAllByRole('listitem')).toHaveLength(1);
  cleanup();owners.read.mockResolvedValue([NORTH]);await show();
  expect(picker()).not.toBeNull();expect(screen.queryByRole('listitem')).toBeNull();
 });

 it('no active company: says so and offers no switch',async()=>{
  owners.read.mockResolvedValue([]);
  const m=controlsOf('en');await show();
  const status=screen.getByRole('status');
  expect(status.getAttribute('data-ai-strict-disclosure')).toBe('none');expect(status.textContent).toBe(m.strictNoCompanies);
  expect(screen.queryByRole('button')).toBeNull();
 });

 it('unreadable: says it could not be confirmed and offers no switch',async()=>{
  owners.read.mockRejectedValue(Error('unavailable'));
  const m=controlsOf('en');await show();
  const status=screen.getByRole('status');
  expect(status.getAttribute('data-ai-strict-disclosure')).toBe('unknown');expect(status.textContent).toBe(m.unknown);
  expect(screen.queryByRole('button')).toBeNull();
  expect(document.querySelector('form')).toBeNull();
 });
});

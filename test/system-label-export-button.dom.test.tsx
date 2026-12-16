import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {render,screen,waitFor,cleanup} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {NextIntlClientProvider} from 'next-intl';
import {SystemLabelExportButton} from '../components/system-label-export-button';
import {SystemLabelScope} from '../components/system-label-scope';
import {LABEL_IMPORT_DEFINITIONS} from '../lib/system-label-definition';
import {ProfileOptionsGrid,type ProfileGridRecord} from '../components/profile-options-grid';
import {SystemLabelsGrid,type GridRecord} from '../components/system-labels-grid';
import {GradeLabelsGrid} from '../components/grade-labels-grid';
import en from '../messages/en.json';import zh from '../messages/zh.json';import ms from '../messages/ms.json';import ta from '../messages/ta.json';import th from '../messages/th.json';import viMessages from '../messages/vi.json';
// The grids page through the address bar and confirm saves with a toast; neither is under test here.
vi.mock('next/navigation',()=>({useRouter:()=>({replace:vi.fn(),push:vi.fn(),refresh:vi.fn()}),useSearchParams:()=>new URLSearchParams('')}));
vi.mock('sonner',()=>({toast:{success:vi.fn(),error:vi.fn()}}));
const fetchMock=vi.fn();
beforeEach(()=>{vi.stubGlobal('fetch',fetchMock);fetchMock.mockReset();});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.restoreAllMocks();});
describe('System Labels Excel download controls',()=>{
 it.each([['en',en],['zh',zh],['ms',ms],['ta',ta],['th',th],['vi',viMessages]] as const)('renders translated Export and scope for all 23 categories in %s',(locale,messages)=>{
  render(<NextIntlClientProvider locale={locale} messages={messages} onError={e=>{throw e;}}>{LABEL_IMPORT_DEFINITIONS.map(d=><SystemLabelExportButton key={d.kind} kind={d.kind}/>)}<SystemLabelScope ids={null}/><SystemLabelScope ids={['a','b']}/></NextIntlClientProvider>);
  expect(screen.getAllByRole('button',{name:messages.systemLabelExchange.export})).toHaveLength(23);
  expect(screen.getByText(messages.systemLabelExchange.global)).toBeTruthy();
 });
 it('disables Export while downloading, shows a safe error and allows retry',async()=>{
  let reject!:(reason:Error)=>void;fetchMock.mockImplementationOnce(()=>new Promise((_,no)=>{reject=no;}));
  render(<NextIntlClientProvider locale="en" messages={en}><SystemLabelExportButton kind="religion"/></NextIntlClientProvider>);
  await userEvent.click(screen.getByRole('button',{name:'Export'}));
  expect(screen.getByRole('button',{name:'Exporting…'}).hasAttribute('disabled')).toBe(true);
  expect(fetchMock).toHaveBeenCalledWith('/admin/settings/system-labels/current-data?kind=religion&inactive=1',{cache:'no-store'});
  reject(new Error('private database credentials must not reach the screen'));
  await waitFor(()=>expect(screen.getByRole('alert').textContent).toBe(en.systemLabelExchange.failed));
  // The alert is set after the await, outside the transition, so it can commit a render before pending clears; wait for the reset.
  await waitFor(()=>expect(screen.getByRole('button',{name:'Export'}).hasAttribute('disabled')).toBe(false));
  expect(screen.queryByText(/credentials/)).toBeNull();
 });
 it('shows the server\'s stated refusal instead of a bare failure',async()=>{
  // Board 2026-11-14: production Positions exports were refused with a reason HR never saw.
  fetchMock.mockResolvedValue({ok:false,status:400,headers:new Headers({'Content-Type':'application/json'}),json:async()=>({error:'The selected lists exceed 7000 rows. Narrow the companies or lists.'})});
  render(<NextIntlClientProvider locale="en" messages={en}><SystemLabelExportButton kind="position"/></NextIntlClientProvider>);
  await userEvent.click(screen.getByRole('button',{name:'Export'}));
  await waitFor(()=>expect(screen.getByRole('alert').textContent).toBe('The selected lists exceed 7000 rows. Narrow the companies or lists.'));
  await waitFor(()=>expect(screen.getByRole('button',{name:'Export'}).hasAttribute('disabled')).toBe(false));
 });
 it('refuses an HTML sign-in response instead of downloading it as an Excel file',async()=>{
  fetchMock.mockResolvedValue({ok:true,headers:new Headers({'Content-Type':'text/html'}),blob:vi.fn()});
  render(<NextIntlClientProvider locale="en" messages={en}><SystemLabelExportButton kind="grades"/></NextIntlClientProvider>);
  await userEvent.click(screen.getByRole('button',{name:'Export'}));
  await waitFor(()=>expect(screen.getByRole('alert').textContent).toBe(en.systemLabelExchange.failed));
 });
});

/** Board c1deede9 — Export downloads exactly the rows on screen: each grid sends its current view. */
describe('Export follows the grid\'s current view',()=>{
 const base='/admin/settings/system-labels/current-data';
 const refused={ok:false,status:400,headers:new Headers({'Content-Type':'application/json'}),json:async()=>({error:'Refused in test.'})};
 const exportUrl=async()=>{
  fetchMock.mockClear();
  await userEvent.click(screen.getByRole('button',{name:en.systemLabelExchange.export}));
  await waitFor(()=>expect(fetchMock).toHaveBeenCalledTimes(1));
  await waitFor(()=>expect(screen.getByRole('button',{name:en.systemLabelExchange.export}).hasAttribute('disabled')).toBe(false));
  return fetchMock.mock.calls[0][0] as string;
 };
 beforeEach(()=>{fetchMock.mockResolvedValue(refused);window.localStorage.clear();});
 it('sends the view as query parameters, and an unfiltered view leaves the address unchanged',async()=>{
  const {unmount}=render(<NextIntlClientProvider locale="ms" messages={ms}><SystemLabelExportButton kind="department" view={{search:'ops & co',status:'active',scope:'company',sort:'label',dir:'desc'}}/></NextIntlClientProvider>);
  await userEvent.click(screen.getByRole('button',{name:ms.systemLabelExchange.export}));
  // The text sort travels with the screen's language, so the server compares names the same way.
  await waitFor(()=>expect(fetchMock).toHaveBeenCalledWith(`${base}?kind=department&inactive=1&search=ops+%26+co&status=active&scope=company&sort=label&dir=desc&locale=ms`,{cache:'no-store'}));
  unmount();fetchMock.mockClear();
  render(<NextIntlClientProvider locale="en" messages={en}><SystemLabelExportButton kind="religion" view={{search:'',status:'all',scope:'all',sort:null,dir:'asc'}}/></NextIntlClientProvider>);
  await userEvent.click(screen.getByRole('button',{name:'Export'}));
  await waitFor(()=>expect(fetchMock).toHaveBeenCalledWith(`${base}?kind=religion&inactive=1`,{cache:'no-store'}));
 });
 it('Profile Options sends its search, status and on-screen order, and the file request matches the rows shown',async()=>{
  const religion:ProfileGridRecord[]=[
   {id:'r1',category:'religion',value:'ISLAM',label:'Islam',description:null,sortOrder:1,isActive:true},
   {id:'r2',category:'religion',value:'HINDU',label:'Hinduism',description:null,sortOrder:4,isActive:true},
   {id:'r3',category:'religion',value:'BUDDHIST',label:'Buddhism',description:null,sortOrder:3,isActive:true},
   {id:'r4',category:'religion',value:'REL_OLD',label:'Animism (old)',description:null,sortOrder:9,isActive:false},
  ];
  const {container}=render(<NextIntlClientProvider locale="en" messages={en}><ProfileOptionsGrid categories={['religion']} data={{religion}} actions={{save:vi.fn(),remove:vi.fn()}}/></NextIntlClientProvider>);
  // The grid always shows its options in Sort Order, so the file is asked for in that order too.
  expect(await exportUrl()).toBe(`${base}?kind=religion&inactive=1&sort=sortOrder&dir=asc`);
  await userEvent.click(screen.getByRole('button',{name:en.admin.profileOptions.filter}));
  await userEvent.type(screen.getByPlaceholderText(en.admin.profileOptions.searchPlaceholder),'ism');
  await userEvent.selectOptions(screen.getByDisplayValue(en.admin.profileOptions.filterAll),'active');
  // A saved option draws its Code as text (test/settings-grid-paging.dom.test.tsx reads it the same way).
  const codes=[...container.querySelectorAll('tbody tr td:first-child')].map(td=>td.querySelector(':scope > span')?.textContent?.trim());
  expect(codes).toEqual(['BUDDHIST','HINDU']);
  expect(await exportUrl()).toBe(`${base}?kind=religion&inactive=1&search=ism&status=active&sort=sortOrder&dir=asc`);
  expect(screen.getByPlaceholderText(en.admin.profileOptions.searchPlaceholder).getAttribute('maxlength')).toBe('200');
 });
 it('Organisation Labels sends Active by default, as the screen shows, and today\'s request once every row is shown',async()=>{
  const department:GridRecord={id:'d1',companyId:'c1',code:'',name:'Finance',title:'',jobFamily:'',label:'FIN',businessUnitId:null,headEmploymentId:null,description:'',
   isGlobal:false,archived:false,inUse:false,assignedCompanyIds:['c1'],createdAt:null,lastUpdatedAt:null,lastUpdatedBy:null};
  const action=vi.fn(async()=>({ok:true as const}));
  render(<NextIntlClientProvider locale="en" messages={en}><SystemLabelsGrid data={{department:[department],position:[],cost_center:[],business_unit:[]}} companies={[{id:'c1',name:'Acme'}]}
   writableCompanyIds={['c1']} isGroupAdmin={false} actions={{save:vi.fn(async()=>({ok:true as const,created:0,updated:0,createdIds:[]})),setCriteria:action,assign:action,unassign:action,copyToCompanies:action}}/></NextIntlClientProvider>);
  expect(await exportUrl()).toBe(`${base}?kind=department&inactive=1&status=active`);
  await userEvent.click(screen.getByRole('button',{name:en.admin.systemLabels.filter}));
  await userEvent.selectOptions(screen.getByDisplayValue(en.admin.systemLabels.filterActive),'all');
  expect(await exportUrl()).toBe(`${base}?kind=department&inactive=1`);
  await userEvent.selectOptions(screen.getByDisplayValue(en.admin.systemLabels.filterAllScope),'global');
  await userEvent.type(screen.getByPlaceholderText(en.admin.systemLabels.searchPlaceholder),'fin');
  expect(await exportUrl()).toBe(`${base}?kind=department&inactive=1&search=fin&scope=global`);
 });
 it('Job Grades sends its Active default and its rank order',async()=>{
  render(<NextIntlClientProvider locale="en" messages={en}><GradeLabelsGrid data={[{id:'g1',code:'G1',name:'Grade 1',description:'',rank:1,archivedAt:null,inUse:false}]}
   actions={{save:vi.fn(async()=>({ok:true as const,created:0,updated:0,createdIds:[]})),remove:vi.fn(async()=>({ok:true as const})),restore:vi.fn()}}/></NextIntlClientProvider>);
  expect(await exportUrl()).toBe(`${base}?kind=grades&inactive=1&status=active&sort=rank&dir=asc`);
 });
});

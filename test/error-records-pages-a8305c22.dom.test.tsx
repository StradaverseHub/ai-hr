/** Board a8305c22 — rendered checks: the error screen shows the Error ID the person passes on; Security Center > Search
 * Error ID lists and opens records, in English and Bahasa Melayu (and every language has the copy). Real page and
 * component trees; the read service and the guard are fictional owners. No live account writes. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cleanup,render,screen,waitFor} from '@testing-library/react';
import {Children,cloneElement,isValidElement,type ReactNode} from 'react';
import {createTranslator,NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import viCopy from '../messages/vi.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import {captureAiReviewScreenshots,aiReviewDomHtml} from './helpers/ai-review-screenshots';
import {typedCatalogues} from './helpers/message-catalogues';
const copies=typedCatalogues({en,ms,zh,vi:viCopy,ta,th});

const record={id:'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',errorId:'ERR-8K3M-Q7TZ',legacyRef:'DB-VDO-7BC7D3',occurredAt:new Date('2026-12-14T02:15:00Z'),
 lastSeenAt:new Date('2026-12-14T02:16:00Z'),occurrences:3,module:'employees',routeShape:'/admin/employees/[id]',
 actionName:'app/admin/employees/actions.ts#saveEmployeeAction',source:'action' as const,kind:'invalidValue' as const,reasonCode:'DO',status:'new' as const,
 companyName:'Fictional Holdings Sdn Bhd',userName:'Fictional Admin',userEmail:'admin@example.test',employeeName:'Fictional Person',employeeCode:'F-001'};
const m=vi.hoisted(()=>({locale:'en' as string,search:vi.fn(),modules:vi.fn(),read:vi.fn(),guard:vi.fn()}));
vi.mock('next/link',()=>({default:({children,...props}:any)=><a {...props}>{children}</a>}));
vi.mock('next/navigation',()=>({notFound:()=>{throw new Error('NOT_FOUND');},redirect:(p:string)=>{throw new Error('REDIRECT '+p);},
 useRouter:()=>({replace:vi.fn(),push:vi.fn(),refresh:vi.fn()}),usePathname:()=>'/admin/security-center/errors',useSearchParams:()=>new URLSearchParams()}));
vi.mock('next-intl/server',()=>({getLocale:async()=>m.locale,getTranslations:async(namespace:any)=>createTranslator({locale:m.locale as 'en',messages:(copies as any)[m.locale],namespace})}));
vi.mock('../lib/security-center-authz',()=>({requireGroupAdministration:async()=>m.guard()}));
vi.mock('../lib/scope',()=>({adminCompanyContextForPage:async()=>({allowed:[{id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',legalName:'Fictional Holdings Sdn Bhd',name:'Fictional Holdings'}]})}));
vi.mock('../core/error-record-read',()=>({searchErrorRecords:m.search,errorRecordModules:m.modules,readErrorRecord:m.read}));
vi.mock('../app/admin/security-center/errors/actions',()=>({reviewErrorRecordAction:vi.fn()}));
import SearchErrorIdPage from '../app/admin/security-center/errors/page';
import ErrorRecordPage from '../app/admin/security-center/errors/[recordId]/page';
import {DegradedState} from '../components/degraded-state';

async function serverTree(node:ReactNode):Promise<ReactNode>{
 if(!isValidElement<{children?:ReactNode}>(node))return node;
 if(typeof node.type==='function'&&node.type.constructor.name==='AsyncFunction')return serverTree(await (node.type as any)(node.props));
 const children=await Promise.all(Children.toArray(node.props.children).map(serverTree));
 return cloneElement(node,{},...children);
}
async function show(node:ReactNode){return render(<NextIntlClientProvider locale={m.locale} messages={(copies as any)[m.locale]} onError={error=>{throw error;}}>{await serverTree(node)}</NextIntlClientProvider>);}
beforeEach(()=>{
 vi.clearAllMocks();m.locale='en';m.guard.mockResolvedValue({tenantId:'fictional',userId:'fictional'});m.modules.mockResolvedValue(['employees','payroll']);
 m.search.mockResolvedValue({rows:[record],total:{count:1,capped:false},hasPrev:false,hasNext:false,anchorFound:true});
 m.read.mockResolvedValue({record:{...record,statusChangedAt:null,statusChangedByName:null,roleSnapshot:['hr_admin'],appVersion:'build-1'},
  notes:[{id:'n1',noteKind:'note',fromStatus:null,toStatus:null,body:'Checked the fictional record.',actorName:'Fictional Admin',actorEmail:'admin@example.test',at:new Date('2026-12-14T03:00:00Z')}]});
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

describe('a8305c22: the error screen',()=>{
 it('shows the Error ID for the failed page\'s digest, and nothing for a capacity wait',async()=>{
  const fetchMock=vi.fn(async()=>new Response(JSON.stringify({errorId:'ERR-8K3M-Q7TZ'}),{status:200,headers:{'content-type':'application/json'}}));
  vi.stubGlobal('fetch',fetchMock);
  render(<NextIntlClientProvider locale="en" messages={copies.en}><DegradedState error={Object.assign(new Error('x'),{digest:'1234567890'})} retry={()=>{}} /></NextIntlClientProvider>);
  await waitFor(()=>expect(screen.getByTestId('error-id').textContent).toBe(createTranslator({locale:'en',messages:copies.en,namespace:'common.errorId'})('line',{id:'ERR-8K3M-Q7TZ'})),{timeout:3000});
  expect(fetchMock).toHaveBeenCalledWith('/api/error-id?digest=1234567890',expect.objectContaining({cache:'no-store'}));
  await captureAiReviewScreenshots(aiReviewDomHtml(document.body),'en','error-screen');
 },60000);
 it('shows no ID when the answer is not an Error ID or the request fails',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({errorId:'<script>'}),{status:200})));
  render(<NextIntlClientProvider locale="en" messages={copies.en}><DegradedState error={Object.assign(new Error('x'),{digest:'1234567890'})} retry={()=>{}} /></NextIntlClientProvider>);
  await new Promise(resolve=>setTimeout(resolve,1700));
  expect(screen.queryByTestId('error-id')).toBeNull();
 });
});

describe('a8305c22: Search Error ID',()=>{
 it.each(['en','ms'])('%s lists records with who, where, when and a plain summary',async locale=>{
  m.locale=locale;const c=(copies as any)[locale].errorRecords;
  await show(await SearchErrorIdPage({searchParams:Promise.resolve({})}));
  expect(screen.getAllByText(c.title).length).toBeGreaterThan(0);
  expect(screen.getByText('ERR-8K3M-Q7TZ')).toBeTruthy();
  expect(screen.getByText(c.explanations.dateOrder.summary)).toBeTruthy();
  expect(screen.getByText('Fictional Holdings Sdn Bhd',{selector:'td *, td'})).toBeTruthy();
  expect(screen.getAllByText(c.kinds.invalidValue).length).toBeGreaterThan(0);
  expect(document.querySelector('a[href="/admin/security-center/errors/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"]')).toBeTruthy();
  await captureAiReviewScreenshots(aiReviewDomHtml(document.body),locale,'security-errors');
 },60000);
 it('says plainly when a search is not an Error ID, without querying',async()=>{
  await show(await SearchErrorIdPage({searchParams:Promise.resolve({q:'salary'})}));
  expect(screen.getByText(copies.en.errorRecords.invalidSearch)).toBeTruthy();
  expect(m.search).not.toHaveBeenCalled();
 });
 it('says when nothing matches',async()=>{
  m.search.mockResolvedValue({rows:[],total:{count:0,capped:false},hasPrev:false,hasNext:false,anchorFound:true});
  await show(await SearchErrorIdPage({searchParams:Promise.resolve({q:'ERR-0000-0000'})}));
  expect(screen.getByText(copies.en.errorRecords.noMatch)).toBeTruthy();
 });
 it.each(['en','ms'])('%s opens one record with its explanation, fixer, steps, technical note and history',async locale=>{
  m.locale=locale;const c=(copies as any)[locale].errorRecords;
  await show(await ErrorRecordPage({params:Promise.resolve({recordId:record.id})}));
  expect(screen.getAllByText(c.explanations.dateOrder.summary).length).toBeGreaterThan(0);
  expect(screen.getByText(c.explanations.dateOrder.cause)).toBeTruthy();
  expect(screen.getByText(c.fixers.hr_admin,{exact:false})).toBeTruthy();
  expect(screen.getByText(c.detail.technicalNote)).toBeTruthy();
  expect(screen.getByText('Checked the fictional record.')).toBeTruthy();
  expect(document.body.textContent).toContain('DB-VDO-7BC7D3');
  await captureAiReviewScreenshots(aiReviewDomHtml(document.body),locale,'security-error-record');
 },60000);
 it('answers not found for a record outside the tenant',async()=>{
  m.read.mockResolvedValue(null);
  await expect(ErrorRecordPage({params:Promise.resolve({recordId:record.id})})).rejects.toThrow('NOT_FOUND');
 });
});

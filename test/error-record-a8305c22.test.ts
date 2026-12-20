/** Board a8305c22 — Error IDs without a database: the ID format and search normalisation, the deterministic derivation
 * (the shown ID is the stored ID), the per-process limits that keep an error storm from becoming a database storm, the
 * closed-value rule (ADR-0146: no message, stack, parameter or query text is logged or recorded), the request hook's
 * classification (with a real Node server for a caller that hangs up), the explanation catalogue in all six languages,
 * and the list filters. All values are invented. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {
 __resetErrorRecorderForTests,__setErrorRecordWriterForTests,deriveErrorId,errorFingerprint,errorRecordWritesSettled,issueErrorId,legacyHexOf,
 moduleOfRoute,storedRoute,ERROR_KINDS,type CaptureRow,
} from '../core/error-record';
import {createServer,request as httpRequest} from 'node:http';
import type {AddressInfo} from 'node:net';
import {recordRequestError,requestErrorKind} from '../core/error-record-request';
import {formatErrorId,normalizeErrorSearch,parseErrorId} from '../lib/error-id';
import {ERROR_EXPLANATION_KEYS,explainError} from '../lib/error-explanations';
import {installErrorRecordContext,noteErrorSubject,runWithErrorContext} from '../lib/error-record-context';
import {publicErrorMessage,publicUnexpectedErrorMessage} from '../lib/public-error';
import {DATABASE_ERROR_REASONS} from '../lib/database-error-token';
import {errorFiltersFromParams} from '../app/admin/security-center/errors/filters';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import vi_ from '../messages/vi.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';

const ID=/^ERR-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
const subject={tenantId:'11111111-1111-4111-8111-111111111111',userId:'22222222-2222-4222-8222-222222222222',roles:['hr_admin','not a role!']};
let writes:{row:CaptureRow;occurrences:number}[]=[];
beforeEach(()=>{writes=[];__resetErrorRecorderForTests();__setErrorRecordWriterForTests(async(_s,row,occurrences)=>{writes.push({row,occurrences});});});
afterEach(async()=>{await errorRecordWritesSettled();__setErrorRecordWriterForTests();__resetErrorRecorderForTests();vi.useRealTimers();vi.restoreAllMocks();});

describe('a8305c22: the Error ID',()=>{
 it('is ERR- and eight Crockford characters, readable aloud',()=>{
  expect(formatErrorId([0,0,0,0,0])).toBe('ERR-0000-0000');
  expect(formatErrorId([255,255,255,255,255])).toBe('ERR-ZZZZ-ZZZZ');
  for(let i=0;i<200;i++)expect(deriveErrorId(errorFingerprint({source:'page',kind:'system',route:`/r${i}`}))).toMatch(ID);
  expect(parseErrorId('Saved nothing. Error ID ERR-8K3M-Q7TZ.')).toBe('ERR-8K3M-Q7TZ');
  expect(parseErrorId('No reference here')).toBeNull();
 });
 it('accepts what people type: any case, missing dash, I/L for 1 and O for 0, and the older references',()=>{
  expect(normalizeErrorSearch(' err-8k3m-q7tz ')).toBe('ERR-8K3M-Q7TZ');
  expect(normalizeErrorSearch('ERR8K3MQ7TZ')).toBe('ERR-8K3M-Q7TZ');
  expect(normalizeErrorSearch('8K3M Q7TZ')).toBe('ERR-8K3M-Q7TZ');
  expect(normalizeErrorSearch('ERR-IL0O-0000')).toBe('ERR-1100-0000');
  expect(normalizeErrorSearch('db-s-7f3a2c')).toBe('DB-S-7F3A2C');
  expect(normalizeErrorSearch('DB-VDO-7BC7D3')).toBe('DB-VDO-7BC7D3');
  expect(normalizeErrorSearch('3F2504E0-4F89-41D3-9A0C-0305E82C3301')).toBe('3f2504e0-4f89-41d3-9a0c-0305e82c3301');
  for(const bad of ['','ERR-UUUU-UUUU','salary 4500',"x' or 1=1 --",'%','ERR-8K3M-Q7T','a'.repeat(65)])expect(normalizeErrorSearch(bad)).toBeNull();
 });
 it('is derived from the failure and the minute, so the shown ID is the stored ID and its DB- reference pairs with it',()=>{
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-12-14T03:00:05Z'));
  const context={kind:'action' as const,route:'/admin/employees',subject};
  const a=issueErrorId({kind:'duplicate',reason:'DU',context,log:false,legacyRef:hex=>`DB-D-${hex}`});
  const b=issueErrorId({kind:'duplicate',reason:'DU',context,log:false,legacyRef:hex=>`DB-D-${hex}`});
  expect(a.errorId).toMatch(ID);expect(a).toEqual(b);
  expect(a.legacyRef).toBe(`DB-D-${legacyHexOf(a.errorId)}`);
  expect(issueErrorId({kind:'duplicate',reason:'DU',context:{...context,subject:{...subject,userId:'33333333-3333-4333-8333-333333333333'}},log:false}).errorId).not.toBe(a.errorId);
  vi.setSystemTime(new Date('2026-12-14T03:01:05Z'));
  expect(issueErrorId({kind:'duplicate',reason:'DU',context,log:false}).errorId).not.toBe(a.errorId);
 });
});

describe('a8305c22: recording never slows the request, and a storm stays small',()=>{
 it('writes after the request\'s own work, with closed values only',async()=>{
  const {errorId}=issueErrorId({kind:'system',context:{kind:'page',route:'/admin/employees/123?salary=4500#x',subject},log:false});
  expect(writes).toEqual([]);
  await errorRecordWritesSettled();
  expect(writes).toHaveLength(1);
  expect(writes[0].row).toMatchObject({errorId,source:'page',kind:'system',module:'employees',route:'/admin/employees/123',roles:['hr_admin']});
 });
 it('turns 1,000 identical failures into one write with a count, and 1,000 different ones into at most 60 a minute',async()=>{
  vi.spyOn(console,'error').mockImplementation(()=>{});
  const context={kind:'page' as const,route:'/payroll',subject};
  for(let i=0;i<1000;i++)issueErrorId({kind:'unexpected',context,log:false});
  await errorRecordWritesSettled();
  expect(writes).toHaveLength(1);
  // The repeats are counted on the next write after the quiet window.
  __resetErrorRecorderForTests();writes=[];
  for(let i=0;i<1000;i++)issueErrorId({kind:'unexpected',context:{...context,route:`/payroll/${i}x`},log:false});
  await errorRecordWritesSettled();
  expect(writes.length).toBeGreaterThan(0);
  expect(writes.length).toBeLessThanOrEqual(60);
 });
 it('logs a failed write as one closed line and still returns the ID',async()=>{
  __setErrorRecordWriterForTests(async()=>{throw new Error('connection refused for 880101-14-5678');});
  const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
  const {errorId}=issueErrorId({kind:'system',context:{kind:'page',route:'/payroll',subject},log:false});
  expect(errorId).toMatch(ID);
  await errorRecordWritesSettled();
  expect(warn.mock.calls).toEqual([[`[error-record ${errorId}] not saved`]]);
 });
 it('records nothing for an assistant (agent) session or a signed-out request, but still issues the ID',async()=>{
  expect(issueErrorId({kind:'system',context:{kind:'page',route:'/',subject:{...subject,agent:{} as never}},log:false}).errorId).toMatch(ID);
  expect(issueErrorId({kind:'system',context:{kind:'page',route:'/login'},log:false}).errorId).toMatch(ID);
  await errorRecordWritesSettled();
  expect(writes).toEqual([]);
 });
});

describe('a8305c22: no private value reaches the log or the record (ADR-0146)',()=>{
 const secrets=['hunter2-password','sk_live_fictional_token','880101-14-5678','RM 12,345.67','5140-1234-5678-9012','person@example.test'];
 const dbError=()=>Object.assign(new Error(`duplicate key value violates unique constraint "employee_ic_unique" Key (ic)=(880101-14-5678) password=hunter2-password`),{
  code:'23505',constraint:'employee_ic_unique',detail:`Key (ic, salary, bank)=(880101-14-5678, RM 12,345.67, 5140-1234-5678-9012)`,
  query:"insert into employee values ('sk_live_fictional_token','person@example.test')",parameters:secrets});
 it('keeps the person\'s message, the server log and the stored record free of the message, parameters and query',async()=>{
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  const shown=runWithErrorContext({kind:'action',route:'/admin/employees/[id]',action:'app/admin/employees/actions.ts#saveEmployeeAction',subject},
   ()=>publicErrorMessage(Object.assign(new Error('Failed query'),{cause:dbError()})));
  await errorRecordWritesSettled();
  const everything=[shown,JSON.stringify(log.mock.calls.map(c=>c.map(String))),JSON.stringify(writes)].join('\n');
  for(const secret of secrets)expect(everything).not.toContain(secret);
  expect(parseErrorId(shown)).toBe(writes[0].row.errorId);
  expect(writes[0].row.legacyRef).toMatch(/^DB-/);
 });
 it('logs an unexpected non-database error for the server log but stores none of it',async()=>{
  vi.spyOn(console,'error').mockImplementation(()=>{});
  const shown=runWithErrorContext({kind:'page',route:'/payroll',subject},()=>publicUnexpectedErrorMessage(new Error('salary RM 12,345.67 for 880101-14-5678')));
  await errorRecordWritesSettled();
  for(const secret of secrets)expect(shown+JSON.stringify(writes)).not.toContain(secret);
 });
});

type Outcome={caught:unknown;ids:(string|undefined)[];completeAtHangUp?:boolean};
const databaseReset=()=>Object.assign(new Error('read ECONNRESET'),{code:'ECONNRESET',errno:-104,syscall:'read'});

/** Runs a real Node server whose handler builds its Request as Next.js 16 does for a route handler (the Node request itself
 *  is the body, read lazily: next/dist/server/web/spec-extension/adapters/next-request.js), reports what reading the body
 *  caught, then records each failure inside the request. 'part' sends a fraction of a promised body and hangs up while it
 *  is read. 'left' sends the whole body, as nginx does once it has buffered it, and hangs up while the handler is still
 *  checking sign-in, before it reads. 'whole' sends the body and stays. */
async function failInsideRequest(send:'part'|'left'|'whole',failures:(caught:unknown)=>unknown[]):Promise<Outcome>{
 installErrorRecordContext();
 let started!:()=>void,done!:(value:Outcome)=>void;
 const reading=new Promise<void>(resolve=>{started=resolve;});
 const result=new Promise<Outcome>(resolve=>{done=resolve;});
 const server=createServer(async(req,res)=>{
  noteErrorSubject(subject);
  const request=new Request('http://127.0.0.1/admin/personnel/search',{method:'POST',body:req as unknown as BodyInit,duplex:'half'} as RequestInit&{duplex:'half'});
  let caught:unknown,completeAtHangUp:boolean|undefined;
  if(send==='left'){
   // The sign-in check: the whole body is in by now, and the caller leaves before the handler gets to read it.
   const gone=new Promise<void>(resolve=>req.once('close',()=>{completeAtHangUp=req.complete;resolve();}));
   await new Promise(resolve=>setImmediate(resolve));started();await gone;
  }
  try{const reader=request.body!.getReader();if(send!=='left')started();for(;;){if((await reader.read()).done)break;}}catch(error){caught=error;}
  done({caught,ids:failures(caught).map(error=>recordRequestError(error,'route')),...(send==='left'?{completeAtHangUp}:{})});
  res.end();
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const body='term=fictional';
 const client=httpRequest({host:'127.0.0.1',port:(server.address() as AddressInfo).port,method:'POST',path:'/admin/personnel/search',
  headers:{'content-type':'application/x-www-form-urlencoded','content-length':String(send==='part'?100_000:body.length)}});
 client.on('error',()=>{});
 client.on('response',response=>response.resume());
 client.write(body);
 if(send==='whole')client.end();else void reading.then(()=>client.destroy());
 try{return await result;}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}

describe('a8305c22: the request hook',()=>{
 it('records failures and leaves Next.js control flow and sign-in redirects alone',()=>{
  expect(requestErrorKind(Object.assign(new Error('x'),{digest:'NEXT_REDIRECT;replace;/x'}))).toBeNull();
  expect(requestErrorKind(Object.assign(new Error('x'),{digest:'NEXT_HTTP_ERROR_FALLBACK;404'}))).toBeNull();
  expect(requestErrorKind(Object.assign(new Error('x'),{digest:'DYNAMIC_SERVER_USAGE'}))).toBeNull();
  expect(requestErrorKind(Object.assign(new Error('aborted'),{name:'AbortError'}))).toBe('timeout');
  expect(requestErrorKind(Object.assign(new Error('x'),{code:'42501'}))).toBe('permission');
  expect(requestErrorKind(new TypeError('boom'))).toBe('unexpected');
  // Outside a request nothing says a caller left, so a reset still reads as a dropped database connection.
  expect(requestErrorKind(Object.assign(new Error('aborted'),{code:'ECONNRESET'}))).toBe('system');
 });
 // 16 Dec 2026, production after prod-2026-12-16.1: a second click on Personnel Search dropped the first request while
 // its body was being read, and Node's own reset (ECONNRESET, no syscall) was recorded as a database "system" failure.
 it('records nothing when the caller hangs up before its request has arrived, but still records real resets',async()=>{
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  const hungUp=await failInsideRequest('part',caught=>[caught,databaseReset()]);
  expect(hungUp.caught).toBeInstanceOf(Error);
  expect(hungUp.caught).toMatchObject({code:'ECONNRESET'});
  expect('syscall' in (hungUp.caught as Error)).toBe(false);
  expect(hungUp.ids[0]).toBeUndefined();
  expect(hungUp.ids[1]).toMatch(ID);
  await errorRecordWritesSettled();
  expect(writes.map(w=>[w.row.errorId,w.row.kind,w.row.route])).toEqual([[hungUp.ids[1],'system','/admin/personnel/search']]);
  expect(log.mock.calls.filter(c=>String(c[0]).startsWith('[error-record'))).toHaveLength(1);
  writes=[];__resetErrorRecorderForTests();log.mockClear();
  // After the whole body was read, neither reset is the caller's: both get an Error ID (one record, the repeat counted later).
  const arrived=await failInsideRequest('whole',()=>[databaseReset(),Object.assign(new Error('aborted'),{code:'ECONNRESET'})]);
  expect(arrived.caught).toBeUndefined();
  expect(arrived.ids).toHaveLength(2);
  for(const id of arrived.ids)expect(id).toMatch(ID);
  await errorRecordWritesSettled();
  expect(writes.map(w=>w.row.kind)).toEqual(['system']);
  expect(log.mock.calls.filter(c=>String(c[0]).startsWith('[error-record'))).toHaveLength(2);
 });
 // The case production actually had: staging and production run behind nginx, which buffers the whole body before passing
 // it on, so the request has fully arrived when the caller leaves during the sign-in check. Node still fails the unread
 // body with its own reset. The first fix (destroyed and incomplete) missed this and recorded it as "system".
 it('records nothing when the caller leaves after the whole request arrived but before its body was read',async()=>{
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  const left=await failInsideRequest('left',caught=>[caught,databaseReset()]);
  expect(left.completeAtHangUp).toBe(true);
  expect(left.caught).toBeInstanceOf(Error);
  expect(left.caught).toMatchObject({code:'ECONNRESET'});
  expect('syscall' in (left.caught as Error)).toBe(false);
  expect(left.ids[0]).toBeUndefined();
  expect(left.ids[1]).toMatch(ID);
  await errorRecordWritesSettled();
  expect(writes.map(w=>[w.row.errorId,w.row.kind,w.row.route])).toEqual([[left.ids[1],'system','/admin/personnel/search']]);
  expect(log.mock.calls.filter(c=>String(c[0]).startsWith('[error-record'))).toHaveLength(1);
 });
 it('names modules by area',()=>{
  expect(moduleOfRoute('/admin/payroll/runs/[id]')).toBe('payroll');
  expect(moduleOfRoute('/api/mobile/v2/leave')).toBe('mobile');
  expect(moduleOfRoute('/me/payslip')).toBe('me');
  expect(moduleOfRoute('/')).toBe('home');
  expect(storedRoute('/x?ic=880101-14-5678')).toBe('/x');
 });
});

describe('a8305c22: explanations',()=>{
 const catalogues={en,ms,zh,vi:vi_,ta,th};
 it('explains every kind and every database reason, with a fixer and a confidence',()=>{
  for(const kind of ERROR_KINDS){const e=explainError(kind,null);expect(ERROR_EXPLANATION_KEYS).toContain(e.key);expect(['hr_admin','system_admin','developer']).toContain(e.fixer);}
  expect(explainError('system',null)).toMatchObject({key:'unknown',confidence:'unknown',fixer:'developer'});
  expect(explainError('job_failed',null)).toMatchObject({confidence:'unknown',fixer:'developer'});
  expect(Object.keys(DATABASE_ERROR_REASONS).length).toBeGreaterThan(0);
 });
 it.each(Object.keys(catalogues))('%s has a summary, cause and steps for every explanation and a label for every value',locale=>{
  const m=(catalogues as Record<string,typeof en>)[locale].errorRecords;
  for(const key of ERROR_EXPLANATION_KEYS){
   const e=(m.explanations as Record<string,{summary:string;cause:string;steps:string}>)[key];
   expect(e,`${locale} ${key}`).toBeTruthy();
   for(const part of [e.summary,e.cause,e.steps])expect(part.trim()).not.toBe('');
  }
  for(const kind of ERROR_KINDS)expect((m.kinds as Record<string,string>)[kind]).toBeTruthy();
 });
});

describe('a8305c22: list filters',()=>{
 it('reads the filters, includes the whole "to" day, and flags a search that is not an Error ID',()=>{
  const {filters,invalidSearch}=errorFiltersFromParams({q:'err-8k3m-q7tz',from:'2026-12-01',to:'2026-12-14',kind:'permission',status:'resolved',order:'oldest'});
  expect(invalidSearch).toBe(false);
  expect(filters).toMatchObject({search:'ERR-8K3M-Q7TZ',kind:'permission',status:'resolved',order:'oldest'});
  expect(filters.to!.getTime()-filters.from!.getTime()).toBe(14*86_400_000);
  expect(errorFiltersFromParams({q:'salary'}).invalidSearch).toBe(true);
  expect(errorFiltersFromParams({kind:'drop table',status:'x'}).filters).not.toHaveProperty('kind','drop table');
 });
});

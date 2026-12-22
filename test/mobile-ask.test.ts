/** AI-native P2-8, Ask on mobile — the route half (lib/mobile-api/ask-routes.ts) and its contract (lib/mobile-api/v2/ask.ts),
 * with the turn itself stubbed (its real run is test/mobile-ask-db.test.ts). Pins: the command names the question and the
 * continuation only; the reply reaches the phone as plain text with the screens it linked, from a closed list; a Leave
 * card reaches it as its summary, without its checkpoint record, digest, confirm key or expiry; a refusal is its code;
 * the route file is the one-line mobileRoute every mobile route is. */
import {readFileSync} from 'node:fs';
import {afterEach,describe,expect,it,vi} from 'vitest';
const turn=vi.hoisted(()=>({askFromMobile:vi.fn(),mobileAskOffered:vi.fn()}));
vi.mock('../app/assistant/turn-stream',()=>turn);
import type {SessionContext} from '../db/client';
import type {ChatChangeCard} from '../core/change-cards/card';
import {askOffered,askOnMobile,askScreenOf,leaveCardOf,plainReply} from '../lib/mobile-api/ask-routes';
import {MobileBadRequest} from '../lib/mobile-api/handler';
import {ASK_CLIENT_TIMEOUT_MS,ASK_DEADLINE_MS,ASK_REFUSALS,AskCommandV2,AskResultV2,MOBILE_PROXY_READ_TIMEOUT_MS} from '../lib/mobile-api/v2/ask';

const S={tenantId:'00000000-0000-4000-8000-000000000001',userId:'00000000-0000-4000-8000-000000000002'} as SessionContext;
const REVIEW='00000000-0000-4000-8000-00000000abcd';
const view=(over:Record<string,unknown>={})=>({leaveType:'Annual Leave',startDate:'2027-01-05',endDate:'2027-01-05',days:1,durationType:'full_day',balanceAfter:11,
 cancelDates:[],outcome:'ok',applicant:null,balanceNow:null,othersAway:null,recommendation:null,remarkRequired:false,reason:'Fictional family trip',otherDates:[],...over});
const askMe=(over:Record<string,unknown>={})=>({answer:'ask_me',cardId:'card-1',action:'leave.apply',contract:'leave.apply',view:view(),createdAt:'2027-01-01T00:00:00.000Z',
 reviewId:REVIEW,shownDigest:'fictional-digest',confirmKey:'fictional-confirm-key',expiresAt:'2027-01-01T00:15:00.000Z',userId:S.userId,tenantId:S.tenantId,...over}) as unknown as ChatChangeCard;
const refuse=(over:Record<string,unknown>={})=>({answer:'refuse',cardId:'card-2',action:'leave.decide_request',contract:'leave.decide_request',
 view:view({applicant:'Fictional Applicant',startDate:'2027-01-05',endDate:'2027-01-07',days:3}),createdAt:'2027-01-01T00:00:00.000Z',href:'/approvals?tab=leave',code:'use_page',...over}) as unknown as ChatChangeCard;
const post=(body:unknown,headers:Record<string,string>={})=>new Request('http://localhost/api/mobile/v2/ask',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});
afterEach(()=>{vi.clearAllMocks();});

describe('the command',()=>{
 it('names the question and the continuation only',()=>{
  expect(AskCommandV2.parse({question:'  How much leave?  '})).toEqual({question:'How much leave?'});
  expect(AskCommandV2.parse({question:'And next month?',continuation:'signed.token'})).toEqual({question:'And next month?',continuation:'signed.token'});
  for(const body of [{},{question:''},{question:'   '},{question:'x'.repeat(2001)},{question:'Hi',companyId:'c'},{question:'Hi',page:{area:'admin'}},
   {question:'Hi',employmentId:'e'},{question:'Hi',continuation:''},{question:'Hi',locale:'zh'}])expect(AskCommandV2.safeParse(body).success,JSON.stringify(body)).toBe(false);
 });
 it('is refused as a bad request before any turn, and a good one runs the turn in the app\'s language',async()=>{
  await expect(askOnMobile(S,post({question:'Hi',companyId:'another'}))).rejects.toBeInstanceOf(MobileBadRequest);
  expect(turn.askFromMobile).not.toHaveBeenCalled();
  turn.askFromMobile.mockResolvedValueOnce({outcome:'refused',code:'not_available'});
  expect(await askOnMobile(S,post({question:'Hi',continuation:'signed.token'},{'accept-language':'ms-MY,ms;q=0.9'}))).toEqual({outcome:'refused',code:'not_available'});
  expect(turn.askFromMobile).toHaveBeenCalledWith(S,{question:'Hi',locale:'ms',continuation:'signed.token',origin:expect.any(Number),deadlineAt:expect.any(Number),
   signal:expect.any(AbortSignal)});
  // The deadline counts from the route's start, and a test may only shorten it.
  const {origin,deadlineAt}=turn.askFromMobile.mock.calls[0][1] as {origin:number;deadlineAt:number};
  expect(deadlineAt-origin).toBe(ASK_DEADLINE_MS);
  turn.askFromMobile.mockResolvedValueOnce({outcome:'refused',code:'took_too_long'});
  expect(await askOnMobile(S,post({question:'Hi'}),120_000)).toEqual({outcome:'refused',code:'took_too_long'});
  const longer=turn.askFromMobile.mock.calls[1][1] as {origin:number;deadlineAt:number};
  expect(longer.deadlineAt-longer.origin).toBe(ASK_DEADLINE_MS);
 });
});

describe('the reply',()=>{
 it('is plain text: a link keeps its words and gives its screen once, in order; any other page stays words',()=>{
  expect(plainReply('## Leave\nSee **your balance** on [My Leave](/leave), then [Approvals](/approvals?tab=leave), [My Leave](/leave/) and [Payroll](/payroll/runs).\n- `one`'))
   .toEqual({reply:'Leave\nSee your balance on My Leave, then Approvals, My Leave and Payroll.\n- one',links:[{screen:'leave'},{screen:'approvals'}]});
  expect(plainReply('Nothing linked.')).toEqual({reply:'Nothing linked.',links:[]});
 });
 it('maps only same-app paths it lists',()=>{
  expect(['/leave','/leave/history','/approvals','/me/payslip','/me','/attendance/request-status'].map(askScreenOf))
   .toEqual(['leave','leaveHistory','approvals','pay','profile','attendanceRequests']);
  for(const href of ['//evil.test/leave','https://hr.test/leave','leave','/\\leave','/claims','/constructor','/__proto__','/'])expect(askScreenOf(href),href).toBeNull();
 });
});

describe('Leave cards (D3)',()=>{
 it('reach the phone as their summary, never their record, digest, key or the person\'s reason',()=>{
  const prepared=leaveCardOf(askMe());
  expect(prepared).toEqual({kind:'apply',answer:'confirm',leaveType:'Annual Leave',startDate:'2027-01-05',endDate:'2027-01-05',days:1,cancelDates:[],applicant:null,destination:null});
  expect(leaveCardOf(refuse())).toEqual({kind:'decide',answer:'page',leaveType:'Annual Leave',startDate:'2027-01-05',endDate:'2027-01-07',days:3,cancelDates:[],
   applicant:'Fictional Applicant',destination:{screen:'approvals'}});
  expect(leaveCardOf(refuse({href:'/leave/admin'})).destination).toBeNull();
  expect(leaveCardOf(askMe({action:'leave.request_cancellation',contract:'leave.request_cancellation',view:view({cancelDates:['2027-01-06']})})))
   .toMatchObject({kind:'giveBack',cancelDates:['2027-01-06']});
  expect(leaveCardOf(askMe({action:'leave.cancel_own_request',contract:'leave.cancel_own_request'})).kind).toBe('withdraw');
 });
 it('answer as the contract allows, with nothing of the checkpoint on the wire',async()=>{
  turn.askFromMobile.mockResolvedValueOnce({outcome:'answered',reply:'A card is ready on [My Leave](/leave).',changes:[askMe(),refuse()],privacyNotice:'strict',continuation:'signed.next'});
  const answered=await askOnMobile(S,post({question:'Apply annual leave on 5 January.'}));
  expect(AskResultV2.parse(answered)).toEqual(answered);
  expect(answered).toMatchObject({outcome:'answered',reply:'A card is ready on My Leave.',links:[{screen:'leave'}],privacyNotice:'strict',continuation:'signed.next'});
  const wire=JSON.stringify(answered);
  for(const held of [REVIEW,'fictional-digest','fictional-confirm-key','reviewId','shownDigest','confirmKey','expiresAt','card-1','Fictional family trip',S.tenantId,S.userId,'balanceAfter'])
   expect(wire,held).not.toContain(held);
 });
});

describe('the deadline and the proxy',()=>{
 it('keeps the turn\'s deadline and the app\'s wait inside the installation proxy\'s read timeout on /api/mobile/',()=>{
  const conf=readFileSync('deploy/internal-auth/abuse-mobile-location.conf','utf8');
  const timeouts=[...conf.matchAll(/^\s*proxy_read_timeout\s+(\d+)s\s*;/gm)].map(match=>Number(match[1])*1000);
  expect(timeouts).toEqual([MOBILE_PROXY_READ_TIMEOUT_MS]);
  expect(ASK_DEADLINE_MS).toBe(38_000);
  expect(ASK_CLIENT_TIMEOUT_MS).toBeGreaterThan(ASK_DEADLINE_MS);
  expect(ASK_CLIENT_TIMEOUT_MS).toBeLessThan(MOBILE_PROXY_READ_TIMEOUT_MS);
  // No app command waits as long as the proxy (mobile/lib/api.ts), and Ask's own wait is allowed.
  const longest=Number(/const LONG_COMMAND_MAX_MS=([\d_]+);/.exec(readFileSync('mobile/lib/api.ts','utf8'))?.[1].replace(/_/g,''));
  expect(longest).toBeLessThan(MOBILE_PROXY_READ_TIMEOUT_MS);
  expect(longest).toBeGreaterThanOrEqual(ASK_CLIENT_TIMEOUT_MS);
 });
});

describe('the contract and the route',()=>{
 it('refuses a code it does not list, and lists the turn\'s own codes and not_available',()=>{
  expect([...ASK_REFUSALS].sort()).toEqual(['ai_control','budget_daily','budget_monthly','continuation_invalid','invalid_question','not_available','not_configured',
   'protected_input','provider_error','provider_not_compliant','took_too_long']);
  expect(AskResultV2.safeParse({outcome:'refused',code:'old_chat'}).success).toBe(false);
  expect(AskResultV2.safeParse({outcome:'answered',reply:'Hi',links:[{screen:'admin'}],cards:[],privacyNotice:null,continuation:'t'}).success).toBe(false);
 });
 it('Home asks the same Ask path whether to offer Ask',async()=>{
  turn.mobileAskOffered.mockResolvedValueOnce(true);
  expect(await askOffered(S)).toBe(true);
  expect(turn.mobileAskOffered).toHaveBeenCalledWith(S);
 });
 it('the route is one mobileRoute line, like every mobile route',()=>{
  const source=readFileSync('app/api/mobile/v2/ask/route.ts','utf8');
  expect(source).toMatch(/^export const POST = mobileRoute\(AskResultV2, askOnMobile\);$/m);
  expect(source).not.toMatch(/getSession|getMobileSession|cookies\(/);
 });
});

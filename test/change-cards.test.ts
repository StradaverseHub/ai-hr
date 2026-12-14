/** AI-native rebuild, slice S3b — a chat change card and its confirm token, without a database.
 *
 *  1. The token (core/change-cards/token.ts) opens only for the card's own tenant and login, never for an agent; one
 *     changed bit, another secret, no secret, another prefix or an extra part is refused as invalid; past the record's
 *     expiry it is refused as expired. Nothing of the card (record id, digest, confirm key, contract) is readable in it,
 *     and two tokens of one card share no bytes.
 *  2. The card validator (core/change-cards/card.ts) the sealed turn card calls takes only what the renderer reads.
 *  3. The converted kinds agree everywhere: the action registry's checkpoint contracts are the card's, each a bound
 *     change of the Leave pack whose human inputs the card knows; nothing else in the registry names the checkpoint.
 * Fictional values only. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import '../packs/register-tools';
import {toolByName} from '../core/tool-contract';
import {AGENT_ACTIONS} from '../lib/ai/agent-action-registry';
import {CHANGE_CARD_HUMAN_INPUTS,CHAT_CHANGE_CONTRACTS,changeCardPrepared,emptyChangeCardView,isChatChangeAction,isChatChangeCard,MAX_CHANGE_CARDS,
 type ChatChangeAsk,type ChatChangeRefusal} from '../core/change-cards/card';
import {ChangeCardTokenRefused,openChangeCard,sealChangeCard} from '../core/change-cards/token';

const TENANT='00000000-0000-4000-8000-00000000c0aa',OTHER_TENANT='00000000-0000-4000-8000-00000000c0ab';
const USER='00000000-0000-4000-8000-00000000c0bb',OTHER_USER='00000000-0000-4000-8000-00000000c0bc';
const me:SessionContext={tenantId:TENANT,userId:USER,personId:'00000000-0000-4000-8000-00000000c0cc',roles:['employee'],grants:[{role:'employee',companyId:null}]};
const NOW=Date.UTC(2026,11,15,2,0,0);
const ASK:ChatChangeAsk=Object.freeze({cardId:'00000000-0000-4000-8000-00000000c0d1',action:'approvals.leave.decide',contract:'leave.decide_request',answer:'ask_me',
 tenantId:TENANT,userId:USER,reviewId:'00000000-0000-4000-8000-00000000c0d2',shownDigest:'e'.repeat(64),confirmKey:'00000000-0000-4000-8000-00000000c0d3',
 createdAt:new Date(NOW).toISOString(),expiresAt:new Date(NOW+30*60_000).toISOString(),humanInputs:['decision','rejectReason'],href:'/approvals',
 view:{...emptyChangeCardView('decision_if_confirmed'),applicant:'Fictional Card Applicant',leaveType:'Annual Leave',startDate:'2026-12-18',endDate:'2026-12-18',days:1,
  recommendation:{verdict:'needs_review',failedRules:[{check:'team_coverage',blocking:false,ruleVersion:'fixture-1'}]}}}) as ChatChangeAsk;
const REFUSAL:ChatChangeRefusal=Object.freeze({cardId:'00000000-0000-4000-8000-00000000c0d4',action:'leave.cancel',contract:'leave.request_cancellation',answer:'refuse',
 code:'use_leave_page',href:'/leave',createdAt:new Date(NOW).toISOString(),view:emptyChangeCardView('give_back_requested')}) as ChatChangeRefusal;
const refusedAs=(reason:'invalid'|'expired',run:()=>unknown)=>{
 try{run();}catch(error){expect(error).toBeInstanceOf(ChangeCardTokenRefused);expect((error as ChangeCardTokenRefused).reason).toBe(reason);return;}
 throw Error('Expected the token to be refused as '+reason+'.');
};

beforeEach(()=>{vi.stubEnv('TERAS_PROPOSAL_SECRET','fictional-change-card-secret-0123456789abcdef');});
afterEach(()=>{vi.unstubAllEnvs();});

describe('the confirm token of a change card',()=>{
 it('opens only for its own tenant and login, and gives back what confirm needs',()=>{
  const token=sealChangeCard(ASK);
  expect(token).toMatch(/^cc1\.[\w-]{16}\.[\w-]+\.[\w-]{22}$/);
  expect(openChangeCard(me,token,NOW)).toEqual({reviewId:ASK.reviewId,contract:'leave.decide_request',shownDigest:ASK.shownDigest,confirmKey:ASK.confirmKey,
   expiresAt:Date.parse(ASK.expiresAt),humanInputs:['decision','rejectReason']});
  refusedAs('invalid',()=>openChangeCard({...me,userId:OTHER_USER},token,NOW));
  refusedAs('invalid',()=>openChangeCard({...me,tenantId:OTHER_TENANT},token,NOW));
  refusedAs('invalid',()=>openChangeCard({...me,userId:undefined} as unknown as SessionContext,token,NOW));
  // An agent's session never confirms a card, even one sealed to its tenant and login.
  refusedAs('invalid',()=>openChangeCard({...me,agent:{principalId:'00000000-0000-4000-8000-00000000c0ee'}} as unknown as SessionContext,token,NOW));
 });
 it('carries nothing readable, and two tokens of one card share no bytes',()=>{
  const token=sealChangeCard(ASK);
  const readable=[token,...token.split('.').map(part=>Buffer.from(part,'base64url').toString('latin1'))].join('\n');
  expect(readable).not.toMatch(/00000000-0000-4000-8000-00000000c0d[123]|e{64}|leave\.decide_request|decision|rejectReason|Fictional/);
  expect(sealChangeCard(ASK).split('.')[2]).not.toBe(token.split('.')[2]);
 });
 it('is refused once changed, under another or no secret, and past the record\'s expiry',()=>{
  const token=sealChangeCard(ASK),[prefix,iv,sealed,tag]=token.split('.');
  const flipped=Buffer.from(sealed,'base64url');flipped[5]^=1;
  refusedAs('invalid',()=>openChangeCard(me,[prefix,iv,flipped.toString('base64url'),tag].join('.'),NOW));
  refusedAs('invalid',()=>openChangeCard(me,[prefix,iv,sealed,(tag[0]==='A'?'B':'A')+tag.slice(1)].join('.'),NOW));
  refusedAs('invalid',()=>openChangeCard(me,[prefix,(iv[0]==='A'?'B':'A')+iv.slice(1),sealed,tag].join('.'),NOW));
  refusedAs('invalid',()=>openChangeCard(me,['tk2',iv,sealed,tag].join('.'),NOW));
  refusedAs('invalid',()=>openChangeCard(me,token+'.extra',NOW));
  refusedAs('invalid',()=>openChangeCard(me,[prefix,iv,sealed].join('.'),NOW));
  for(const value of [undefined,null,42,'',{token},'x'.repeat(4001)])refusedAs('invalid',()=>openChangeCard(me,value,NOW));
  expect(openChangeCard(me,token,Date.parse(ASK.expiresAt)-1).reviewId).toBe(ASK.reviewId);
  refusedAs('expired',()=>openChangeCard(me,token,Date.parse(ASK.expiresAt)));
  vi.stubEnv('TERAS_PROPOSAL_SECRET','another-fictional-change-card-secret-0123456789');refusedAs('invalid',()=>openChangeCard(me,token,NOW));
  vi.stubEnv('TERAS_PROPOSAL_SECRET','too-short');refusedAs('invalid',()=>openChangeCard(me,token,NOW));refusedAs('invalid',()=>sealChangeCard(ASK));
  vi.stubEnv('TERAS_PROPOSAL_SECRET','');refusedAs('invalid',()=>sealChangeCard(ASK));
 });
 it('is sealed only for a valid "ask me" card',()=>{
  refusedAs('invalid',()=>sealChangeCard(REFUSAL as unknown as ChatChangeAsk));
  refusedAs('invalid',()=>sealChangeCard({...ASK,reviewId:'not-a-record'}));
  refusedAs('invalid',()=>sealChangeCard({...ASK,humanInputs:['decision','leaveRequestId']} as unknown as ChatChangeAsk));
 });
});

describe('the card the renderer reads',()=>{
 it('takes a valid "ask me" card and a refusal, and nothing out of shape',()=>{
  expect(isChatChangeCard(ASK)).toBe(true);expect(isChatChangeCard(REFUSAL)).toBe(true);
  const bad:readonly unknown[]=[null,[],'card',{...ASK,cardId:'x'},{...ASK,action:'leave.edit'},{...ASK,contract:'leave.apply'},{...ASK,answer:'do_it'},
   {...ASK,tenantId:'x'},{...ASK,userId:null},{...ASK,shownDigest:'E'.repeat(64)},{...ASK,confirmKey:'x'},{...ASK,expiresAt:'soon'},{...ASK,createdAt:42},
   {...ASK,href:'//elsewhere.example'},{...ASK,href:'https://elsewhere.example/leave'},{...ASK,href:'/leave\\x'},{...ASK,href:'/'+'x'.repeat(300)},
   {...ASK,humanInputs:'decision'},{...ASK,view:null},{...ASK,view:{...ASK.view,startDate:'18 Dec'}},{...ASK,view:{...ASK.view,cancelDates:['2026-12-18'],otherDates:['a']}},
   {...ASK,view:{...ASK.view,recommendation:{verdict:'approve',failedRules:[]}}},{...ASK,view:{...ASK.view,remarkRequired:'no'}},
   // Only the recommender's own checks: the panel names each by its key.
   {...ASK,view:{...ASK.view,recommendation:{verdict:'needs_review',failedRules:[{check:'made_up_check',blocking:false,ruleVersion:null}]}}},
   {...ASK,view:{...ASK.view,reason:'x'.repeat(2001)}},{...REFUSAL,code:null}];
  for(const value of bad)expect(isChatChangeCard(value),JSON.stringify(value).slice(0,120)).toBe(false);
  expect(MAX_CHANGE_CARDS).toBe(8);
 });
 it('says a card was prepared for an "ask me" card, or a leave application only its form can take',()=>{
  expect(changeCardPrepared(ASK)).toBe(true);expect(changeCardPrepared(REFUSAL)).toBe(false);
  expect(changeCardPrepared({...REFUSAL,action:'leave.apply',contract:'leave.apply'} as ChatChangeRefusal)).toBe(true);
 });
});

describe('the converted kinds agree everywhere',()=>{
 it('maps each converted registry action to bound Leave changes whose human inputs the card knows',()=>{
  const registered=AGENT_ACTIONS.filter(action=>'checkpoint' in action&&action.checkpoint)
   .map(action=>[action.id,[...(action as unknown as {checkpoint:{contracts:readonly string[]}}).checkpoint.contracts]] as const);
  expect(Object.fromEntries(registered)).toEqual(Object.fromEntries(Object.entries(CHAT_CHANGE_CONTRACTS).map(([action,contracts])=>[action,[...contracts]])));
  for(const [action,contracts] of Object.entries(CHAT_CHANGE_CONTRACTS)){
   expect(isChatChangeAction(action)).toBe(true);
   for(const name of contracts){
    const contract=toolByName(name);
    expect(contract,name).toBeDefined();
    expect({pack:contract!.pack,effect:contract!.effect,steps:contract!.change?.steps},name).toEqual({pack:'leave',effect:'change',steps:'bound'});
    for(const input of contract!.change!.humanInputs)expect(CHANGE_CARD_HUMAN_INPUTS,name+' '+input).toContain(input);
   }
  }
  expect(isChatChangeAction('leave.edit')).toBe(false);expect(isChatChangeAction('approvals.claims.decide')).toBe(false);
 });
});

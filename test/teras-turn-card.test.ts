/** AI-native S5 (S5 design §4) — the sealed card of a streamed turn (core/teras-wiring/turn-card.ts): what the streamed
 * route's `done` event carries for the chat command to render the card from. It holds only the renderer's inputs, the
 * privacy notice flag included, never the trace, the model-side turn or the continuation. S5 review: the browser can
 * read none of it (the reply, a proposal's id or token); it is bound to one tenant and one login, lasts ten minutes and
 * is refused when tampered with, copied to another login or issued without the secret. Every field is checked again
 * on the way in. No database, no provider; fictional values only. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import type {ConversationTurn} from '../core/teras-wiring/turn';
import {issueTurnCard,TURN_CARD_TTL_MS,turnCardOf,TurnCardRefused,verifyTurnCard,type TurnCard} from '../core/teras-wiring/turn-card';

const TENANT_A='00000000-0000-4000-8000-0000000000aa',TENANT_B='00000000-0000-4000-8000-0000000000ab';
const employee:SessionContext={tenantId:TENANT_A,userId:'00000000-0000-4000-8000-0000000000bb',personId:'00000000-0000-4000-8000-0000000000cc',roles:['employee'],grants:[{role:'employee',companyId:null}]};
const otherTenant:SessionContext={...employee,tenantId:TENANT_B};
const otherLogin:SessionContext={...employee,userId:'00000000-0000-4000-8000-0000000000be',personId:'00000000-0000-4000-8000-0000000000ce'};
const NOW=Date.UTC(2026,10,2,4,0,0);
const TURN=Object.freeze({turnId:'00000000-0000-4000-8000-0000000000f1',reply:'Fictional Colleague Mei is on Annual Leave this week.',mode:'answer',slot:null,
 suggestion:{action:'leave.apply',reviewRoute:'/leave/apply',inlineCard:true},
 proposals:[{body:{id:'00000000-0000-4000-8000-0000000000f2'},token:'fictional-proposal-token'}],reads:['who_is_away'],
 sensitive:false,refused:false,crisis:false,fallback:false,caseRoute:null,privacyNotice:'strict',
 continuation:'fictional-continuation',trace:{fictional:'trace'},modelTurn:[{role:'assistant',content:'{{T1}} is on {{T2}} this week.'}]}) as unknown as ConversationTurn;
const card=():TurnCard=>turnCardOf(TURN);
const forged=(value:Partial<Record<keyof TurnCard,unknown>>)=>({...card(),...value}) as unknown as TurnCard;
const refused=(run:()=>unknown)=>expect(run).toThrow(TurnCardRefused);

beforeEach(()=>{vi.stubEnv('TERAS_PROPOSAL_SECRET','fictional-turn-card-secret-0123456789abcdef');});
afterEach(()=>{vi.unstubAllEnvs();});

describe('the card a streamed turn ends with',()=>{
 it('carries only what the reply renderer shows, the privacy notice flag included',()=>{
  expect(Object.keys(card()).sort()).toEqual(['caseRoute','crisis','fallback','mode','privacyNotice','proposals','reads','refused','reply','sensitive','slot','suggestion','turnId']);
  const token=issueTurnCard(employee,card(),NOW);
  expect(token).toMatch(/^tk2\.[\w-]{16}\.[\w-]+\.[\w-]{22}$/);
  // Sealed: nothing of the card is readable in the token, in any of its parts.
  const readable=[token,...token.split('.').map(part=>Buffer.from(part,'base64url').toString('latin1'))].join('\n');
  expect(readable).not.toMatch(/Fictional Colleague|00000000-0000-4000-8000-0000000000f2|fictional-proposal-token|who_is_away|strict|leave\.apply/);
  // Two cards of the same turn do not even share their bytes.
  expect(issueTurnCard(employee,card(),NOW).split('.')[2]).not.toBe(token.split('.')[2]);
  // Never the trace, the model-side turn (its placeholders) or the continuation, even once opened.
  expect(JSON.stringify(verifyTurnCard(employee,token,NOW+1))).not.toMatch(/fictional-continuation|"trace"|modelTurn|\{\{T\d/);
  expect(verifyTurnCard(employee,token,NOW+1)).toEqual(card());
  expect(verifyTurnCard(employee,token,NOW+1).privacyNotice).toBe('strict');
  for(const privacyNotice of [null,'unavailable'] as const)expect(verifyTurnCard(employee,issueTurnCard(employee,forged({privacyNotice}),NOW),NOW).privacyNotice).toBe(privacyNotice);
 });
 it('is refused for another tenant or login, after ten minutes, or once changed',()=>{
  const token=issueTurnCard(employee,card(),NOW);
  refused(()=>verifyTurnCard(otherTenant,token,NOW));refused(()=>verifyTurnCard(otherLogin,token,NOW));
  refused(()=>verifyTurnCard({...employee,userId:undefined} as unknown as SessionContext,token,NOW));
  expect(verifyTurnCard(employee,token,NOW+TURN_CARD_TTL_MS-1).turnId).toBe(TURN.turnId);
  refused(()=>verifyTurnCard(employee,token,NOW+TURN_CARD_TTL_MS));
  // Issued in the future (a clock set ahead) is not stretched past its ten minutes.
  refused(()=>verifyTurnCard(employee,issueTurnCard(employee,card(),NOW+TURN_CARD_TTL_MS+60_000),NOW));
  const [prefix,iv,sealed,tag]=token.split('.');
  const flipped=Buffer.from(sealed,'base64url');flipped[10]^=1;
  refused(()=>verifyTurnCard(employee,[prefix,iv,flipped.toString('base64url'),tag].join('.'),NOW));
  refused(()=>verifyTurnCard(employee,[prefix,iv,sealed,(tag[0]==='A'?'B':'A')+tag.slice(1)].join('.'),NOW));
  refused(()=>verifyTurnCard(employee,[prefix,(iv[0]==='A'?'B':'A')+iv.slice(1),sealed,tag].join('.'),NOW));
  refused(()=>verifyTurnCard(employee,[prefix,iv,sealed].join('.'),NOW));
  refused(()=>verifyTurnCard(employee,['tk1',iv,sealed,tag].join('.'),NOW));
  refused(()=>verifyTurnCard(employee,token+'.extra',NOW));
  for(const value of [undefined,null,42,'',{token}])refused(()=>verifyTurnCard(employee,value,NOW));
 });
 it('is neither issued nor accepted without the secret, and another secret\'s card is refused',()=>{
  const token=issueTurnCard(employee,card(),NOW);
  vi.stubEnv('TERAS_PROPOSAL_SECRET','');refused(()=>issueTurnCard(employee,card(),NOW));refused(()=>verifyTurnCard(employee,token,NOW));
  vi.stubEnv('TERAS_PROPOSAL_SECRET','too-short');refused(()=>verifyTurnCard(employee,token,NOW));
  vi.stubEnv('TERAS_PROPOSAL_SECRET','another-fictional-turn-card-secret-0123456789');refused(()=>verifyTurnCard(employee,token,NOW));
 });
 it('checks every field the renderer reads, even on a card it sealed',()=>{
  const bad:readonly Partial<Record<keyof TurnCard,unknown>>[]=[
   {turnId:'not-a-turn'},{turnId:42},{reply:42},{reply:'x'.repeat(70_001)},{mode:7},{slot:{}},{caseRoute:'x'.repeat(201)},
   {sensitive:'no'},{refused:null},{crisis:1},{fallback:undefined},
   {privacyNotice:'off'},{privacyNotice:true},{privacyNotice:undefined},
   {reads:'who_is_away'},{reads:Array.from({length:65},()=>'who_is_away')},{reads:[42]},
   {proposals:{}},{proposals:[{token:'no-body'}]},{proposals:[{body:{id:7}}]},{proposals:Array.from({length:17},(_,at)=>({body:{id:String(at)}}))},
   {suggestion:'leave.apply'},{suggestion:{action:'leave.apply',reviewRoute:'/leave/apply'}},{suggestion:{action:7,reviewRoute:'/leave/apply',inlineCard:true}},
  ];
  for(const value of bad){
   const token=issueTurnCard(employee,forged(value),NOW);
   expect(()=>verifyTurnCard(employee,token,NOW),JSON.stringify(value).slice(0,80)).toThrow(TurnCardRefused);
  }
  expect(verifyTurnCard(employee,issueTurnCard(employee,forged({suggestion:null,proposals:[],reads:[],caseRoute:'/cases/new'}),NOW),NOW).caseRoute).toBe('/cases/new');
 });
 it('refuses to issue a card too large to send',()=>{
  refused(()=>issueTurnCard(employee,forged({reads:Array.from({length:20_000},()=>'x'.repeat(40))}),NOW));
 });
});

/** AI-native rebuild, slice S3b — the confirm token of one chat change card.
 *
 * The browser holds a card's Confirm and Discard buttons, so it must post something that names the card. It posts this
 * token, never the record id, the digest or the confirm key in the clear: AES-256-GCM under a key derived from
 * TERAS_PROPOSAL_SECRET for its own domain (not the turn card's, not the proposals'), with the starter's tenant and
 * login as associated data. So:
 *  - another person's session cannot open it (the associated data differs), and is answered as an unusable card
 *    before anything is read; the record's own definers refuse a confirmer who is not its starter anyway;
 *  - a token changed by one bit, or made without the secret, does not open (forged);
 *  - one opened past the record's expiry is answered as expired without a database read; the retention sweep closes
 *    the record;
 *  - a replay is the same record and the same confirm key, so confirmChange answers the same receipt or "closed".
 * Sealing is pure: the reply renderer seals each card's token without a database read (S5: the render action still does
 * no database work). Server-only. */
import type {SessionContext} from '../../db/client';
import {sealedBox} from './box';
import {CHANGE_CARD_HUMAN_INPUTS,type ChangeCardHumanInput,type ChatChangeAsk,type ChatChangeContract,isChatChangeCard} from './card';

const BOX=sealedBox('teras:chat-change-card:v1','cc1');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,HEX64=/^[a-f0-9]{64}$/;

export class ChangeCardTokenRefused extends Error{
 constructor(readonly reason:'invalid'|'expired'){super('The change card could not be used.');this.name='ChangeCardTokenRefused';}
}
type Payload={v:1;t:string;u:string;r:string;k:string;d:string;c:string;e:number;h:readonly ChangeCardHumanInput[]};
/** What a confirm needs, from an opened token. */
export type OpenedChangeCard=Readonly<{reviewId:string;contract:ChatChangeContract;shownDigest:string;confirmKey:string;expiresAt:number;
 humanInputs:readonly ChangeCardHumanInput[]}>;

/** The token for one "ask me" card, bound to its starter. */
export function sealChangeCard(card:ChatChangeAsk):string{
 if(!isChatChangeCard(card)||card.answer!=='ask_me')throw new ChangeCardTokenRefused('invalid');
 const payload:Payload={v:1,t:card.tenantId,u:card.userId,r:card.reviewId,k:card.contract,d:card.shownDigest,c:card.confirmKey,
  e:Date.parse(card.expiresAt),h:card.humanInputs};
 try{return BOX.seal(card.tenantId,card.userId,JSON.stringify(payload));}catch{throw new ChangeCardTokenRefused('invalid');}
}

/** Opens a token for this session's tenant and login. Throws ChangeCardTokenRefused. */
export function openChangeCard(ctx:SessionContext,token:unknown,now=Date.now()):OpenedChangeCard{
 if(!ctx.userId||ctx.agent)throw new ChangeCardTokenRefused('invalid');
 let value:Payload;
 try{value=JSON.parse(BOX.open(ctx.tenantId,ctx.userId,token)) as Payload;}catch{throw new ChangeCardTokenRefused('invalid');}
 if(value?.v!==1||value.t!==ctx.tenantId||value.u!==ctx.userId||typeof value.r!=='string'||!UUID.test(value.r)||typeof value.c!=='string'||!UUID.test(value.c)
  ||typeof value.d!=='string'||!HEX64.test(value.d)||typeof value.k!=='string'||!Number.isSafeInteger(value.e)||!Array.isArray(value.h)
  ||!value.h.every(input=>(CHANGE_CARD_HUMAN_INPUTS as readonly unknown[]).includes(input)))throw new ChangeCardTokenRefused('invalid');
 if(value.e<=now)throw new ChangeCardTokenRefused('expired');
 return Object.freeze({reviewId:value.r,contract:value.k as ChatChangeContract,shownDigest:value.d,confirmKey:value.c,expiresAt:value.e,
  humanInputs:Object.freeze([...value.h])});
}

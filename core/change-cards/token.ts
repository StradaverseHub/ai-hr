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
import {createCipheriv,createDecipheriv,createHmac,randomBytes} from 'node:crypto';
import type {SessionContext} from '../../db/client';
import {CHANGE_CARD_HUMAN_INPUTS,type ChangeCardHumanInput,type ChatChangeAsk,type ChatChangeContract,isChatChangeCard} from './card';

const DOMAIN='teras:chat-change-card:v1',PREFIX='cc1',IV_BYTES=12,TAG_BYTES=16,MAX_TOKEN_CHARS=4_000;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,HEX64=/^[a-f0-9]{64}$/;

export class ChangeCardTokenRefused extends Error{
 constructor(readonly reason:'invalid'|'expired'){super('The change card could not be used.');this.name='ChangeCardTokenRefused';}
}
const key=():Buffer=>{
 const value=process.env.TERAS_PROPOSAL_SECRET;
 if(typeof value!=='string'||Buffer.byteLength(value,'utf8')<32)throw new ChangeCardTokenRefused('invalid');
 return createHmac('sha256',value).update(DOMAIN).digest();
};
const boundTo=(tenantId:string,userId:string)=>Buffer.from(PREFIX+'|'+tenantId+'|'+userId,'utf8');
type Payload={v:1;t:string;u:string;r:string;k:string;d:string;c:string;e:number;h:readonly ChangeCardHumanInput[]};
/** What a confirm needs, from an opened token. */
export type OpenedChangeCard=Readonly<{reviewId:string;contract:ChatChangeContract;shownDigest:string;confirmKey:string;expiresAt:number;
 humanInputs:readonly ChangeCardHumanInput[]}>;

/** The token for one "ask me" card, bound to its starter. */
export function sealChangeCard(card:ChatChangeAsk):string{
 if(!isChatChangeCard(card)||card.answer!=='ask_me')throw new ChangeCardTokenRefused('invalid');
 const iv=randomBytes(IV_BYTES),cipher=createCipheriv('aes-256-gcm',key(),iv);cipher.setAAD(boundTo(card.tenantId,card.userId));
 const payload:Payload={v:1,t:card.tenantId,u:card.userId,r:card.reviewId,k:card.contract,d:card.shownDigest,c:card.confirmKey,
  e:Date.parse(card.expiresAt),h:card.humanInputs};
 const sealed=Buffer.concat([cipher.update(JSON.stringify(payload),'utf8'),cipher.final()]);
 const token=[PREFIX,iv.toString('base64url'),sealed.toString('base64url'),cipher.getAuthTag().toString('base64url')].join('.');
 if(token.length>MAX_TOKEN_CHARS)throw new ChangeCardTokenRefused('invalid');
 return token;
}

/** Opens a token for this session's tenant and login. Throws ChangeCardTokenRefused. */
export function openChangeCard(ctx:SessionContext,token:unknown,now=Date.now()):OpenedChangeCard{
 if(typeof token!=='string'||token.length>MAX_TOKEN_CHARS||!ctx.userId||ctx.agent)throw new ChangeCardTokenRefused('invalid');
 const [prefix,ivText,sealedText,tagText,extra]=token.split('.');
 if(prefix!==PREFIX||!ivText||!sealedText||!tagText||extra!==undefined)throw new ChangeCardTokenRefused('invalid');
 const iv=Buffer.from(ivText,'base64url'),tag=Buffer.from(tagText,'base64url');
 if(iv.length!==IV_BYTES||tag.length!==TAG_BYTES||iv.toString('base64url')!==ivText||tag.toString('base64url')!==tagText)throw new ChangeCardTokenRefused('invalid');
 let value:Payload;
 try{
  const decipher=createDecipheriv('aes-256-gcm',key(),iv);decipher.setAAD(boundTo(ctx.tenantId,ctx.userId));decipher.setAuthTag(tag);
  value=JSON.parse(Buffer.concat([decipher.update(Buffer.from(sealedText,'base64url')),decipher.final()]).toString('utf8')) as Payload;
 }catch(error){if(error instanceof ChangeCardTokenRefused)throw error;throw new ChangeCardTokenRefused('invalid');}
 if(value?.v!==1||value.t!==ctx.tenantId||value.u!==ctx.userId||typeof value.r!=='string'||!UUID.test(value.r)||typeof value.c!=='string'||!UUID.test(value.c)
  ||typeof value.d!=='string'||!HEX64.test(value.d)||typeof value.k!=='string'||!Number.isSafeInteger(value.e)||!Array.isArray(value.h)
  ||!value.h.every(input=>(CHANGE_CARD_HUMAN_INPUTS as readonly unknown[]).includes(input)))throw new ChangeCardTokenRefused('invalid');
 if(value.e<=now)throw new ChangeCardTokenRefused('expired');
 return Object.freeze({reviewId:value.r,contract:value.k as ChatChangeContract,shownDigest:value.d,confirmKey:value.c,expiresAt:value.e,
  humanInputs:Object.freeze([...value.h])});
}

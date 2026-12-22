/** AI-native S5 (S5 design §4) — the sealed card of a streamed turn.
 *
 * The streamed route sends a turn's words as they pass the release rule; the card (the prepared changes, the
 * suggestion, the reads, the routed and privacy notices) is rendered afterwards by a server action from this card,
 * which the route's `done` event carries. It holds only what the reply renderer shows (ConversationReply's inputs):
 * never the trace, the model-side turn or the continuation. S5 review: the browser only carries it, so it is sealed,
 * not just signed: AES-256-GCM under a key derived from TERAS_PROPOSAL_SECRET for its own domain, with the tenant and
 * the login as associated data. The proposals on it (their signatures, authority, subject and record ids) stay as
 * unreadable to the browser as they were when the chat action rendered them on the server. It expires after ten
 * minutes. Without that secret no card is issued or accepted. Every value the renderer reads is checked again on the
 * way in; a proposal on it is still verified by its owner when the person confirms it.
 *
 * AI-native S3b: the card also carries the turn's checkpoint cards (`changes`, core/change-cards/card.ts), each with its
 * record id, sealed like the rest. The render action reads nothing to show them: it seals each "ask me" card's own
 * confirm token (core/change-cards/token.ts), still without a database read. A card sealed before S3b has no `changes`
 * and is read as having none. */
import {createCipheriv,createDecipheriv,createHmac,randomBytes} from 'node:crypto';
import type {SessionContext} from '../../db/client';
import type {ConversationTurn} from './turn';
import {isChatChangeCard,MAX_CHANGE_CARDS} from '../change-cards/card';

const DOMAIN='teras:streamed-turn-card:v2',PREFIX='tk2',IV_BYTES=12,TAG_BYTES=16;
export const TURN_CARD_TTL_MS=10*60*1000;
const MAX_TOKEN_CHARS=600_000,MAX_REPLY_CHARS=70_000,MAX_PROPOSALS=16,MAX_READS=64;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** What the reply renderer shows of a turn, and all the card carries. */
export type TurnCard=Readonly<Pick<ConversationTurn,'turnId'|'reply'|'mode'|'slot'|'suggestion'|'proposals'|'changes'|'reads'|'sensitive'|'refused'|'crisis'|'fallback'|'caseRoute'|'privacyNotice'|'askPage'>>;
export class TurnCardRefused extends Error{constructor(){super('The answer card could not be confirmed.');this.name='TurnCardRefused';}}

const key=():Buffer=>{
 const value=process.env.TERAS_PROPOSAL_SECRET;
 if(typeof value!=='string'||Buffer.byteLength(value,'utf8')<32)throw new TurnCardRefused();
 return createHmac('sha256',value).update(DOMAIN).digest();
};
/** Bound to one tenant and one login: another session's key material is the same, its associated data is not. */
const boundTo=(ctx:SessionContext)=>Buffer.from(PREFIX+'|'+ctx.tenantId+'|'+(ctx.userId??''),'utf8');
type Payload={v:2;t:string;u:string;e:number;c:TurnCard};

export function turnCardOf(turn:ConversationTurn):TurnCard{
 return Object.freeze({turnId:turn.turnId,reply:turn.reply,mode:turn.mode,slot:turn.slot,suggestion:turn.suggestion,proposals:turn.proposals,changes:turn.changes??[],reads:turn.reads,
  sensitive:turn.sensitive,refused:turn.refused,crisis:turn.crisis,fallback:turn.fallback,caseRoute:turn.caseRoute,privacyNotice:turn.privacyNotice,askPage:turn.askPage??null});
}

export function issueTurnCard(ctx:SessionContext,card:TurnCard,now=Date.now()):string{
 if(!ctx.userId)throw new TurnCardRefused();
 const iv=randomBytes(IV_BYTES),cipher=createCipheriv('aes-256-gcm',key(),iv);cipher.setAAD(boundTo(ctx));
 const sealed=Buffer.concat([cipher.update(JSON.stringify({v:2,t:ctx.tenantId,u:ctx.userId,e:now+TURN_CARD_TTL_MS,c:card} satisfies Payload),'utf8'),cipher.final()]);
 const token=[PREFIX,iv.toString('base64url'),sealed.toString('base64url'),cipher.getAuthTag().toString('base64url')].join('.');
 if(token.length>MAX_TOKEN_CHARS)throw new TurnCardRefused();
 return token;
}

const text=(value:unknown,max:number)=>typeof value==='string'&&value.length<=max;
const nullableText=(value:unknown,max:number)=>value===null||text(value,max);
const flag=(value:unknown)=>typeof value==='boolean';

export function verifyTurnCard(ctx:SessionContext,token:unknown,now=Date.now()):TurnCard{
 if(typeof token!=='string'||token.length>MAX_TOKEN_CHARS||!ctx.userId)throw new TurnCardRefused();
 const [prefix,ivText,sealedText,tagText,extra]=token.split('.');
 if(prefix!==PREFIX||!ivText||!sealedText||!tagText||extra!==undefined)throw new TurnCardRefused();
 const iv=Buffer.from(ivText,'base64url'),tag=Buffer.from(tagText,'base64url');
 if(iv.length!==IV_BYTES||tag.length!==TAG_BYTES||iv.toString('base64url')!==ivText||tag.toString('base64url')!==tagText)throw new TurnCardRefused();
 let value:Payload;
 try{
  const decipher=createDecipheriv('aes-256-gcm',key(),iv);decipher.setAAD(boundTo(ctx));decipher.setAuthTag(tag);
  value=JSON.parse(Buffer.concat([decipher.update(Buffer.from(sealedText,'base64url')),decipher.final()]).toString('utf8')) as Payload;
 }catch(error){if(error instanceof TurnCardRefused)throw error;throw new TurnCardRefused();}
 if(value?.v!==2||value.t!==ctx.tenantId||value.u!==ctx.userId||!Number.isSafeInteger(value.e)||value.e<=now||value.e>now+TURN_CARD_TTL_MS)throw new TurnCardRefused();
 const card=value.c as Record<string,unknown>|null;
 const suggestion=card?.suggestion as Record<string,unknown>|null|undefined;
 if(!card||typeof card!=='object'||!text(card.turnId,36)||!UUID.test(card.turnId as string)||!text(card.reply,MAX_REPLY_CHARS)
  ||!nullableText(card.mode,40)||!nullableText(card.slot,40)||!nullableText(card.caseRoute,200)
  ||!flag(card.sensitive)||!flag(card.refused)||!flag(card.crisis)||!flag(card.fallback)
  ||![null,'strict','unavailable'].includes(card.privacyNotice as string|null)
  // AI-native P2-7: Ask on every page's note; a card sealed before it has none.
  ||!(card.askPage===undefined||card.askPage===null||card.askPage==='unavailable')
  ||!Array.isArray(card.reads)||card.reads.length>MAX_READS||!card.reads.every(read=>text(read,80))
  ||!Array.isArray(card.proposals)||card.proposals.length>MAX_PROPOSALS||!card.proposals.every(proposal=>proposal&&typeof proposal==='object'&&typeof (proposal as {body?:{id?:unknown}}).body?.id==='string')
  ||!(suggestion===null||suggestion&&typeof suggestion==='object'&&text(suggestion.action,120)&&text(suggestion.reviewRoute,200)&&flag(suggestion.inlineCard))
  // S3b: each checkpoint card as the renderer reads it, bound to this tenant and login; absent on a card sealed before S3b.
  ||!(card.changes===undefined||Array.isArray(card.changes)&&card.changes.length<=MAX_CHANGE_CARDS&&card.changes.every(change=>isChatChangeCard(change)
   &&(change.answer!=='ask_me'||change.tenantId===ctx.tenantId&&change.userId===ctx.userId))))throw new TurnCardRefused();
 return Object.freeze({...card,changes:card.changes??[],askPage:card.askPage??null} as unknown as TurnCard);
}

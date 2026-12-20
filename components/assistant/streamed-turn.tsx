'use client';
/** AI-native S5 — a streamed chat turn for the floating chat and Ask: the provisional view while it arrives, and the
 * finished reply (the server-rendered card) once it is done. The words shown while it arrives are the server's released
 * text only; links stay plain text until the card arrives. Every answer still comes from the authorized server command:
 * the card is rendered by renderStreamedTurnAction from the route's sealed card. */
import {lazy,Suspense} from 'react';
import {useTranslations} from 'next-intl';
import {renderStreamedTurnAction,type LauncherReply} from '../../app/assistant/launcher-actions';
import {ThinkingIndicator} from './thinking-indicator';
import {streamTurn,type TurnStreamView} from './use-turn-stream';

// Loaded only once words arrive, so the chat's first paint does not carry the Markdown renderer.
const ReplyMarkdown=lazy(()=>import('../ai-centre/reply-markdown').then(module=>({default:module.ReplyMarkdown})));
const NO_LINKS:ReadonlyMap<string,string|null>=new Map();

/** The reply text shown so far: Markdown without links (no link map), plain text while the renderer loads. */
export function ProvisionalText({text}:{text:string}){
 return <div data-teras-provisional className="min-w-0">
  <Suspense fallback={<p className="whitespace-pre-wrap">{text}</p>}><ReplyMarkdown text={text} links={NO_LINKS}/></Suspense>
 </div>;
}

/** While a streamed turn arrives: the latest progress line (a translated key), or the text released so far. After a
 * withdrawal the fixed "checking again" line shows until new text arrives. */
export function LiveReply({view,thinkingLabel}:{view?:TurnStreamView;thinkingLabel:string}){
 const t=useTranslations('aiCentre.conversation.stream');
 if(view?.text)return <div data-teras-live aria-busy="true"><ProvisionalText text={view.text}/></div>;
 const progress=view?.progress&&t.has(`progress.${view.progress}`)?t(`progress.${view.progress}`):thinkingLabel;
 return <div data-teras-live aria-busy="true"><ThinkingIndicator label={view?.retracted?t('retracted'):progress}/></div>;
}

export type StreamedAsk=Readonly<{reply:LauncherReply;
 /** The stream broke before its end: the conversation goes on from the continuation already held. */
 dropped:boolean}>;
export type StreamedCopy=Readonly<{error:(code:string)=>string;dropped:string}>;

/** One turn through the streamed route. Null when the server would not stream it: ask through the chat action instead. */
export async function askStreamed(input:Readonly<{question:string;previousConversationToken?:string}>,onView:(view:TurnStreamView)=>void,copy:StreamedCopy):Promise<StreamedAsk|null>{
 let last='';
 const outcome=await streamTurn(input,view=>{last=view.text;onView(view);});
 if(outcome.kind==='unavailable')return null;
 if(outcome.kind==='error')return{reply:{ok:false,message:copy.error(outcome.code)},dropped:false};
 if(outcome.kind==='dropped')return{reply:{ok:false,message:copy.dropped},dropped:true};
 const held={exchangeId:outcome.exchangeId,conversationToken:outcome.continuation,...(outcome.chatId?{chatId:outcome.chatId}:{})};
 const rendered=await renderStreamedTurnAction({card:outcome.card}).catch(()=>null);
 if(rendered?.ok)return{reply:{...rendered,...held},dropped:false};
 // Only the card could not be shown. The route sends every reply whole as text before the card when it did not stream
 // as it is (a fixed or fallback reply, a routed turn's contact route, the crisis safe message), so the words shown are
 // the whole reply and the conversation still goes on. With no words at all, the turn failed.
 if(!last)return{reply:{ok:false,message:copy.error('provider_error')},dropped:false};
 return{reply:{ok:true,...held,answer:<ProvisionalText text={last}/>},dropped:false};
}

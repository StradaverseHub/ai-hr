'use server';

import type { ReactNode } from 'react';
import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { getBrowserCommandSession } from '@/lib/session';
import { AuthRequiredError } from '@/lib/auth-errors';
import {assistantSocialIntent} from '@/lib/ai/assistant-answer-plan';
import {AssistantClarificationError} from '@/core/assistant-clarification';
import { askAssistant, AssistantError } from '@/core/assistant';
import { loadAiWorkspace } from '@/core/ai-workspace';
import { resolvePageContext } from '@/lib/ai/page-context';
import { pageMenuArea } from '@/lib/ai/page-menu-area';
import {assistantBrowserConversationScope} from './conversation-scope';
import {listOwnAssistantChats,loadOwnAssistantChat} from '@/core/assistant-threads';
import { ExchangeReply } from '@/components/assistant/exchange-reply';
import { getLocale } from 'next-intl/server';
import type { SessionContext } from '@/db/client';
import type { ConversationRoute } from '@/core/teras-wiring/switch';
import type { ConversationTurn } from '@/core/teras-wiring/turn';
import type { MemberTeamAsks } from '@/core/teams/own-teams';
import type { SavedAskRunResult } from '@/app/control-tower/teams/actions';
import { chatImportFileInput, type ChatImportFile } from '@/lib/chat-import';
// AI-native S5: the turn records the streamed route shares with this command (./turn-stream.ts).
import { learnFromTurn, storeTurn, unclassifiedFailure, withoutDeletedChat } from './turn-stream';

export type LauncherReply =
  /** chatId (AI Centre issue 18): the stored chat a harness turn was written to, which Ask reopens (/assistant?chat=). */
  | { ok: true; exchangeId: string; answer: ReactNode; conversationToken?:string; clarificationRequired?:true; chatId?:string }
  | { ok: false; message: string };

/** The floating Assistant's one command. The same askAssistant path as the Assistant page: grant, module,
 * pause, allowances and provider are all re-checked there. The page context is RE-DERIVED here from the
 * posted path through a closed list (an area, and at most one record id); posted labels are never used.
 * The context is appended to the question in plain view, so the person's history and the audit row show
 * exactly what was sent. The answer is the same server-rendered canonical card the Assistant shows. */
export async function askFromLauncherAction(input: { question: unknown; path: unknown; previousExchangeId?: unknown; previousConversationToken?:unknown; clarificationExchangeId?:unknown;
  /** AI v2 slice 3: a file attached in Ask for an import (lib/chat-import.ts), checked here and read only by the harness's
   * import preparer. The closed grammar never receives it. */
  importFile?: unknown }): Promise<LauncherReply> {
  return askFromChat(input, true);
}
/** The chat command behind both windows. `floating` is the floating chat (AI-native P2-7: its page's menu area goes to
 * the turn, worked out here from the posted path, a closed key or none); Ask has no page and is never floating. */
async function askFromChat(input: Parameters<typeof askFromLauncherAction>[0], floating: boolean): Promise<LauncherReply> {
  const t = await getTranslations('assistant');
  const question = typeof input.question === 'string' ? input.question.trim() : '';
  // Page labels and record identifiers are presentation context, never part of human intent.
  const text=question;
  if (!question || text.length > 2000 || (input.previousExchangeId===undefined)!==(input.previousConversationToken===undefined) || input.previousExchangeId !== undefined && (typeof input.previousExchangeId !== 'string'||typeof input.previousConversationToken !== 'string')) return { ok: false, message: t('err_invalid_question') };
  if(input.clarificationExchangeId!==undefined&&(typeof input.clarificationExchangeId!=='string'||input.previousExchangeId!==undefined))return {ok:false,message:t('workspace.conversation.unavailable')};
  try {
    const session = await getBrowserCommandSession();
    const conversationScope=await assistantBrowserConversationScope(session);
    // ADR-0169 §5.1: the tenant's Noveri conversation switch (off by default) sends this caller's turn through the
    // Teras harness. Off, or unreadable, and everything below is the closed grammar exactly as before.
    // Loaded on demand: the closed grammar path loads only the switch reader, never the turn runner.
    const route:ConversationRoute=await import('@/core/teras-wiring/switch').then(owner=>owner.conversationRoute(session)).catch(():ConversationRoute=>({route:'closed'}));
    const importFile=input.importFile===undefined?undefined:chatImportFileInput(input.importFile)??undefined;
    if(route.route==='harness')return await askThroughHarness(session,route,{question,conversationScope,clarification:input.clarificationExchangeId!==undefined,continuation:input.previousConversationToken,importFile,
      ...(floating?{page:{area:pageMenuArea(input.path)}}:{})});
    const { exchangeId, conversationToken } = await askAssistant(session, { question, conversationScope,...(input.clarificationExchangeId===undefined?{}:{clarificationExchangeId:input.clarificationExchangeId as string}), ...(input.previousExchangeId === undefined ? {} : {previousExchangeId: input.previousExchangeId as string,previousConversationToken: input.previousConversationToken as string}) });
    revalidatePath('/assistant');
    const workspace = await loadAiWorkspace(session, { selectedExchangeId: exchangeId, includeGovernance: false });
    const exchange = workspace.history.find(row => row.id === exchangeId);
    const answer = exchange ? await ExchangeReply({ exchange, ctx: session }) : t('workspace.conversation.unavailable');
    const conversation=exchange?.grounded?.conversation;
    const clarificationRequired=conversation?.plan.mode==='clarify'&&conversation.clarificationAllowed!==false;
    return { ok: true, exchangeId, answer, ...(conversationToken?{conversationToken}:{}),...(clarificationRequired?{clarificationRequired:true as const}:{}) };
  } catch (error) {
    if(error instanceof AssistantClarificationError)return {ok:false,message:t('workspace.conversation.unavailable')};
    const code = error instanceof AuthRequiredError ? 'ai_control' : error instanceof AssistantError ? error.code : 'provider_error';
    return { ok: false, message: t.has(`err_${code}`) ? t(`err_${code}`) : t('err_provider_error') };
  }
}

/** One Noveri conversation turn (core/teras-wiring/turn.ts) for the floating chat and the Ask page. The reply is
 * rendered like the AI centre (components/ai-centre/conversation-reply.tsx). The continuation the browser holds is
 * the signed model-side transcript, sent back as `previousConversationToken`; the exchange id is a display key only.
 * A harness reply never asks for the closed grammar's clarification form, so the next question always carries the
 * continuation. */
async function askThroughHarness(session:SessionContext,route:Extract<ConversationRoute,{route:'harness'}>,input:{question:string;conversationScope:string;clarification:boolean;continuation:unknown;importFile?:ChatImportFile;page?:{area:unknown}}):Promise<LauncherReply>{
 const t=await getTranslations('aiCentre.conversation');
 const [{ConversationTurnError,runConversationTurn},{ConversationReply}]=await Promise.all([import('@/core/teras-wiring/turn'),import('@/components/ai-centre/conversation-reply')]);
 try{
  if(input.clarification)throw new ConversationTurnError('continuation_invalid');
  const companyId=(JSON.parse(input.conversationScope) as unknown[]).find((id):id is string=>typeof id==='string')??'';
  const continuation=await withoutDeletedChat(session,input.continuation);
  const turn=await runConversationTurn(session,route,{question:input.question,companyId,locale:await getLocale(),...(continuation===undefined?{}:{continuation}),...(input.importFile?{importFile:input.importFile}:{}),...(input.page?{page:input.page}:{})});
  // AI v2 W11: the case route's form is linkable on its own turn, so a spec case clause naming it renders as a link.
  // An approver's decision card names the applicant, read now from its review for this approver: never in the card's
  // facts, the stored turn or anything the model sees.
  const applicants=await decisionApplicants(session,turn);
  const answer=await ConversationReply({turn,links:await replyLinksFor(session,turn.suggestion?.reviewRoute,turn.caseRoute),...(applicants.size?{applicants}:{})});
  // Stored only once the reply could be shown, so a reopened chat holds no turn the person never saw.
  const chatId=await storeTurn(session,{question:input.question,conversationScope:input.conversationScope,companyId,turn});
  await learnFromTurn(session,{question:input.question,companyId,turn});
  return {ok:true,exchangeId:'teras-'+turn.turnId,answer,conversationToken:turn.continuation,...(chatId?{chatId}:{})};
 }catch(error){
  const code=error instanceof ConversationTurnError?error.code:'provider_error';
  // A failure the turn did not classify (staging, 2 November 2026: a missing TERAS_PROPOSAL_SECRET made every reply
  // provider_error with nothing logged). Logged by kind only: never the question, the reply or provider text.
  if(!(error instanceof ConversationTurnError))console.error('[noveri conversation turn] unclassified failure',unclassifiedFailure(error));
  return {ok:false,message:t.has(`errors.${code}`)?t(`errors.${code}`):t('errors.provider_error')};
 }
}
/** AI v2 W2 slice 3: the applicant's name for each approver decision card this turn, by proposal id, read through the
 * decision custody as this approver (core/assistant-actions/assigned-decision-proposal-confirm.ts). A card whose name
 * cannot be read keeps its title without one. */
async function decisionApplicants(session:SessionContext,turn:Pick<ConversationTurn,'proposals'>):Promise<ReadonlyMap<string,string>>{
 const decisions=(Array.isArray(turn.proposals)?turn.proposals:[]).filter(proposal=>proposal.body.what.action==='approvals.claim.decide'||proposal.body.what.action==='approvals.attendance.decide');
 if(!decisions.length)return new Map();
 try{
  const {assignedDecisionApplicantName}=await import('@/core/assistant-actions/assigned-decision-proposal-confirm');
  const named=await Promise.all(decisions.map(async proposal=>[proposal.body.id,await assignedDecisionApplicantName(session,proposal)] as const));
  return new Map(named.flatMap(([id,name])=>name?[[id,name] as const]:[]));
 }catch{return new Map();}
}

/** AI-native S5: the card of a streamed turn (app/assistant/turn-stream.ts), rendered once its words have been sent. The
 * card is the route's signed `done` card (core/teras-wiring/turn-card.ts), accepted only for this tenant and login and
 * for ten minutes; it is rendered exactly as askThroughHarness renders a turn. The continuation and the stored chat id
 * came with the same `done` event, so the reply here carries neither. */
export async function renderStreamedTurnAction(input:{card:unknown}):Promise<LauncherReply>{
 const t=await getTranslations('aiCentre.conversation');
 try{
  const session=await getBrowserCommandSession();
  const [{verifyTurnCard},{ConversationReply}]=await Promise.all([import('@/core/teras-wiring/turn-card'),import('@/components/ai-centre/conversation-reply')]);
  const card=verifyTurnCard(session,input.card);
  const applicants=await decisionApplicants(session,card);
  const answer=await ConversationReply({turn:card,links:await replyLinksFor(session,card.suggestion?.reviewRoute,card.caseRoute),...(applicants.size?{applicants}:{})});
  return {ok:true,exchangeId:'teras-'+card.turnId,answer};
 }catch{return {ok:false,message:t('errors.provider_error')};}
}

export type StoredChatReply=
 | {ok:true;chatId:string;turns:readonly {id:string;question:string;answer:ReactNode}[];conversationToken?:string}
 | {ok:false;message:string};
/** Reopens one of the caller's stored chats for Ask (/assistant?chat=<id>), the panel's "Open in AI Centre". The caller,
 * their Assistant access and the scope the chat started under are re-checked by the owner (core/teras-chats.ts). The
 * chat continues only while the tenant's Noveri conversation switch admits this caller: then its stored model-side rows
 * become a fresh signed continuation (core/teras-wiring/history.ts) and the next question goes on in the same chat;
 * otherwise it opens read-only. A withheld turn has no words to show and is left out. */
export async function openStoredChatAction(input:{chatId:unknown}):Promise<StoredChatReply>{
 const t=await getTranslations('assistant');
 try{
  const session=await getBrowserCommandSession(),conversationScope=await assistantBrowserConversationScope(session);
  const [{reopenOwnChat},{ReplyMarkdown}]=await Promise.all([import('@/core/teras-chats'),import('@/components/ai-centre/reply-markdown')]);
  const chat=await reopenOwnChat(session,input.chatId,conversationScope);
  const route:ConversationRoute=await import('@/core/teras-wiring/switch').then(owner=>owner.conversationRoute(session)).catch(():ConversationRoute=>({route:'closed'}));
  let conversationToken:string|undefined;
  if(route.route==='harness'){
   const {issueConversationContinuation}=await import('@/core/teras-wiring/history');
   try{conversationToken=issueConversationContinuation(session,chat.chatId,chat.history.map(row=>({role:row.role,content:row.content,side:'model' as const})));}catch{conversationToken=undefined;}
  }
  const links=await replyLinksFor(session);
  const turns=chat.turns.flatMap(turn=>turn.withheld?[]:[{id:`teras-chat-${chat.chatId}-${turn.seq}`,question:turn.question,answer:ReplyMarkdown({text:turn.reply,links})}]);
  return {ok:true,chatId:chat.chatId,turns,...(conversationToken?{conversationToken}:{})};
 }catch{return {ok:false,message:t('workspace.conversation.unavailable')};}
}

/** AI v2 slice 3 (issue 16b): whether Ask offers the paperclip. The presentation snapshot checks harness
 * availability and the capability catalogue checks the kinds offered to this caller. Each turn and Confirm
 * still obtain current command authority. Any failure hides the paperclip. */
export async function chatImportOfferedAction():Promise<boolean>{
 try{
  const session=await getBrowserCommandSession();
  const {conversationHarnessAvailableForPresentation}=await import('@/core/teras-wiring/switch');
  if(!(await conversationHarnessAvailableForPresentation(session)))return false;
  return (await import('@/core/chat-import/kinds').then(owner=>owner.chatImportKindsFor(session))).length>0;
 }catch{return false;}
}

/** Home chat has no posted page context. It uses exactly the same command and authoritative replay. */
export async function askFromWorkspaceAction(input: {question:unknown;previousExchangeId?:unknown;previousConversationToken?:unknown;clarificationExchangeId?:unknown;importFile?:unknown}):Promise<LauncherReply>{
 return askFromChat({question:input.question,path:'/assistant',...(input.importFile===undefined?{}:{importFile:input.importFile}),...(input.clarificationExchangeId===undefined?{}:{clarificationExchangeId:input.clarificationExchangeId}),...(input.previousExchangeId===undefined?{}:{previousExchangeId:input.previousExchangeId,previousConversationToken:input.previousConversationToken})},false);
}

/** Read one earlier page of this exact selected own branch. Scope and canonical answers are rederived. */
export async function loadEarlierChatAction(input:{exchangeId:unknown;before:unknown}):Promise<{ok:true;turns:readonly {id:string;question:string;answer:ReactNode;clarificationRequired?:boolean}[];olderCursor:string|null}|{ok:false;message:string}>{
 const t=await getTranslations('assistant');
 try{
  if(typeof input.exchangeId!=='string'||typeof input.before!=='string')throw Error();
  const session=await getBrowserCommandSession(),scope=await assistantBrowserConversationScope(session);
  const page=await loadOwnAssistantChat(session,{exchangeId:input.exchangeId,before:input.before},scope);
  const turns=await Promise.all(page.turns.map(async exchange=>({id:exchange.id,question:exchange.question,answer:await ExchangeReply({exchange,ctx:session}),clarificationRequired:exchange.grounded?.conversation?.plan.mode==='clarify'&&exchange.grounded?.conversation?.clarificationAllowed!==false})));
  return{ok:true,turns,olderCursor:page.olderCursor};
 }catch{return{ok:false,message:t('workspace.conversation.unavailable')};}
}

/** Paginate actual own chat summaries. No posted principal, scope or thread metadata is accepted. */
export async function loadMoreChatsAction(input:{cursor:unknown}):Promise<{ok:true;chats:readonly {threadId:string;exchangeId:string;title:string}[];nextCursor:string|null;scopeDigest:string}|{ok:false;message:string}>{
 const t=await getTranslations('assistant');
 try{if(typeof input.cursor!=='string')throw Error();const session=await getBrowserCommandSession(),scope=await assistantBrowserConversationScope(session);const page=await listOwnAssistantChats(session,{cursor:input.cursor},scope);return{ok:true,chats:page.chats.map(({threadId,exchangeId,title})=>({threadId,exchangeId,title})),nextCursor:page.nextCursor,scopeDigest:page.scopeDigest};}
 catch{return{ok:false,message:t('workspace.conversation.unavailable')};}
}

// The destinations a reply may link to (./reply-links.ts, shared with Run on a saved ask).
import { replyLinksFor } from './reply-links';

/** AI-native P4-5, saved asks for a team's people (owner, 22 December 2026: group administrators build saved asks, the
 * team's people run them; "ship, members next"). The floating chat lists the saved asks of the own teams the caller is on
 * (components/assistant/chat-saved-asks.tsx) and runs one with the Teams page's own Run.
 *
 * The list: nothing, and no read at all, while AIHR_OWN_TEAMS_COMPANIES or AIHR_ASK_EVERY_PAGE_COMPANIES lists no company.
 * Otherwise the browser session, the chat's company as Run takes it (savedAskRunCompany: both settings list it and
 * ask_page_turn_v1 is approved; else nothing), and one read-only transaction of the teams the caller is on, under the
 * table's row security (core/teams/own-teams.ts readMemberSavedAsks). Any failure answers nothing, so the chat simply
 * shows no list. It changes nothing and reaches no model. Read budget: test/saved-asks-members-db.test.ts. */
export type ChatSavedAskTeam = MemberTeamAsks;
const NO_SAVED_ASKS: readonly ChatSavedAskTeam[] = Object.freeze([]);
export async function savedAsksForChatAction(): Promise<readonly ChatSavedAskTeam[]> {
  try {
    const [{ ownTeamsCompanies, readMemberSavedAsks }, { askPageCompanies }] = await Promise.all([import('@/core/teams/own-teams'), import('@/core/teras-wiring/ask-page')]);
    if (ownTeamsCompanies().size === 0 || askPageCompanies().size === 0) return NO_SAVED_ASKS;
    const session = await getBrowserCommandSession();
    if (!session.userId || session.agent) return NO_SAVED_ASKS;
    const { savedAskRunCompany } = await import('@/app/control-tower/teams/own-teams-scope');
    const companyId = await savedAskRunCompany(session);
    return companyId ? await readMemberSavedAsks(session, [companyId]) : NO_SAVED_ASKS;
  } catch { return NO_SAVED_ASKS; }
}

/** Run, from the floating chat: exactly the Teams page's Run (app/control-tower/teams/actions.ts runSavedAskAction), the
 * same Ask turn as the person who presses it, in the chat's company, the ask read again under row security. Its answer
 * is not a turn of this chat: it neither continues the chat nor is continued by it, and nothing is stored as a chat. */
export type ChatSavedAskRun = SavedAskRunResult;
export async function runSavedAskFromChatAction(input: { teamId: unknown; askId: unknown }): Promise<ChatSavedAskRun> {
  const { runSavedAskAction } = await import('@/app/control-tower/teams/actions');
  return runSavedAskAction({ teamId: input?.teamId, askId: input?.askId });
}

'use server';

import { getBrowserCommandSession } from '@/lib/session';
import { isAdmin } from '@/lib/authz-model';
import { TeamSettingError, addTeamMember, removeTeamMember, searchTeamLogins, setTeamDial, type TeamLogin } from '@/core/teams/settings';
import { confirmStartRun, discardStartRun, prepareStartRun, type StartRunPrepared, type StartRunResult } from '@/core/change-cards/start-run';
import type { ReactNode } from 'react';
import { getLocale, getTranslations } from 'next-intl/server';
import { OwnTeamError, archiveOwnTeam, createOwnTeam, createSavedAsk, editOwnTeam, editSavedAsk, readSavedAsk, removeSavedAsk } from '@/core/teams/own-teams';
import { askFromSavedAsk } from '@/app/assistant/turn-stream';
import { replyLinksFor } from '@/app/assistant/reply-links';
import { ownTeamsCompanyIds, savedAskRunCompany } from './own-teams-scope';

/** AI-native rebuild P1-5 — the Payroll team's "Hand over" card on AI Centre › Operations › Teams
 * (./start-run-card.tsx). Preparing changes nothing; confirming opens a draft payroll run through the checkpoint. The
 * session is the person's own cookie login, never anything posted. What is posted is only data: the company and month
 * are checked by the payroll service's own rules, and the token opens for this login alone
 * (core/change-cards/start-run.ts).
 *
 * P1-6: the team's settings (core/teams/settings.ts), a group administrator's. The service checks that again from the
 * database before it writes. Read budget: test/start-run-card-db.test.ts measures all three.
 *
 * P4-3: a customer's own teams (core/teams/own-teams.ts), a group administrator's, while the server setting lists the
 * caller's current company. The service checks both again before it writes. Read budget: test/own-teams-db.test.ts.
 *
 * P4-4: a team's saved asks. Adding, changing and removing one is a group administrator's, as a team is. Run is anyone's
 * the team's row security shows the ask to (a member of the team, or a group administrator): one Ask turn as that person
 * in the floating chat's company (app/assistant/turn-stream.ts askFromSavedAsk), answered inline and rendered as the chat
 * renders a reply. Off unless both settings list that company and ask_page_turn_v1 is approved; then it answers a plain
 * line, never an error. Read budget: test/saved-asks-db.test.ts. */
const REFUSED = { kind: 'refused', reason: 'access' } as const;
async function administrator() {
  try {
    const s = await getBrowserCommandSession();
    return s.userId && !s.agent && isAdmin(s) ? s : null;
  } catch { return null; }
}

export async function prepareStartRunAction(input: { companyId: unknown; payPeriod: unknown }): Promise<StartRunPrepared> {
  const s = await administrator();
  return s ? prepareStartRun(s, { companyId: input?.companyId, payPeriod: input?.payPeriod }) : REFUSED;
}

export async function confirmStartRunAction(input: { token: unknown }): Promise<StartRunResult> {
  const s = await administrator();
  // The card says what happened. The page is not redrawn: its stages are the loops' own record, which the next check updates.
  return s ? confirmStartRun(s, input?.token) : REFUSED;
}

export async function discardStartRunAction(input: { token: unknown }): Promise<StartRunResult> {
  const s = await administrator();
  return s ? discardStartRun(s, input?.token) : REFUSED;
}

export type TeamSettingRefusal = 'access' | 'invalid' | 'full' | 'unavailable';
export type TeamSettingResult = Readonly<{ kind: 'saved' }> | Readonly<{ kind: 'refused'; reason: TeamSettingRefusal }>;
async function setting(work: (s: NonNullable<Awaited<ReturnType<typeof administrator>>>) => Promise<void>): Promise<TeamSettingResult> {
  const s = await administrator();
  if (!s) return REFUSED;
  try { await work(s); return { kind: 'saved' }; } catch (error) {
    if (error instanceof TeamSettingError) return { kind: 'refused', reason: error.code === 'not_administrator' ? 'access' : error.code };
    throw error;
  }
}

export async function setTeamDialAction(input: { team: unknown; dial: unknown }): Promise<TeamSettingResult> {
  return setting(s => setTeamDial(s, { team: input?.team, dial: input?.dial }));
}
export async function addTeamMemberAction(input: { team: unknown; appUserId: unknown; duty: unknown }): Promise<TeamSettingResult> {
  return setting(s => addTeamMember(s, { team: input?.team, appUserId: input?.appUserId, duty: input?.duty }));
}
export async function removeTeamMemberAction(input: { team: unknown; appUserId: unknown; duty: unknown }): Promise<TeamSettingResult> {
  return setting(s => removeTeamMember(s, { team: input?.team, appUserId: input?.appUserId, duty: input?.duty }));
}
export async function searchTeamLoginsAction(input: { term: unknown }): Promise<Readonly<{ kind: 'found'; logins: readonly TeamLogin[] }> | Readonly<{ kind: 'refused'; reason: TeamSettingRefusal }>> {
  const s = await administrator();
  if (!s) return REFUSED;
  try { return { kind: 'found', logins: await searchTeamLogins(s, input?.term) }; } catch (error) {
    if (error instanceof TeamSettingError) return REFUSED;
    throw error;
  }
}

export type OwnTeamRefusal = 'access' | 'off' | 'full' | 'duplicate' | 'notFound' | 'name' | 'job' | 'loops' | 'members' | 'dial' | 'instruction' | 'tools' | 'unavailable';
export type OwnTeamResult = Readonly<{ kind: 'saved' }> | Readonly<{ kind: 'refused'; reason: OwnTeamRefusal }>;
export type OwnTeamPost = { id?: unknown; name: unknown; job: unknown; loops: unknown; members: unknown; dial: unknown };
async function ownTeam(work: (s: NonNullable<Awaited<ReturnType<typeof administrator>>>, companyIds: readonly string[]) => Promise<unknown>): Promise<OwnTeamResult> {
  const s = await administrator();
  if (!s) return REFUSED;
  try { await work(s, await ownTeamsCompanyIds(s)); return { kind: 'saved' }; } catch (error) {
    if (error instanceof OwnTeamError) return { kind: 'refused', reason: error.code === 'not_administrator' ? 'access' : error.code === 'not_found' ? 'notFound' : error.code };
    throw error;
  }
}
const ownTeamInput = (input: OwnTeamPost | undefined) => ({ id: input?.id, name: input?.name, job: input?.job, loops: input?.loops, members: input?.members, dial: input?.dial });

export async function createOwnTeamAction(input: OwnTeamPost): Promise<OwnTeamResult> {
  return ownTeam((s, companyIds) => createOwnTeam(s, companyIds, ownTeamInput(input)));
}
export async function editOwnTeamAction(input: OwnTeamPost): Promise<OwnTeamResult> {
  return ownTeam((s, companyIds) => editOwnTeam(s, companyIds, ownTeamInput(input)));
}
export async function archiveOwnTeamAction(input: { id: unknown }): Promise<OwnTeamResult> {
  return ownTeam((s, companyIds) => archiveOwnTeam(s, companyIds, { id: input?.id }));
}

/** P4-4: a saved ask as the form posts it. `teamId` is the team's, `askId` the ask's (to change or remove one). */
export type SavedAskPost = { teamId: unknown; askId?: unknown; instruction?: unknown; tools?: unknown };
export async function createSavedAskAction(input: SavedAskPost): Promise<OwnTeamResult> {
  return ownTeam((s, companyIds) => createSavedAsk(s, companyIds, { id: input?.teamId, instruction: input?.instruction, tools: input?.tools }));
}
export async function editSavedAskAction(input: SavedAskPost): Promise<OwnTeamResult> {
  return ownTeam((s, companyIds) => editSavedAsk(s, companyIds, { id: input?.teamId, askId: input?.askId, instruction: input?.instruction, tools: input?.tools }));
}
export async function removeSavedAskAction(input: { teamId: unknown; askId: unknown }): Promise<OwnTeamResult> {
  return ownTeam((s, companyIds) => removeSavedAsk(s, companyIds, { id: input?.teamId, askId: input?.askId }));
}

/** What Run shows: the reply as the chat renders it, or one plain line. */
export type SavedAskRunResult = Readonly<{ kind: 'answered'; answer: ReactNode }> | Readonly<{ kind: 'refused'; message: string }>;
export async function runSavedAskAction(input: { teamId: unknown; askId: unknown }): Promise<SavedAskRunResult> {
  const t = await getTranslations('aiCentre.teams.asks.run');
  let s: Awaited<ReturnType<typeof getBrowserCommandSession>>;
  try { s = await getBrowserCommandSession(); } catch { return { kind: 'refused', message: t('access') }; }
  if (!s.userId || s.agent) return { kind: 'refused', message: t('access') };
  // The floating chat's company, listed by both settings, with the contract approved; else Run is not offered.
  const companyId = await savedAskRunCompany(s);
  if (!companyId) return { kind: 'refused', message: t('notAvailable') };
  // As the person who pressed Run: the team's row security shows the ask to a member or a group administrator only.
  const ask = await readSavedAsk(s, [companyId], { id: input?.teamId, askId: input?.askId });
  if (!ask) return { kind: 'refused', message: t('notFound') };
  const outcome = await askFromSavedAsk(s, { instruction: ask.instruction, tools: ask.tools, companyId, locale: await getLocale() });
  if (outcome.outcome === 'refused') {
    if (outcome.code === 'no_tools') return { kind: 'refused', message: t('noTools') };
    if (outcome.code === 'not_available') return { kind: 'refused', message: t('notAvailable') };
    const errors = await getTranslations('aiCentre.conversation.errors');
    return { kind: 'refused', message: errors.has(outcome.code) ? errors(outcome.code) : errors('provider_error') };
  }
  const { ConversationReply } = await import('@/components/ai-centre/conversation-reply');
  const turn = outcome.turn;
  return { kind: 'answered', answer: await ConversationReply({ turn, links: await replyLinksFor(s, turn.suggestion?.reviewRoute, turn.caseRoute) }) };
}

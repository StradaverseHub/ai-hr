'use server';

import { getBrowserCommandSession } from '@/lib/session';
import { isAdmin } from '@/lib/authz-model';
import { TeamSettingError, addTeamMember, removeTeamMember, searchTeamLogins, setTeamDial, type TeamLogin } from '@/core/teams/settings';
import { confirmStartRun, discardStartRun, prepareStartRun, type StartRunPrepared, type StartRunResult } from '@/core/change-cards/start-run';
import { OwnTeamError, archiveOwnTeam, createOwnTeam, editOwnTeam } from '@/core/teams/own-teams';
import { ownTeamsCompanyIds } from './own-teams-scope';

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
 * caller's current company. The service checks both again before it writes. Read budget: test/own-teams-db.test.ts. */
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

export type OwnTeamRefusal = 'access' | 'off' | 'full' | 'duplicate' | 'notFound' | 'name' | 'job' | 'loops' | 'members' | 'dial' | 'unavailable';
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

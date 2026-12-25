'use server';

import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { z } from 'zod';

import { scopedSession } from '@/lib/scope';
import { ApiBuilderError } from '@/core/api-builder/access';
import { createAction, deleteAction, setActionPaused, updateAction, type ActionInput } from '@/core/api-builder/actions';
import { decideApproval, requestApproval, withdrawApproval } from '@/core/api-builder/approval';
import { archiveConnection, createConnection, updateConnection, type ConnectionInput } from '@/core/api-builder/connections';
import { runNow, sendTest, testConnectionToken } from '@/core/api-builder/run';
import { fail, okToast } from '../../_redirects';
import { apiBuilderReason } from './labels';

/**
 * Board 4972accf (API Builder, stage 1) — every write of the API Builder screens. Each action reads the session, hands
 * the form to one service (which checks the permission in every company again, inside its own transaction), and
 * returns to the page it came from with a translated message (?toast= / ?error=). The editors post their settings as
 * one JSON field; it is parsed here for shape only, and the service checks every value. Nothing here sends a secret
 * back: a secret is posted once and never read again.
 */
const BASE = '/admin/settings/api-builder';
const CONNECTIONS = `${BASE}/connections`;
const uuid = z.string().uuid();
const text = (fd: FormData, key: string) => String(fd.get(key) ?? '');

async function session() {
  const { s } = await scopedSession();
  return s;
}

async function refuse(path: string, error: unknown): Promise<never> {
  if (error instanceof ApiBuilderError) {
    const t = await getTranslations('apiBuilder');
    // A refused value names the field (a code such as "signIn.tokenUrl"); its sentence lives under `invalid`.
    const key = error.code === 'invalid' && error.detail ? `invalid.${error.detail.replace(/\./g, '_')}` : null;
    return fail(path, key && t.has(key) ? t(key) : t(`errors.${error.code}`));
  }
  return fail(path, error);
}

const id = (fd: FormData, key = 'id') => {
  const parsed = uuid.safeParse(text(fd, key));
  return parsed.success ? parsed.data : null;
};

// ── Connections ──────────────────────────────────────────────────────────────────────────────────────────────────────
const connectionPayload = z.object({
  id: uuid.nullable(), expectedVersionId: uuid.nullable(), name: z.string().max(500), companyIds: z.array(uuid).max(500),
  baseUrl: z.string().max(4000), receiverName: z.string().max(1000), receiverCountry: z.string().max(10), purpose: z.string().max(4000),
  signIn: z.record(z.string(), z.unknown()), secrets: z.record(z.string(), z.string().max(8192)),
}).strict();

export async function saveConnectionAction(fd: FormData) {
  const s = await session();
  const parsed = connectionPayload.safeParse((() => { try { return JSON.parse(text(fd, 'payload')); } catch { return null; } })());
  const back = parsed.success && parsed.data.id ? `${CONNECTIONS}/${parsed.data.id}` : `${CONNECTIONS}/new`;
  if (!parsed.success) return refuse(back, new ApiBuilderError('invalid'));
  const { id: connectionId, expectedVersionId, ...rest } = parsed.data;
  const input = { ...rest, secrets: Object.fromEntries(Object.entries(rest.secrets).filter(([, value]) => value.length > 0)) } as unknown as ConnectionInput;
  let target = back;
  try {
    if (connectionId) {
      if (!expectedVersionId) throw new ApiBuilderError('stale');
      await updateConnection(s, connectionId, expectedVersionId, input);
    } else {
      target = `${CONNECTIONS}/${(await createConnection(s, input)).id}`;
    }
  } catch (error) {
    await refuse(back, error);
  }
  const t = await getTranslations('apiBuilder');
  okToast(target, t(connectionId ? 'toast.connectionSaved' : 'toast.connectionCreated'));
}

export async function archiveConnectionAction(fd: FormData) {
  const s = await session();
  const connectionId = id(fd);
  if (!connectionId) return refuse(CONNECTIONS, new ApiBuilderError('not_found'));
  try {
    await archiveConnection(s, connectionId);
  } catch (error) {
    await refuse(`${CONNECTIONS}/${connectionId}`, error);
  }
  const t = await getTranslations('apiBuilder');
  okToast(CONNECTIONS, t('toast.connectionArchived'));
}

export async function testTokenAction(fd: FormData) {
  const s = await session();
  const connectionId = id(fd);
  if (!connectionId) return refuse(CONNECTIONS, new ApiBuilderError('not_found'));
  const back = `${CONNECTIONS}/${connectionId}`;
  let result: Awaited<ReturnType<typeof testConnectionToken>> | null = null;
  try {
    result = await testConnectionToken(s, connectionId);
  } catch (error) {
    await refuse(back, error);
  }
  const t = await getTranslations('apiBuilder');
  if (!result || result.ok === false) {
    const reason = result && result.ok === false ? apiBuilderReason(result.reason, result.status) : { key: 'other', values: {} };
    return fail(back, t('toast.tokenFailed', { reason: t(`reasons.${reason.key}`, reason.values) }));
  }
  if (result.ok === 'not_needed') okToast(back, t('toast.tokenNotNeeded'));
  okToast(back, t('toast.tokenOk', { expiresAt: result.expiresAt.toISOString().slice(0, 16).replace('T', ' ') + ' UTC' }));
}

// ── API actions ──────────────────────────────────────────────────────────────────────────────────────────────────────
const actionPayload = z.object({
  id: uuid.nullable(), expectedVersionId: uuid.nullable(), name: z.string().max(500), companyIds: z.array(uuid).max(500), connectionId: uuid,
  population: z.enum(['current', 'current_and_leavers']), fields: z.array(z.object({ id: z.string().max(200), key: z.string().max(200) }).strict()).max(200),
  method: z.enum(['POST', 'PUT']), path: z.string().max(2000), headers: z.array(z.object({ name: z.string().max(200), value: z.string().max(2000) }).strict()).max(50),
  shape: z.enum(['envelope', 'list']), batchSize: z.number().int(),
}).strict();

export async function saveActionAction(fd: FormData) {
  const s = await session();
  const parsed = actionPayload.safeParse((() => { try { return JSON.parse(text(fd, 'payload')); } catch { return null; } })());
  const back = parsed.success && parsed.data.id ? `${BASE}/${parsed.data.id}` : `${BASE}/new`;
  if (!parsed.success) return refuse(back, new ApiBuilderError('invalid'));
  const { id: actionId, expectedVersionId, ...input } = parsed.data;
  let target = back;
  try {
    if (actionId) {
      if (!expectedVersionId) throw new ApiBuilderError('stale');
      await updateAction(s, actionId, expectedVersionId, input as ActionInput);
    } else {
      target = `${BASE}/${(await createAction(s, input as ActionInput)).id}`;
    }
  } catch (error) {
    await refuse(back, error);
  }
  const t = await getTranslations('apiBuilder');
  okToast(target, t(actionId ? 'toast.actionSaved' : 'toast.actionCreated'));
}

export async function deleteActionAction(fd: FormData) {
  const s = await session();
  const actionId = id(fd);
  if (!actionId) return refuse(BASE, new ApiBuilderError('not_found'));
  try {
    await deleteAction(s, actionId);
  } catch (error) {
    await refuse(`${BASE}/${actionId}`, error);
  }
  const t = await getTranslations('apiBuilder');
  okToast(BASE, t('toast.actionDeleted'));
}

/** Pause or resume, read BY VALUE from the always-posted hidden `paused` field ('true' / 'false'). */
export async function setActionPausedAction(fd: FormData) {
  const s = await session();
  const actionId = id(fd);
  if (!actionId) return refuse(BASE, new ApiBuilderError('not_found'));
  const paused = text(fd, 'paused') === 'true';
  try {
    await setActionPaused(s, actionId, paused);
  } catch (error) {
    await refuse(`${BASE}/${actionId}`, error);
  }
  const t = await getTranslations('apiBuilder');
  okToast(`${BASE}/${actionId}`, t(paused ? 'toast.paused' : 'toast.resumed'));
}

export async function requestApprovalAction(fd: FormData) {
  const s = await session();
  const actionId = id(fd), versionId = id(fd, 'versionId');
  if (!actionId || !versionId) return refuse(BASE, new ApiBuilderError('not_found'));
  try {
    await requestApproval(s, actionId, versionId, text(fd, 'note').trim() || null);
  } catch (error) {
    await refuse(`${BASE}/${actionId}`, error);
  }
  const t = await getTranslations('apiBuilder');
  okToast(`${BASE}/${actionId}`, t('toast.approvalRequested'));
}

export async function decideApprovalAction(fd: FormData) {
  const s = await session();
  const actionId = id(fd, 'actionId'), approvalId = id(fd, 'approvalId');
  if (!actionId || !approvalId) return refuse(BASE, new ApiBuilderError('not_found'));
  const outcome = text(fd, 'outcome') === 'approved' ? 'approved' : 'rejected';
  try {
    await decideApproval(s, approvalId, outcome, text(fd, 'note').trim() || null);
  } catch (error) {
    await refuse(`${BASE}/${actionId}`, error);
  }
  const t = await getTranslations('apiBuilder');
  okToast(`${BASE}/${actionId}`, t(outcome === 'approved' ? 'toast.approved' : 'toast.rejected'));
}

export async function withdrawApprovalAction(fd: FormData) {
  const s = await session();
  const actionId = id(fd, 'actionId'), approvalId = id(fd, 'approvalId');
  if (!actionId || !approvalId) return refuse(BASE, new ApiBuilderError('not_found'));
  try {
    await withdrawApproval(s, approvalId);
  } catch (error) {
    await refuse(`${BASE}/${actionId}`, error);
  }
  const t = await getTranslations('apiBuilder');
  okToast(`${BASE}/${actionId}`, t('toast.withdrawn'));
}

/** Send test: three made-up employees, through the real sign-in and address. The result opens on the run's page. */
export async function sendTestAction(fd: FormData) {
  const s = await session();
  const actionId = id(fd);
  if (!actionId) return refuse(BASE, new ApiBuilderError('not_found'));
  let runId = '';
  try {
    runId = (await sendTest(s, actionId)).id;
  } catch (error) {
    await refuse(`${BASE}/${actionId}`, error);
  }
  redirect(`${BASE}/runs/${runId}`);
}

/** Run now: the approved version, all its employees, through the background service. Opens the run's page. */
export async function runNowAction(fd: FormData) {
  const s = await session();
  const actionId = id(fd);
  if (!actionId) return refuse(BASE, new ApiBuilderError('not_found'));
  let runId = '';
  try {
    runId = (await runNow(s, actionId)).runId;
  } catch (error) {
    await refuse(`${BASE}/${actionId}`, error);
  }
  redirect(`${BASE}/runs/${runId}`);
}

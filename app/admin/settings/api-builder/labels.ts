/**
 * Board 4972accf — how the API Builder screens word a run's outcome and an action's status. Client-safe and pure: the
 * pages translate the returned key under `apiBuilder.reasons` / `apiBuilder.status`. A reason never carries the
 * receiver's reply text (it can repeat employee data); only our own code and the HTTP status.
 */
const EGRESS = new Set([
  'invalid_url', 'not_https', 'credentials_in_url', 'port_not_allowed', 'own_host', 'dns', 'private_address', 'header_refused',
  'body_too_large', 'connect_timeout', 'timeout', 'connection', 'tls', 'reply_too_large',
]);
const OWN = new Set([
  'secret_missing', 'token_status', 'token_unreadable', 'token_missing', 'token_expiry_unreadable', 'approval_changed', 'field_access',
  'connection_archived', 'body_expired', 'forbidden', 'abandoned', 'job_ended',
]);

export type ApiBuilderReason = { key: string; values: Record<string, string | number> };

export function apiBuilderReason(code: string | null, status: number | null): ApiBuilderReason {
  if (!code) return { key: 'other', values: { code: '' } };
  const http = /^http_(\d{3})$/.exec(code);
  if (http) return { key: 'http', values: { status: Number(http[1]) } };
  if (code === 'token_status') return { key: 'token_status', values: { status: status ?? '' } };
  const egress = /^(token|send)_(.+)$/.exec(code);
  if (egress && EGRESS.has(egress[2])) return { key: `${egress[1]}Egress.${egress[2]}`, values: {} };
  if (OWN.has(code)) return { key: code, values: {} };
  return { key: 'other', values: { code } };
}

export type ApiActionStatus = 'paused' | 'pending' | 'draft' | 'approved' | 'changed';

/** One word for an action's state in the list and on its page. */
export function apiActionStatus(action: { pausedAt: Date | null; pending: boolean; approvedVersionId: string | null; currentVersion: { id: string } }): ApiActionStatus {
  if (action.pausedAt) return 'paused';
  if (action.pending) return 'pending';
  if (!action.approvedVersionId) return 'draft';
  return action.approvedVersionId === action.currentVersion.id ? 'approved' : 'changed';
}

import { z } from 'zod';

/**
 * d2736b4c — CC RECIPIENTS of a leave approval template, and the one fixed message a CC email may carry.
 *
 * A template lists SOURCES: the requester's Direct Superior and/or selected employees. Only employees in
 * the system can be copied (the approved plan: leave emails name the leave type, so they never go to a
 * typed-in outside address). At submission the sources are resolved to people and frozen on the request
 * (`leave_request.approval_cc`), like the approval steps; a later template edit never re-routes a request
 * already in flight.
 */
export const LEAVE_CC_SOURCE_KINDS = ['direct_manager', 'specific_employee'] as const;
export type LeaveCcSourceKind = (typeof LEAVE_CC_SOURCE_KINDS)[number];
export type LeaveCcSource = { kind: 'direct_manager' } | { kind: 'specific_employee'; employmentId: string };

/** At most this many sources on one template (the migration's CHECK holds the same number). */
export const LEAVE_CC_MAX_SOURCES = 20;
/** At most this many people frozen on one request. */
export const LEAVE_CC_MAX_RECIPIENTS = 50;

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

export class LeaveCcConfigError extends Error {
  constructor(public readonly code: 'tooMany' | 'invalid') {
    super(code === 'tooMany' ? `A template can copy at most ${LEAVE_CC_MAX_SOURCES} recipients` : 'A CC recipient is not valid');
    this.name = 'LeaveCcConfigError';
  }
}

/**
 * Read posted or stored CC sources. Strict: an unknown kind or a selected-employee source without a valid
 * employment id is refused rather than dropped, so a save never silently copies fewer people than shown.
 * Duplicates collapse; the order the administrator chose is kept.
 */
export function parseLeaveCcSources(raw: unknown): LeaveCcSource[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw new LeaveCcConfigError('invalid');
  const out: LeaveCcSource[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') throw new LeaveCcConfigError('invalid');
    const kind = (item as { kind?: unknown }).kind;
    let source: LeaveCcSource;
    if (kind === 'direct_manager') source = { kind };
    else if (kind === 'specific_employee') {
      const id = uuid.safeParse((item as { employmentId?: unknown }).employmentId);
      if (!id.success) throw new LeaveCcConfigError('invalid');
      source = { kind, employmentId: id.data.toLowerCase() };
    } else throw new LeaveCcConfigError('invalid');
    const key = source.kind === 'direct_manager' ? 'direct_manager' : `e:${source.employmentId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(source);
  }
  if (out.length > LEAVE_CC_MAX_SOURCES) throw new LeaveCcConfigError('tooMany');
  return out;
}

/** Tolerant read of a STORED column (already validated on write and by the CHECK): never throws. */
export function storedLeaveCcSources(raw: unknown): LeaveCcSource[] {
  try {
    return parseLeaveCcSources(raw);
  } catch {
    return [];
  }
}

/** One person frozen on a request: the employment id only (the requester's own session may not be allowed
 *  to read another employee's record). The person, address and login are read when the email is queued
 *  and checked again just before it is sent. */
export type LeaveCcRecipient = { source: LeaveCcSourceKind; employmentId: string };

/** The fixed allowlist a leave CC email carries. No reason, remarks, attachment, balance or pay field. */
export const leaveCcMessage = z
  .object({
    reference: z.uuid(),
    applicant: z.string().min(1).max(500),
    leaveType: z.string().min(1).max(500),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    level: z.number().int().min(1).max(20).nullable(),
    action: z.enum(['approved', 'rejected', 'cancelled', 'withdrawn']),
    actor: z.string().min(1).max(500),
    occurredAt: z.iso.datetime(),
  })
  .strict();
export type LeaveCcMessage = z.infer<typeof leaveCcMessage>;

export const leaveCcTarget = z
  .object({
    kind: z.literal('employee'),
    userId: z.uuid(),
    subject: z.string().min(1).max(512),
    email: z.email().max(320).regex(/^[\x21-\x7e]+$/),
    locale: z.enum(['en', 'ms', 'zh', 'vi', 'ta', 'th']),
    message: leaveCcMessage,
  })
  .strict();
export type LeaveCcTarget = z.infer<typeof leaveCcTarget>;

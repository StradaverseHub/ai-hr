// The one check a sender runs on a queued email just before it goes. Each kind that is worked out again has its own
// check, which would drop another kind's email, so a sender calls this and never one of them directly.
// email-sender.ts is that sender.
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { recheckQueued } from './email-service';
import { recheckGradehProgress } from './gradeh-progress-email';
import { recheckGradehReminder } from './gradeh-reminder-email';
import { recheckIdp27Mail } from './idp27-mail-service';
import { recheckLatePassMail } from './late-pass-reminder-email';
import { GH_PROG_KIND, IDP27_MAIL_KINDS, REDO_KIND } from './midyear-outbox-model';
import { recheckRedoEmail } from './redo-email';
import { recheckReminderMail } from './reminder-email';

/** True: send the row as it now reads. False: it is no longer queued, or was dropped with the reason on the row. */
export async function recheckBeforeSending(tx: Tx, tenantId: string, queueId: string, now: Date): Promise<boolean> {
  const [row] = await tx.execute<{ kind: string }>(sql`SELECT kind FROM public.onehr_email_queue
    WHERE tenant_id = ${tenantId} AND id = ${queueId}`);
  if (!row) return false;
  if (row.kind === REDO_KIND) return recheckRedoEmail(tx, tenantId, queueId);
  if ((IDP27_MAIL_KINDS as readonly string[]).includes(row.kind)) return recheckIdp27Mail(tx, tenantId, queueId, now);
  if (row.kind === 'reminder') return recheckReminderMail(tx, tenantId, queueId, now);
  if (row.kind === 'late_pass_reminder') return recheckLatePassMail(tx, tenantId, queueId, now);
  if (row.kind === 'gradeh_reminder') return recheckGradehReminder(tx, tenantId, queueId, now);
  if (row.kind === GH_PROG_KIND.hod || row.kind === GH_PROG_KIND.buceo) return recheckGradehProgress(tx, tenantId, queueId, now);
  return recheckQueued(tx, tenantId, queueId, async (kind) => { throw new Error(`onehr email: no check for ${kind}`); });
}

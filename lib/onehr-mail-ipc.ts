/** OneHR e-mail transport selection. Only the embedded relay (AUTH_PROVIDER=internal) with an active relay for the tenant can send,
 * as for candidate e-mail (recruitment-candidate-email-ipc.ts). Null otherwise, and the sender then claims nothing. */
import { internalSelected } from './internal-auth/config';

export type OnehrMail = { to: string; cc?: string; subject: string; text: string; html: string; messageId: string };
/** A tenant's sender for one run: the installation host for Message-IDs, and the send itself. */
export type OnehrMailSender = { host: string; send: (mail: OnehrMail) => Promise<void> };

export async function onehrMailSender(tenantId: string): Promise<OnehrMailSender | null> {
  if (!internalSelected()) return null;
  return (await import('./internal-auth/onehr-mail')).internalOnehrMailSender(tenantId);
}

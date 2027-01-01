/** OneHR e-mail through the embedded relay. Authentication owns the relay: the caller supplies the message and its delivery identity,
 * never relay settings or a From address. The From address and display name are the tenant's bound sender (lifecycle 'noreply'
 * binding) or the installation's active relay. */
import { readLifecycleRelayTx } from './active-relay';
import { internalConfig } from './config';
import { admittedAuthSql } from './store';
import { sendSmtp, type MailTransport } from './smtp';
import type { OnehrMailSender } from '../onehr-mail-ipc';

/** Null when the tenant has no active relay. */
export async function internalOnehrMailSender(tenantId: string, transport: MailTransport = sendSmtp): Promise<OnehrMailSender | null> {
  const active = await readLifecycleRelayTx(admittedAuthSql, tenantId);
  if (!active) return null;
  return {
    host: new URL(internalConfig().origin).hostname,
    send: async (mail) => {
      await transport(active.relay, { to: mail.to, ...(mail.cc ? { cc: [mail.cc] } : {}), subject: mail.subject, text: mail.text,
        html: mail.html, attachments: [], ...(active.senderName ? { senderName: active.senderName } : {}), messageId: mail.messageId });
    },
  };
}

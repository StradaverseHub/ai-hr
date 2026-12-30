// The new joiner notice (OneHR `_notify_joiners`): queued to the notification addresses of the admins whose business group
// or unit the joiners came into. The database picks who (18605); only the words are made here. Nothing is sent.
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { renderTemplate } from './email-layout';
import { catalogueEntry } from './email-service';

type Notice = { userId: string; name: string; groupId: string; group: string; n: number };
type Facts = { words: Record<string, string>; notices: Notice[] };

/** Call once per add or import, inside its transaction, with the employments it made. A failed email never undoes it. */
export async function queueJoinerNotice(tx: Tx, employmentIds: readonly string[]): Promise<void> {
  if (!employmentIds.length) return;
  try {
    await tx.transaction(async (sp) => {
      const [row] = [...await sp.execute<{ facts: Facts | null }>(sql`
        select app.onehr_admin_joiner_facts(array(select jsonb_array_elements_text(${JSON.stringify(employmentIds)}::jsonb))::uuid[]) as facts`)];
      if (!row?.facts) return;
      const entry = catalogueEntry('admin_joiners');
      const words = { ...entry.defaults, ...row.facts.words };
      const base = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, '');
      for (const n of row.facts.notices) {
        const mail = renderTemplate(entry, words, {
          display_name: n.name, group: n.group, who: n.n === 1 ? 'Someone new' : `${n.n} people`,
          joiners: `${n.n} new joiner${n.n === 1 ? '' : 's'}`,
        }, base ? `${base}/performance/people/joiners` : undefined);
        await sp.execute(sql`select app.onehr_admin_joiner_queue(${n.userId}::uuid, ${mail.subject}, ${mail.html}, ${n.groupId}::uuid)`);
      }
    });
  } catch (error) {
    console.error('onehr joiner notice not queued', error instanceof Error ? error.name : 'unknown');
  }
}

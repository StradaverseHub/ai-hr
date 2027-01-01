/** One person's AI conversations, read only, for the super admin (live OneHR's /admin/users/<uid>/conversation). The
 * database decides who may read and writes the log row before it returns a word (migration 20011). Nothing here is
 * offered to a download, a search or another page. */
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';

export type ConversationCycle = {
  id: string; name: string; own: { n: number; theirs: number }; lead: { n: number; theirs: number };
};
const PARTS = ['setting', 'evidence', 'journey', 'results', 'moderation', 'competency', 'career', 'feedback',
  'calibration-performance', 'calibration-potential', 'calibration-both', 'chairman',
  'gradeh-potential', 'gradeh-performance', 'gradeh-unit'] as const;
export type ConversationPart = (typeof PARTS)[number];
const saidSchema = z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string(), at: z.string(), drafted: z.boolean().nullable() }));
export type ConversationMessage = z.infer<typeof saidSchema>[number];
/** One heading: a part and, on the leader's side, whom it was about. Oldest message first. */
export type ConversationThread = { part: ConversationPart; about: string | null; messages: ConversationMessage[] };
export type PersonConversation = {
  name: string; cycles: ConversationCycle[];
  /** The cycle opened, or null when the person has nothing on record (in the cycle asked for, if one was). */
  cycle: ConversationCycle | null; own: ConversationThread[]; lead: ConversationThread[];
};

/** The database's own answer, not the session's: the readers of 20011 ask the same function. */
async function isSuperTx(tx: Tx): Promise<boolean> {
  const [r] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_ye_super() as ok`);
  return r?.ok === true;
}

async function cyclesTx(tx: Tx, employmentId: string): Promise<ConversationCycle[]> {
  const rows = await tx.execute<{ cycle_id: string; cycle_name: string; own_messages: number; own_theirs: number; lead_messages: number; lead_theirs: number }>(
    sql`select * from app.onehr_person_conversations(${employmentId}::uuid)`);
  return Array.from(rows, (r) => ({
    id: r.cycle_id, name: r.cycle_name, own: { n: r.own_messages, theirs: r.own_theirs }, lead: { n: r.lead_messages, theirs: r.lead_theirs },
  }));
}

/** How much is on record per cycle, newest cycle first; no words, so no log row. Null for anyone but the super admin. */
export async function listPersonConversations(ctx: SessionContext, employmentId: string): Promise<ConversationCycle[] | null> {
  if (!z.uuid().safeParse(employmentId).success) return null;
  return withPerformanceTenant(ctx, async (tx) => ((await isSuperTx(tx)) ? cyclesTx(tx, employmentId) : null));
}

/** Opens one cycle's words: the one asked for, never another in its place, or the newest when none is asked for. Each
 * open is one log row; if it cannot be written this throws and nothing is returned. Null = not found. */
export async function openPersonConversation(ctx: SessionContext, employmentId: string, cycleId?: string): Promise<PersonConversation | null> {
  if (!z.uuid().safeParse(employmentId).success) return null;
  return withPerformanceTenant(ctx, async (tx) => {
    if (!(await isSuperTx(tx))) return null;
    const [who] = await tx.execute<{ name: string }>(sql`select p.full_name as name from employment e
      join person p on p.id = e.person_id and p.tenant_id = e.tenant_id
      where e.id = ${employmentId}::uuid and e.tenant_id = app.current_tenant_id() and p.voided_at is null`);
    if (!who) return null;
    const cycles = await cyclesTx(tx, employmentId);
    const cycle = (cycleId ? cycles.find((c) => c.id === cycleId) : cycles[0]) ?? null;
    if (!cycle) return { name: who.name, cycles, cycle, own: [], lead: [] };
    const rows = Array.from(await tx.execute<{ side: string; part: string; about: string | null; said: unknown }>(
      sql`select * from app.onehr_open_person_conversation(${employmentId}::uuid, ${cycle.id}::uuid)`));
    const side = (wanted: string) => threads(rows.filter((r) => r.side === wanted));
    return { name: who.name, cycles, cycle, own: side('own'), lead: side('lead') };
  });
}

/** One heading per part and person, in the order they were first spoken. */
function threads(rows: { part: string; about: string | null; said: unknown }[]): ConversationThread[] {
  const found = new Map<string, ConversationThread>();
  for (const r of rows) {
    const part = z.enum(PARTS).parse(r.part), key = JSON.stringify([part, r.about]);
    const thread = found.get(key) ?? { part, about: r.about, messages: [] };
    thread.messages.push(...saidSchema.parse(r.said));
    found.set(key, thread);
  }
  const at = (m: ConversationMessage | undefined) => (m ? Date.parse(m.at) : 0);
  const all = [...found.values()];
  for (const t of all) t.messages.sort((a, b) => at(a) - at(b));
  return all.sort((a, b) => at(a.messages[0]) - at(b.messages[0]));
}

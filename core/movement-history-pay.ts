import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import {
  isMovementHistoryPayField, normaliseHistoryPayGiven, normaliseHistoryPayValue, type HistoryPayFacts, type HistoryPayGiven,
} from '../lib/movement-history-pay';
import { HISTORICAL_PAY_COLUMNS, type HistoricalPay, type HistoricalPayColumn } from '../lib/movement-historical-record';

export async function canWriteMovementHistoryPayTx(tx: Tx, employmentId: string, companyIds: string[] = []) {
  return (await movementHistoryPayEmploymentsTx(tx, [{ employmentId, companyIds }])).has(employmentId);
}

/** The same question for several employees in one statement: whose pay this person may see and write, given the companies
 * each one's records name (board af21d85f, Import History of an overwrite). */
export async function movementHistoryPayEmploymentsTx(tx: Tx, rows: readonly { employmentId: string; companyIds: readonly string[] }[]): Promise<Set<string>> {
  if (!rows.length) return new Set();
  const allowed = await tx.execute<{ id: string }>(sql`
    select e.id from jsonb_to_recordset(${JSON.stringify(rows.map((row) => ({ id: row.employmentId, companies: row.companyIds })))}::jsonb) as w(id uuid, companies jsonb)
    join public.employment e on e.id=w.id
    where app.can_admin_employment(e.id) and app.can_admin_payroll_for(e.company_id)
      and not exists(
        select from jsonb_array_elements_text(w.companies) c(id)
        where not coalesce(app.can_admin_payroll_for(c.id::uuid), false)
      )
  `);
  return new Set([...allowed].map((row) => row.id));
}

export function canWriteMovementHistoryPay(ctx: SessionContext, employmentId: string) {
  return withTenant(ctx, (tx) => canWriteMovementHistoryPayTx(tx, employmentId));
}

export function normaliseMovementHistoryPay(facts: HistoryPayFacts): HistoryPayFacts | null {
  const canonical: HistoryPayFacts = {};
  for (const [field, fact] of Object.entries(facts)) {
    if (!isMovementHistoryPayField(field)) return null;
    const before = normaliseHistoryPayValue(field, fact.before);
    const after = fact.after == null ? undefined : normaliseHistoryPayValue(field, fact.after);
    if (before == null || after === null) return null;
    canonical[field] = { before, ...(after !== undefined ? { after } : {}) };
  }
  return canonical;
}

export async function readMovementHistoryPayTx(tx: Tx, employmentId: string, eventId: string) {
  const [row] = await tx.execute<{ facts: HistoryPayFacts }>(sql`
    select facts from app.movement_history_pay_evidence
    where event_id=${eventId}::uuid and employment_id=${employmentId}::uuid
  `);
  return row?.facts;
}

export async function storeMovementHistoryPayTx(
  tx: Tx, employmentId: string, eventId: string, companyIds: string[], facts: HistoryPayFacts | HistoryPayGiven,
) {
  await tx.execute(sql`
    insert into app.movement_history_pay_evidence(event_id,tenant_id,employment_id,company_ids,facts)
    values(${eventId}::uuid,app.current_tenant_id(),${employmentId}::uuid,
      array(select jsonb_array_elements_text(${JSON.stringify(companyIds)}::jsonb))::uuid[],
      ${JSON.stringify(facts)}::jsonb)
  `);
}

/** Board 8753bcbc — keep the pay cells of one historical record. The insert rule of the store (10680) accepts them only for
 * an event of that kind, recorded by this user in this transaction's tenant, with payroll access to the company. */
export async function storeHistoricalPayTx(tx: Tx, employmentId: string, eventId: string, companyId: string, pay: HistoricalPay) {
  const facts = normaliseHistoryPayGiven(pay);
  if (!facts) throw new Error('movement_historical_pay.invalid');
  await storeMovementHistoryPayTx(tx, employmentId, eventId, [companyId], facts);
}

/** The pay cells of one historical record, in template order. Null when the caller may not read them (row security). */
export async function readHistoricalPayTx(tx: Tx, employmentId: string, eventId: string): Promise<{ column: HistoricalPayColumn; value: string }[] | null> {
  const facts = (await readMovementHistoryPayTx(tx, employmentId, eventId)) as HistoryPayGiven | undefined;
  if (!facts) return null;
  return HISTORICAL_PAY_COLUMNS.flatMap((column) => { const value = facts[column]?.given; return typeof value === 'string' ? [{ column, value }] : []; });
}

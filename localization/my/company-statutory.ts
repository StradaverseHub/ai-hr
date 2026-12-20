/**
 * Malaysia company-level statutory identity (localization pack, ADR-0008 / ADR-0009).
 * Each legal entity files under its own employer registrations (KWSP / PERKESO / LHDN E-no /
 * MyInvois TIN / SSM). Upsert keyed by company; admin-managed (RLS).
 */
import { and, eq, sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../../db/client';
import { actorOf, appendEvent } from '../../db/events';
import { company, companyStatutoryMy } from '../../db/schema';
import { anyUuid } from '../../db/sql-arrays';
import type { HrdfStatus } from './statutory-tables';
import { EPF_RATE_ROUNDINGS, effectiveEpfRateRounding, type EpfRateRounding } from './epf-rounding';

/**
 * A PARTIAL PATCH of the company's statutory identity row (r226).
 *
 * ⚠ THE SEMANTICS CHANGED, AND THE CHANGE IS THE POINT. This used to be a FULL-ROW OVERWRITE: every one
 * of the five text fields was written as `p.x ?? null`, so a caller that named only its own field
 * silently blanked the other four. That was safe only while exactly ONE form on exactly one screen owned
 * the whole row. It no longer is: r226 puts each statutory body's filing number on that body's own card
 * (components/company-panel.tsx), so five different forms now write into this one row, and under the old
 * rule saving the EPF card would have NULLed SOCSO, LHDN, MyInvois and SSM — silently, behind a green
 * suite and a 200.
 *
 * The rule now:
 *   • a field the caller does NOT name is left exactly as it is on the stored row;
 *   • a field the caller names is written, and an empty string CLEARS it to NULL (that is how an
 *     operator blanks a number — the server action posts '' for a box that was emptied, and omits the
 *     key entirely for a box that form does not carry).
 *
 * `null` and `''` both mean "clear it"; `undefined` — or an absent key — means "don't touch it".
 */
export type CompanyStatutoryInput = {
  companyId: string;
  epfEmployerNo?: string | null;
  socsoEmployerCode?: string | null;
  lhdnEmployerNo?: string | null;
  myinvoisTin?: string | null;
  ssmRegistrationNo?: string | null;
  /** HRDF contribution rate (stored as not_registered / mandatory / optional = no / 1.0% / 0.5%
   *  contribution). Omitted on upsert = leave at the column default (insert) / unchanged (update). */
  hrdfStatus?: HrdfStatus;
  /** Board e742b5d2 — EPF Contribution Rounding Method. Written ONLY when provided: the Organization statutory
   *  forms never post it, so their saves leave it as it is. Stored as given; NULL (never set) reads as 'table'. */
  epfRateRounding?: EpfRateRounding;
};

/** Board e742b5d2 — a rounding-method save refused before any write: not an administrator for the company, not a
 *  Malaysian company, or not a method the setting knows. */
export class CompanyEpfRoundingError extends Error {
  constructor(readonly code: 'forbidden' | 'not_my_company' | 'invalid_method', message: string) {
    super(message);
    this.name = 'CompanyEpfRoundingError';
  }
}


/** The five text columns this row carries, in the order the screens present them. */
const STATUTORY_TEXT_FIELDS = [
  'epfEmployerNo',
  'socsoEmployerCode',
  'lhdnEmployerNo',
  'myinvoisTin',
  'ssmRegistrationNo',
] as const;

/** New-company policy only. Existing companies and later partial edits keep their saved rate. */
export async function initializeCompanyStatutoryMY(ctx: SessionContext, tx: Tx, companyId: string): Promise<void> {
  const [row] = await tx.insert(companyStatutoryMy)
    .values({ tenantId: ctx.tenantId, companyId, hrdfStatus: 'mandatory' })
    .onConflictDoNothing({ target: companyStatutoryMy.companyId })
    .returning({ id: companyStatutoryMy.id });
  if (row) await appendEvent(tx, {
    tenantId: ctx.tenantId, aggregateType: 'company-statutory-my', aggregateId: row.id,
    eventType: 'company.statutory.my.created', actor: actorOf(ctx),
    payload: { companyId, after: { hrdfStatus: 'mandatory' }, reason: 'new-company-default' },
  });
}

export async function setCompanyStatutoryMY(ctx: SessionContext, p: CompanyStatutoryInput) {
  // Only the fields the caller actually NAMED are written — see the type comment above. `''` is a real
  // instruction ("the operator cleared this box") and becomes NULL; `undefined` is the absence of one.
  const values: Partial<Record<(typeof STATUTORY_TEXT_FIELDS)[number], string | null>> & {
    hrdfStatus?: HrdfStatus;
  } = {};
  for (const f of STATUTORY_TEXT_FIELDS) {
    if (p[f] !== undefined) values[f] = p[f] || null;
  }
  // Default to not_registered on first insert; on update only change it when provided.
  if (p.hrdfStatus !== undefined) values.hrdfStatus = p.hrdfStatus;
  // Board e742b5d2 — the rounding method, only when the caller named it (the EPF settings card does; the
  // Organization statutory forms do not, so a filing-number save can never reset it).
  if (p.epfRateRounding !== undefined && !EPF_RATE_ROUNDINGS.includes(p.epfRateRounding)) {
    throw new CompanyEpfRoundingError('invalid_method', 'Choose Round by Table or Round to Next Ringgit.');
  }
  const roundingValues: { epfRateRounding?: EpfRateRounding } =
    p.epfRateRounding !== undefined ? { epfRateRounding: p.epfRateRounding } : {};
  return withTenant(ctx, async (tx) => {
    // Board e742b5d2 — a rounding-method save is a payroll calculation setting of ONE company: refuse it unless
    // the actor administers that company and it is a Malaysian company (one statement). Row security
    // (company_statutory_my WITH CHECK app.is_admin_for) remains the backstop for every write here.
    if (p.epfRateRounding !== undefined) {
      const [target] = await tx.execute<{ admin: boolean; country: string }>(sql`
        select app.is_admin_for(c.id) as admin, c.country from company c
        where c.id = ${p.companyId}::uuid and c.tenant_id = app.current_tenant_id()`);
      if (!target?.admin) throw new CompanyEpfRoundingError('forbidden', 'Only an administrator for this company may change its EPF rounding method.');
      if (String(target.country).toUpperCase() !== 'MY') throw new CompanyEpfRoundingError('not_my_company', 'The EPF rounding method applies to Malaysian companies only.');
    }
    // hrdfStatus is read alongside the id so a rate change can be audited old → new. Both editable
    // surfaces (Organization ▸ Statutory and Admin ▸ Payroll config) write through this one function.
    // e742b5d2: the rounding method is read with them for the same reason.
    const [existing] = await tx
      .select({ id: companyStatutoryMy.id, hrdfStatus: companyStatutoryMy.hrdfStatus, epfRateRounding: companyStatutoryMy.epfRateRounding })
      .from(companyStatutoryMy)
      .where(eq(companyStatutoryMy.companyId, p.companyId))
      .limit(1);
    let id: string;
    if (existing) {
      await tx
        .update(companyStatutoryMy)
        .set({ ...values, ...roundingValues, updatedAt: sql`now()` })
        .where(eq(companyStatutoryMy.id, existing.id));
      id = existing.id;
    } else {
      const [row] = await tx
        .insert(companyStatutoryMy)
        .values({ tenantId: ctx.tenantId, companyId: p.companyId, ...values, ...roundingValues })
        .returning({ id: companyStatutoryMy.id });
      id = row.id;
    }
    // Audit trail for the HRDF Contribution Rate: emit the repo's { before, after } convention so
    // lib/audit-format renders an accented "old → new" line (actor + timestamp ride the envelope).
    // Gated on an actual CHANGE, not merely "provided" — both forms post hrdfStatus on every save
    // (it is a select with a defaultValue), so a provided-gate would log before == after noise on
    // every EPF/SOCSO-only edit.
    const hrdfChanged =
      existing !== undefined && p.hrdfStatus !== undefined && existing.hrdfStatus !== p.hrdfStatus;
    // Board e742b5d2 — the rounding method, audited on an actual change of the EFFECTIVE method (NULL and a
    // missing row both mean Round by Table, so saving Round by Table over a never-set company is not a change).
    const roundingBefore = effectiveEpfRateRounding(existing?.epfRateRounding);
    const roundingChanged = p.epfRateRounding !== undefined && roundingBefore !== p.epfRateRounding;
    const before = {
      ...(hrdfChanged ? { hrdfStatus: existing.hrdfStatus } : {}),
      ...(roundingChanged ? { epfRateRounding: roundingBefore } : {}),
    };
    const after = {
      ...(hrdfChanged ? { hrdfStatus: p.hrdfStatus } : {}),
      ...(roundingChanged ? { epfRateRounding: p.epfRateRounding } : {}),
    };
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'company-statutory-my',
      aggregateId: id,
      eventType: existing ? 'company.statutory.my.updated' : 'company.statutory.my.created',
      actor: actorOf(ctx),
      payload: hrdfChanged || roundingChanged
        ? { companyId: p.companyId, before, after }
        : { companyId: p.companyId },
    });
    return { id };
  });
}

export function getCompanyStatutoryMY(ctx: SessionContext, companyId: string) {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select()
      .from(companyStatutoryMy)
      .where(eq(companyStatutoryMy.companyId, companyId))
      .limit(1);
    return row ?? null;
  });
}

export function listCompanyStatutoryMY(ctx: SessionContext) {
  return withTenant(ctx, (tx) => tx.select().from(companyStatutoryMy));
}

/**
 * Board e742b5d2 — the EPF settings card's companies and their saved rounding method, in ONE statement whatever the
 * number of companies (one uuid[] parameter, ADR 0181 rule 3). Only Malaysian companies among `companyIds` are
 * returned, ordered by name; a company with no statutory row, or a NULL method, reads as Round by Table. Row
 * security bounds both tables to the tenant; `companyIds` is the caller's already-authorized company scope.
 */
export function listCompanyEpfRoundingMY(ctx: SessionContext, companyIds: readonly string[]) {
  return withTenant(ctx, async (tx) => {
    if (companyIds.length === 0) return [];
    const rows = await tx
      .select({ companyId: company.id, name: company.legalName, epfRateRounding: companyStatutoryMy.epfRateRounding })
      .from(company)
      .leftJoin(companyStatutoryMy, eq(companyStatutoryMy.companyId, company.id))
      .where(and(anyUuid(company.id, companyIds), sql`upper(${company.country}) = 'MY'`))
      .orderBy(company.legalName, company.id);
    return rows.map((r) => ({ companyId: r.companyId, name: r.name, rounding: effectiveEpfRateRounding(r.epfRateRounding) }));
  });
}

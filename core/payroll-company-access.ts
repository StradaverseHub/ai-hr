/**
 * Board 3a58ec92 — which companies a payroll screen may show, and the refusal of every other company a request names.
 *
 * Being employed at a company never adds admin access to it. Payroll screens show only the companies the person
 * administers payroll for (app.can_admin_payroll_for, read once as a set by core/read.ts payrollAdminCompanies, the same
 * answer payroll_cycle's read rule asks since migration 8470), narrowed by the admin company context the page already
 * resolved (lib/scope.ts scopedAdmin). A request that names any other company — a typed link, an edited form, a
 * tampered server-action argument — is refused as a whole with one generic message that names nothing about the
 * company, and the attempt is written to the payroll access log (core/payroll-audit/access-log.ts, action `refused`:
 * the person, the surface, the company id asked for and the time). Nothing of the refused company is read: its id is
 * only compared with the person's own set.
 */
import type { SessionContext, Tx } from '../db/client';
import { payrollAdminCompanies } from './read';
import { recordPayrollAccessRefused } from './payroll-audit/access-log';
import type { PayrollAccessSurface } from './payroll-audit/types';

/** The one message every refusal shows. It names no company. */
export const PAYROLL_COMPANY_REFUSED_MESSAGE = 'You do not have access to this company.';

/** Where a refused payroll screen lands: Payroll Process, showing the one localized refusal message
 *  (payroll.process.reason.NOT_AUTHORIZED). */
export const PAYROLL_COMPANY_REFUSED_HREF = '/payroll/process?denied=company';

export class PayrollCompanyAccessRefused extends Error {
  readonly code = 'NOT_AUTHORIZED' as const;
  constructor() {
    super(PAYROLL_COMPANY_REFUSED_MESSAGE);
    this.name = 'PayrollCompanyAccessRefused';
  }
}

/**
 * The companies a payroll screen shows: the person's payroll-administered companies, narrowed to the admin company
 * context (`scopeIds`, role-covered companies only). One statement. Ordered by name.
 */
export async function payrollScreenCompanies(ctx: SessionContext, scopeIds: readonly string[], existingTx?: Tx) {
  const scope = new Set(scopeIds);
  return (await payrollAdminCompanies(ctx, existingTx)).filter((company) => scope.has(company.id));
}

/**
 * Refuse unless every company the request names is one the person administers payroll for. Returns the administered
 * companies by id (one statement) so the caller can name them; on refusal records the attempt (one `refused` entry per
 * company asked for) and throws PayrollCompanyAccessRefused. An empty request is allowed (the caller decides what
 * "no company" means).
 */
export async function assertPayrollCompanies(
  ctx: SessionContext,
  requested: readonly string[],
  where: Readonly<{ surface: PayrollAccessSurface; batchId?: string; payPeriod?: string }>,
): Promise<Map<string, string>> {
  const administered = new Map((await payrollAdminCompanies(ctx)).map((company) => [company.id, company.name]));
  const refused = [...new Set(requested.filter(Boolean))].filter((id) => !administered.has(id));
  if (refused.length) await refusePayrollCompanies(ctx, refused, where);
  return administered;
}

/** Record the refused attempt and throw the generic refusal. */
export async function refusePayrollCompanies(
  ctx: SessionContext,
  companyIds: readonly string[],
  where: Readonly<{ surface: PayrollAccessSurface; batchId?: string; payPeriod?: string }>,
): Promise<never> {
  await recordPayrollAccessRefused(ctx, { surface: where.surface, companyIds, batchId: where.batchId, payPeriod: where.payPeriod });
  throw new PayrollCompanyAccessRefused();
}

export function isPayrollCompanyAccessRefused(error: unknown): error is PayrollCompanyAccessRefused {
  return error instanceof PayrollCompanyAccessRefused;
}

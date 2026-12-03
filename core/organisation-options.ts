/** The four organisation option lists (departments, positions, business units, locations) of the Personnel
 * assignment and Movement forms, for one company or for many at once.
 *
 * Why the many-company read exists (3 December 2026): the Movement form offers every company the actor administers
 * as an Entity Transfer destination, each with its own lists. Reading them per company was four statements per
 * company, run one after another in the request's shared read transaction, so a New Movement or Edit Movement open
 * grew linearly with the number of companies (a per-company loop in a request, docs/SCALE-AND-RELEASE-RULES.md).
 * Here each list is read ONCE for all the companies and split per company in memory, by the rule the readers' SQL
 * applies:
 *   - a System Label (department, position, business unit) is usable by company X when X exists for this reader and
 *     the label is global or explicitly assigned to X (visibleLabelIdsCondition; labelRowUsableByCompany below is its label
 *     half, and the company read below is its existence half);
 *   - a location belongs to its own company (listLocations filters on location.company_id and joins company).
 * Each per-company list keeps the readers' own order (name, title, code), because filtering preserves it.
 * test/organisation-options-by-company.test.ts holds the split equal to the per-company reads.
 */
import { inArray } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { company } from '../db/schema';
import { listBusinessUnits, listPositions } from './admin';
import { listLocations } from './location';
import { listDepartments } from './read';

/** visibleLabelIdsCondition's (core/system-labels.ts) label half for ONE company, over a row read with
 * labelCompanyIdsSql: global, or explicitly assigned to that company. Its existence half is the company read below.
 * Kept here, not in core/system-labels.ts, so the AI-approved source closure does not move for a read helper. */
export function labelRowUsableByCompany(
  row: { isGlobal: boolean | null; assignedCompanyIds: readonly string[] | null },
  companyId: string,
): boolean {
  return row.isGlobal === true || (row.assignedCompanyIds ?? []).includes(companyId);
}

function readListsTx(ctx: SessionContext, tx: Tx, companyIds: string[]) {
  return Promise.all([
    listDepartments(ctx, { companyIds }, tx),
    listPositions(ctx, { companyIds }, tx),
    listBusinessUnits(ctx, { companyIds }, tx),
    listLocations(ctx, companyIds, {}, tx),
  ]);
}

export type OrganisationOptions = Awaited<ReturnType<typeof readListsTx>>;

/** One company's four lists, exactly as the per-company readers return them. */
export function readOrganisationOptions(ctx: SessionContext, companyId: string): Promise<OrganisationOptions> {
  return withTenant(ctx, tx => readListsTx(ctx, tx, [companyId]));
}

/** Each company's four lists from one read of each list for all of them (five statements, whatever the count). A
 * company this reader cannot see gets empty lists, as its own per-company read would. */
export async function readOrganisationOptionsByCompany(
  ctx: SessionContext,
  companyIds: readonly string[],
): Promise<Map<string, OrganisationOptions>> {
  const ids = [...new Set(companyIds)];
  const out = new Map<string, OrganisationOptions>();
  if (!ids.length) return out;
  const [visible, [departments, positions, businessUnits, locations]] = await withTenant(ctx, async tx => {
    const seen = await tx.select({ id: company.id }).from(company).where(inArray(company.id, ids));
    return [new Set(seen.map(row => row.id)), await readListsTx(ctx, tx, ids)] as const;
  });
  for (const id of ids) {
    out.set(id, visible.has(id)
      ? [
          departments.filter(row => labelRowUsableByCompany(row, id)),
          positions.filter(row => labelRowUsableByCompany(row, id)),
          businessUnits.filter(row => labelRowUsableByCompany(row, id)),
          locations.filter(row => row.companyId === id),
        ]
      : [[], [], [], []]);
  }
  return out;
}

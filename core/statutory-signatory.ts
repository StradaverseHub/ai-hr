/**
 * Board 3c2cbc4e — THE ONE OWNER of "who signs for this company's statutory body, and as what".
 *
 * A company's authorised signatory (company_statutory_authority.signatory_person_id) may be an active employee of
 * any company the administrator manages, for example a group director employed by a sister company. Every form that
 * prints the signatory block (EPF Borang A, LHDN CP39, Borang E/EA through app.ea_signatory, PERKESO Borang 8B and the
 * SIP registration header, CP22A and CP21) reads it here, so they cannot disagree about the person or the position.
 *
 * The answer is the database projection app.statutory_signatory_officers (migration 9680): one row per body of the
 * company whose configuration names a signatory, and only when the caller administers payroll for that company (the
 * row's own read rule). It returns the name, IC, e-mail and position (the current assignment in this company first,
 * otherwise the person's current active assignment anywhere), the Employee ID and company of the employment that
 * describes them, and whether they still hold an active employment. One statement for every body of the company.
 *
 * Not a payroll implementation module: the forms of the Malaysian pack, the reporting core and the payroll service
 * read it alike, so it sits outside the payroll pack boundary (test/payroll-pack-drift.test.ts) on purpose.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { isStatutoryAuthority, type StatutoryAuthority } from '../lib/statutory-authorities';

export type StatutorySignatoryOfficer = {
  authority: StatutoryAuthority;
  personId: string;
  name: string;
  ic: string | null;
  email: string | null;
  /** The position (Jawatan): this company's current assignment first, otherwise the current one anywhere. */
  position: string | null;
  /** The employment that describes them: an active one first, this company's first, the latest hire first. */
  employeeCode: string | null;
  companyId: string | null;
  companyName: string | null;
  /** That employment is with the company whose body this is. */
  sameCompany: boolean;
  /** They still hold an employment with no termination date, in any company. */
  active: boolean;
};

type OfficerRow = {
  authority: string;
  signatory_person_id: string;
  officer_name: string;
  officer_ic: string | null;
  officer_email: string | null;
  officer_position: string | null;
  employee_code: string | null;
  employment_company_id: string | null;
  employment_company_name: string | null;
  same_company: boolean;
  active: boolean;
};

function officerOf(r: OfficerRow): StatutorySignatoryOfficer[] {
  if (!isStatutoryAuthority(r.authority)) return [];
  return [{
    authority: r.authority,
    personId: r.signatory_person_id,
    name: r.officer_name,
    ic: r.officer_ic,
    email: r.officer_email,
    position: r.officer_position,
    employeeCode: r.employee_code,
    companyId: r.employment_company_id,
    companyName: r.employment_company_name,
    sameCompany: !!r.same_company,
    active: !!r.active,
  }];
}

/** Every saved signatory of one company, by body (empty when the caller does not administer its payroll). */
export async function statutorySignatoryOfficersTx(tx: Tx, companyId: string): Promise<StatutorySignatoryOfficer[]> {
  const rows = await tx.execute<OfficerRow>(sql`select * from app.statutory_signatory_officers(${companyId}::uuid)`);
  return rows.flatMap(officerOf);
}

/** One body's saved signatory, or null when the body has none (or the caller does not administer its payroll). */
export async function statutorySignatoryOfficerTx(
  tx: Tx,
  companyId: string,
  authority: StatutoryAuthority,
): Promise<StatutorySignatoryOfficer | null> {
  const rows = await tx.execute<OfficerRow>(
    sql`select * from app.statutory_signatory_officers(${companyId}::uuid) o where o.authority = ${authority}`,
  );
  return rows.flatMap(officerOf)[0] ?? null;
}

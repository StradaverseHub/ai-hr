/**
 * Board b8b9972e — THE RECORDS SIP 2 AND SIP 2A ARE FILLED FROM, read set-based. Not a template: each form keeps its
 * own population rule, columns and mapping (./sip-2.ts, ./sip-2a.ts). This file only owns "read these facts for
 * these employments", so the two forms cannot read one person's date of birth or identity number differently.
 *
 * NOTHING NEW IS STORED; NO MIGRATION. Every fact is a column that already exists:
 *   • the employer: `company.legal_name`, `company_statutory_my.socso_employer_code` (No. Kod Majikan) and
 *     `ssm_registration_no` (MyCoID), and the `socso` row of `company_statutory_authority` — its phone, e-mail and
 *     signatory, whose name, IC (No. KPPN) and current position (Jawatan) are read the way Borang A reads its own;
 *   • the employee: `person.full_name`, `date_of_birth`, `gender`, `race`, `nationality`;
 *     `employee_statutory_my.ic_number` / `passport_number` / `epf_citizenship`, decided by `statutoryIdentityFor`
 *     (the one rule Borang A and Borang 8A use); the start date as Borang 8A reads it (`employmentInformationAt
 *     ('joinDate')`, else the hire date); the position title on the dated assignment in force at the month's end (or
 *     on the termination date when that is earlier);
 *   • the month's wage, for column (9): `bases.socsoEis` off the month's payslips, through `monthWagesFrom`
 *     (./statutory-month-wage.ts) — taken, never computed.
 *
 * SET-BASED, AND BOUNDED BY THE CALLER (docs/SCALE-AND-RELEASE-RULES.md): one statement for the people, one for their
 * wages, whatever the head count; a Detail Listing passes the ids of one page.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../../db/client';
import { employmentInformationAt, informationReportRelation } from '../../core/information-correction-history';
import { employment } from '../../db/schema';
import { uuidArrayParam } from '../../db/sql-arrays';
import { formDate } from '../../lib/borang-8a';
import { statutoryIdentityFor, type StatutoryIdentity } from './statutory-identity';
import { monthWageFor, monthWagesFrom } from './statutory-month-wage';

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The month's first and last day, as ISO dates. Throws on a malformed month rather than reading a plausible one. */
export function monthBounds(periodKey: string): { first: string; last: string } {
  if (!PERIOD.test(periodKey)) throw new Error(`SIP registration: the month must be YYYY-MM, got ${periodKey}`);
  const [y, m] = periodKey.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { first: `${periodKey}-01`, last: `${periodKey}-${String(days).padStart(2, '0')}` };
}

/** Who a form covers. SIP 2: joined inside the month. SIP 2A: in employment at any point of the month. */
export type SipPopulation = 'joined' | 'employed';

/**
 * `( … ) g` — one row per employment of the company that the form covers, with the keyset's `name` and the search's
 * identity numbers. `g.start` is the start date as text (join date, else hire date).
 */
export function sipPopulationSource(p: { companyId: string; periodKey: string; population: SipPopulation }): SQL {
  const { first, last } = monthBounds(p.periodKey);
  const rel = (k: 'employment' | 'person' | 'employee_statutory_my') => informationReportRelation(k, p.companyId, p.periodKey);
  const start = sql`coalesce(${employmentInformationAt('joinDate', sql`${first}`, sql`${employment.joinDate}`)}, employment.hired_on::text)`;
  const covered =
    p.population === 'joined'
      ? sql`left(${start}, 7) = ${p.periodKey}`
      : sql`${start} <= ${last} and (employment.terminated_on is null or employment.terminated_on >= ${first}::date)`;
  return sql`(
    select employment.id as employment_id, person.full_name as name,
      coalesce(employment.employee_code, '') as staff_no,
      coalesce(employee_statutory_my.ic_number, '') as ic_number,
      coalesce(employee_statutory_my.passport_number, '') as passport_number,
      employee_statutory_my.epf_citizenship as citizenship, person.nationality,
      person.date_of_birth::text as dob, person.gender, person.race,
      ${start} as start, employment.terminated_on as stop
    from ${rel('employment')}
    join ${rel('person')} on person.id = employment.person_id
    left join ${rel('employee_statutory_my')} on employee_statutory_my.person_id = employment.person_id
    where employment.company_id = ${p.companyId}::uuid and ${covered}
  ) g`;
}

/** Search: name, IC or passport number, across the whole population. */
export function sipSearchWhere(search: string | undefined, like: (s: string) => string): SQL {
  const term = (search ?? '').trim().slice(0, 100);
  if (!term) return sql`true`;
  const t = like(term);
  return sql`(g.name ilike ${t} or g.ic_number ilike ${t} or g.passport_number ilike ${t} or g.staff_no ilike ${t})`;
}

export type SipEmployeeFacts = {
  employmentId: string;
  staffNo: string;
  name: string;
  identity: StatutoryIdentity;
  /** ddmmyyyy, or ''. */
  dob: string;
  gender: string | null;
  race: string;
  /** ISO, the start date as Borang 8A reads it. */
  startIso: string;
  occupation: string;
  /** The month's SOCSO/EIS wage, or null when no run of the month recorded one (or its runs disagree). */
  wage: number | null;
};

/**
 * The facts of the population's employments — all of them, or only `ids` — in the population's order (name, then
 * employment id). Two statements: the people, then the month's payslip wages for exactly those people.
 */
export async function sipEmployeeFacts(
  tx: Tx,
  p: { companyId: string; periodKey: string; population: SipPopulation; ids?: readonly string[] },
): Promise<SipEmployeeFacts[]> {
  if (p.ids && p.ids.length === 0) return [];
  const { last } = monthBounds(p.periodKey);
  const source = sipPopulationSource(p);
  const only = p.ids ? sql`and g.employment_id = any(${uuidArrayParam(p.ids)})` : sql``;
  const asOf = sql`least(${last}::date, coalesce(g.stop, ${last}::date))`;
  const people = Array.from(
    await tx.execute<{
      employmentId: string;
      staffNo: string;
      name: string;
      dob: string | null;
      gender: string | null;
      race: string | null;
      nationality: string | null;
      ic: string;
      passport: string;
      citizenship: string | null;
      start: string;
      occupation: string | null;
    }>(sql`
      select g.employment_id as "employmentId", g.staff_no as "staffNo", g.name, g.dob, g.gender, g.race, g.nationality,
        g.ic_number as ic, g.passport_number as passport, g.citizenship, g.start, asg.title as occupation
      from ${source}
      -- The position on the dated assignment in force at the month's end, or on the termination date when that is
      -- earlier (core/org.ts getAssignmentAsOf's rule; a same-day handover goes to the newer row). Keyed by the
      -- assignment_employment_idx index, once per person on the page or form.
      left join lateral (
        select position.title from assignment
        left join position on position.id = assignment.position_id
        where assignment.employment_id = g.employment_id and assignment.superseded_at is null
          and assignment.valid_from <= ${asOf}
          and (assignment.valid_to is null or assignment.valid_to >= ${asOf})
        order by assignment.valid_from desc limit 1
      ) asg on true
      where true ${only}
      order by g.name, g.employment_id`),
  );
  if (people.length === 0) return [];
  // The month's payslips of exactly these people, every run of the month: `monthWagesFrom` takes the greatest
  // `run_seq` that stamped a SOCSO/EIS basis, and names a month whose runs disagree.
  const slips = Array.from(
    await tx.execute<{ employmentId: string; runSeq: number; statutory: unknown }>(sql`
      select payslip.employment_id as "employmentId", payroll_batch.run_seq as "runSeq", payslip.statutory
      from ${informationReportRelation('payslip', p.companyId, p.periodKey)}
      join payroll_batch on payroll_batch.id = payslip.batch_id
      where payroll_batch.company_id = ${p.companyId}::uuid and payroll_batch.pay_period = ${p.periodKey}
        and payslip.employment_id = any(${uuidArrayParam(people.map((r) => r.employmentId))})`),
  );
  const wages = monthWagesFrom(slips.map((s) => ({ employmentId: s.employmentId, runSeq: Number(s.runSeq), statutory: s.statutory })));
  return people.map((r) => {
    const w = monthWageFor(wages, r.employmentId);
    return {
      employmentId: r.employmentId,
      staffNo: r.staffNo ?? '',
      name: r.name,
      identity: statutoryIdentityFor({
        epfCitizenship: r.citizenship,
        nationality: r.nationality,
        icNumber: r.ic,
        passportNumber: r.passport,
      }),
      dob: formDate(r.dob),
      gender: r.gender,
      race: (r.race ?? '').trim(),
      startIso: r.start,
      occupation: (r.occupation ?? '').trim(),
      wage: w.socsoEisInconsistent ? null : w.socsoEis,
    };
  });
}

/**
 * FAILS CLOSED ON ADMINISTRATION, NOT ONLY ON VISIBILITY. The company context lists a company a principal merely
 * WORKS at (core/read.ts `allowedCompanies`), and these forms are not drawn from payroll runs, so there is no run
 * read to come back empty for an administrator of another company (the gate Borang 8A and the SIP schedule have).
 * One keyed statement, `app.is_admin_for` — the database's own rule (the bank-file route's check) — decides.
 */
export async function sipAdminFor(tx: Tx, companyId: string): Promise<boolean> {
  const [row] = Array.from(await tx.execute<{ ok: boolean }>(sql`select app.is_admin_for(${companyId}::uuid) as ok`));
  return row?.ok === true;
}

/** The employer block both forms print. Five keyed statements, whatever the head count. */
export async function sipEmployerHeader(tx: Tx, p: { companyId: string; periodKey: string }): Promise<Record<string, string>> {
  const [co] = Array.from(
    await tx.execute<{ name: string | null; code: string | null; ssm: string | null }>(sql`
      select company.legal_name as name, company_statutory_my.socso_employer_code as code,
        company_statutory_my.ssm_registration_no as ssm
      from company left join company_statutory_my on company_statutory_my.company_id = company.id
      where company.id = ${p.companyId}::uuid limit 1`),
  );
  const [auth] = Array.from(
    await tx.execute<{ phone: string | null; email: string | null; signatory: string | null }>(sql`
      select phone, email, signatory_person_id as signatory from company_statutory_authority
      where company_id = ${p.companyId}::uuid and authority = 'socso' limit 1`),
  );
  let rep: { name: string | null; ic: string | null; title: string | null } | undefined;
  if (auth?.signatory) {
    // The signatory's CURRENT assignment (valid_to null) in THIS company gives Jawatan — Borang A's own read. LEFT
    // joined throughout: a signatory who is not an employee here still prints their name.
    [rep] = Array.from(
      await tx.execute<{ name: string | null; ic: string | null; title: string | null }>(sql`
        select person.full_name as name, employee_statutory_my.ic_number as ic, position.title
        from ${informationReportRelation('person', p.companyId, p.periodKey)}
        left join ${informationReportRelation('employee_statutory_my', p.companyId, p.periodKey)}
          on employee_statutory_my.person_id = person.id
        left join employment on employment.person_id = person.id and employment.company_id = ${p.companyId}::uuid
        left join assignment on assignment.employment_id = employment.id and assignment.valid_to is null
          and assignment.superseded_at is null
        left join position on position.id = assignment.position_id
        where person.id = ${auth.signatory}::uuid
        limit 1`),
    );
  }
  return {
    employerCode: co?.code ?? '',
    mycoid: co?.ssm ?? '',
    companyName: co?.name ?? '',
    signatoryName: rep?.name ?? '',
    signatoryIc: rep?.ic ?? '',
    signatoryPosition: rep?.title ?? '',
    phone: auth?.phone ?? '',
    email: auth?.email ?? '',
    periodKey: p.periodKey,
  };
}

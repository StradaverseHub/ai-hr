import {WorkforceAccessError} from '../../core/workforce-access';
import {assertWorkforcePersonSharedTx,assertWorkforceEmploymentSharedTx} from '../../core/workforce-access-shared';
import {isPresentationCarrierPrincipalCurrentTx} from '../../core/carrier-principal';
import {TENANT_STATUS_GOOD_STANDING} from '../../core/entitlement-types';
import {withPersonnelRead} from '../../core/personnel-read-bounds';
import {isDeepStrictEqual} from 'node:util';
import { validPassportMY, type PassportFieldsMY } from './passport';
import {captureStatutorySourceContext as captureStatutoryContext,lockStatutorySourceTx as statutoryWriteIntervalMYTx,lockReviewedStatutorySourceTx} from '../../core/statutory-source-lock';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {PERSONNEL_SOCSO_CATEGORIES,PERSONNEL_EIS_CATEGORIES,PERSONNEL_CHILD_RELIEF_MODES,PERSONNEL_TAX_RESIDENCIES} from '../../lib/personnel-choice-vocabulary';
import { writeTaxCircumstance, type TaxCircumstance } from './tax-circumstance';
import {saveTaxSelectionMYTx,selectedSchemeOk,TaxSelectionError,taxSelectionContextMY} from './tax-selection';
import {isCustomPcbScheme} from './tax-selection-codes';
/**
 * Malaysia statutory profile (localization pack, per ADR-0008). Per-Person statutory
 * identity: IC, EPF, SOCSO, tax, EIS eligibility, bank. IC format is validated; tenant-wide duplicate admission is enforced by the database policy.
 */
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../../db/client';
import { actorOf, appendEvent, subjectEmploymentForPerson } from '../../db/events';
import { company,companyStatutoryMy, domainEvent, employeeStatutoryMy, employeeTp3, employment, person } from '../../db/schema';
import { CHILD_RELIEF_CATEGORY_KEYS, DEFAULT_MY_STATUTORY, type HrdfStatus } from './statutory-tables';
import { MY_STATES } from './holidays';
import { customHolderGaps, IncompleteCustomHolderError } from '../../lib/custom-holder';
import { todayInKualaLumpur } from '../../lib/hr-date';
import { isCalendarDate } from '../../lib/calendar-date';
import type { EpfMode } from './payroll';
import { InvalidEpfElectionError, resolveEpfElection } from './epf-election';

/** 1.2.4 Zakat — the per-employee zakat-via-salary election method. */
export type ZakatMethod = 'percent_of_pcb' | 'fixed';

export class InvalidICError extends Error {
  constructor() {
    super('Invalid Malaysian IC number (expected 12 digits)');
    this.name = 'InvalidICError';
  }
}

/** An i-Topup election tried to set a rate below the statutory Third Schedule floor, or out of range.
 *  r393 (685d2380 step 3b) — the class moved with the rule it reports to ./epf-election.ts; re-exported
 *  here so every existing importer keeps working. */
export { InvalidEpfElectionError };

/** Board f9b437f4 — "Date first registered with PERKESO" is not a real calendar day, or is after today (Kuala Lumpur). */
export class InvalidPerkesoRegistrationDateError extends Error {
  constructor() {
    super('Date first registered with PERKESO must be a real date, no later than today');
    this.name = 'InvalidPerkesoRegistrationDateError';
  }
}

/** Board f9b437f4 — the stored form of "Date first registered with PERKESO": undefined = not sent (the full-row
 *  setter keeps the stored value), blank or null = clear it, otherwise a real calendar day no later than today. */
export function readPerkesoRegistrationDateMY(value: string | null | undefined, today: string = todayInKualaLumpur()): string | null | undefined {
  if (value === undefined) return undefined;
  const day = (value ?? '').trim();
  if (!day) return null;
  if (!isCalendarDate(day) || day > today) throw new InvalidPerkesoRegistrationDateError();
  return day;
}

/** 1.2.4 Zakat — an invalid zakat election (bad state, method, or a missing required amount). */
export class InvalidZakatSetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidZakatSetupError';
  }
}

/** Resolve + validate the per-employee zakat election (1.2.4). zakatActive is the opt-in gate; when off,
 *  every other zakat field is nulled (no election regardless of stray values). When on, the method's
 *  required amount must be present and the off-method amount is nulled. State (if given) must be a MY state.
 *  Effective dates are stored verbatim as INERT display-only metadata (no calc-path filtering). */
function resolveZakatElection(p: {
  zakatActive?: boolean;
  zakatState?: string | null;
  zakatMethod?: ZakatMethod | null;
  zakatPercent?: number | null;
  zakatFixed?: number | null;
  zakatEffectiveFrom?: string | null;
  zakatEffectiveTo?: string | null;
}): {
  zakatActive: boolean;
  zakatState: string | null;
  zakatMethod: ZakatMethod | null;
  zakatPercent: string | null;
  zakatFixed: string | null;
  zakatEffectiveFrom: string | null;
  zakatEffectiveTo: string | null;
} {
  const active = p.zakatActive === true;
  if (p.zakatState != null && p.zakatState !== '' && !(MY_STATES as readonly string[]).includes(p.zakatState))
    throw new InvalidZakatSetupError(`Unknown Malaysian state '${p.zakatState}' for zakat.`);
  const state = p.zakatState && p.zakatState !== '' ? p.zakatState : null;
  if (!active) {
    // Opt-out: keep the (validated) state + dates as harmless metadata, drop the method/amounts.
    return {
      zakatActive: false,
      zakatState: state,
      zakatMethod: null,
      zakatPercent: null,
      zakatFixed: null,
      zakatEffectiveFrom: p.zakatEffectiveFrom || null,
      zakatEffectiveTo: p.zakatEffectiveTo || null,
    };
  }
  const method = p.zakatMethod === 'percent_of_pcb' || p.zakatMethod === 'fixed' ? p.zakatMethod : null;
  if (method == null) throw new InvalidZakatSetupError('A zakat method (percent_of_pcb or fixed) is required when zakat is active.');
  const pct = p.zakatPercent == null || Number.isNaN(Number(p.zakatPercent)) ? null : Math.max(0, Number(p.zakatPercent));
  const fixed = p.zakatFixed == null || Number.isNaN(Number(p.zakatFixed)) ? null : Math.max(0, Number(p.zakatFixed));
  if (method === 'percent_of_pcb' && pct == null)
    throw new InvalidZakatSetupError('A zakat percentage is required for the percent_of_pcb method.');
  if (method === 'fixed' && fixed == null)
    throw new InvalidZakatSetupError('A fixed zakat amount is required for the fixed method.');
  return {
    zakatActive: true,
    zakatState: state,
    zakatMethod: method,
    // Persist only the field for the active method; null the other.
    zakatPercent: method === 'percent_of_pcb' ? (pct as number).toFixed(4) : null,
    zakatFixed: method === 'fixed' ? (fixed as number).toFixed(2) : null,
    zakatEffectiveFrom: p.zakatEffectiveFrom || null,
    zakatEffectiveTo: p.zakatEffectiveTo || null,
  };
}

// r393 (685d2380 step 3b) — `resolveEpfElection` (the EPF floors, the bounds, the manual-amount rules and
// their long rationale) MOVED, unchanged, to the db-free leaf ./epf-election.ts, so the Create New Employee
// draft can ask the SAME rule before `hireEmployee` (server pack) and on its Bank & Statutory tab (client
// pack). `setStatutoryProfileMY` below still calls it exactly where it always did.

// Duplicate admission belongs to the database statutory trigger, shared by this owner,
// generic Profile changes, ESS approval, draft activation, imports and direct app-role writes.
// It reserves only a changed normalized key; unchanged duplicates survive an OFF policy.
export const normalizeIC = (ic: string): string => ic.replace(/\D/g, '');
export const isValidIC = (ic: string): boolean => /^\d{12}$/.test(normalizeIC(ic));

// Item 354a500d — Date-of-Birth-from-IC derivation. The impl lives in the leaf module `./ic-dob` (zero server
// deps) so the 'use client' autofill wrapper can import it too; re-exported here so server callers find it
// beside normalizeIC/isValidIC. Returns ISO yyyy-mm-dd or null (bad/short IC or an unreal YYMMDD date).
export { dobFromIC } from './ic-dob';

/**
 * Item 5a461b99 / e3ce0d4d — "is this person Malaysian?" (Malaysian/Malaysia/MY/MYS, case-insensitive). The
 * single source of truth lives in the leaf `./ic-dob` module (zero db deps) so the 'use client' identity
 * wrapper can import it WITHOUT pulling `db` into the client bundle; re-exported here for the server callers
 * (defaultSocsoEisNumber below, the RSC page) that already import from statutory.ts.
 */
import { isMalaysianNationality } from './ic-dob';
export { isMalaysianNationality };

/**
 * The SOCSO & EIS Number to persist. For a Malaysian employee with a blank number, default it to the
 * (normalised) IC number — SOCSO/EIS register locals under their MyKad. Non-Malaysians and any explicitly
 * entered value are returned untouched. Used by setStatutoryAction (server-side normalisation) and mirrored
 * as the form default on the detail page.
 */
// 35b7af0a group 7 — MOVED to ./socso-eis, a db-free leaf, so the shared SOCSO/EIS field group can
// apply the same default on the CLIENT wizard as this screen applies server-side. Re-exported here so
// every existing server caller (setStatutoryAction, the Personnel RSC page) is unchanged.
import {defaultSocsoEisNumber} from './socso-eis';
export { defaultSocsoEisNumber } from './socso-eis';

// SOCSO / EIS contribution-category override (item a7271737). The category is the single per-scheme control on
// the SOCSO & EIS card; the setter derives the legacy subject_to_socso / eis_eligible booleans from it.
export const SOCSO_CATEGORIES = PERSONNEL_SOCSO_CATEGORIES;
export type SocsoCategory = (typeof SOCSO_CATEGORIES)[number];
export const isSocsoCategory = (v: string): v is SocsoCategory => (SOCSO_CATEGORIES as readonly string[]).includes(v);
export const EIS_CATEGORIES = PERSONNEL_EIS_CATEGORIES;
export type EisCategory = (typeof EIS_CATEGORIES)[number];
export const isEisCategory = (v: string): v is EisCategory => (EIS_CATEGORIES as readonly string[]).includes(v);

export type StatutoryInput = {
  personId: string;
  /** Item 35524d1f — the MyKad IC is OPTIONAL (null/blank ⇒ stored null), matching setIcProfileMY: a passport
   *  holder has none, and refusing the whole statutory row over it discarded their bank and EPF details. The
   *  key stays REQUIRED even though the value is nullable, deliberately: this setter is a full-row overwrite,
   *  so a caller that simply forgot the field would silently wipe a stored IC — a compile error is the guard.
   *  Pass the stored value on a read-modify-write; pass null only when you mean "this person has no IC". */
  icNumber: string | null;
  epfNumber?: string;
  socsoNumber?: string;
  taxNumber?: string;
  taxCategory?: number;
  expectedApplicabilityEpoch?: number;
  taxCircumstance?: TaxCircumstance | string | null; // PCB (MTD) category: 1 single, 2 married/spouse not working, 3 married/spouse working
  numChildren?: number;
  eisEligible?: boolean;
  /** SOCSO / EIS contribution-category override (item a7271737). The single per-scheme control on the SOCSO &
   *  EIS card. `socsoCategory`: 'auto' keeps the kernel's age/citizenship derivation; 'first'/'second' force the
   *  band; 'none' zeroes the SOCSO leg. `eisCategory`: 'auto' keeps the derivation; 'none' zeroes the EIS leg.
   *  When set, the setter derives the legacy `subjectToSocso` / `eisEligible` booleans from it (= category
   *  !== 'none') so a caller can send EITHER the category OR the boolean and stay consistent. */
  socsoCategory?: SocsoCategory | string | null;
  eisCategory?: EisCategory | string | null;
  /** Board f9b437f4 — "Date first registered with PERKESO" (yyyy-mm-dd). Read only by Auto for a non-citizen (the age
   *  on this date picks the SOCSO category). UNDEFINED KEEPS THE STORED VALUE (this setter is a full-row overwrite, and
   *  most callers have no such field); null or blank clears it. A date after today is refused. */
  perkesoFirstRegisteredOn?: string | null;
  /** Board f9b437f4 revision 3 — "Malaysian Permanent Resident" on the SOCSO & EIS card: with a Nationality that is filled
   *  in and not Malaysian, SOCSO and EIS on Auto are calculated as for a Malaysian. Never read for EPF. UNDEFINED KEEPS THE
   *  STORED VALUE (a full-row setter, and most callers have no such field); a new row without it is false. */
  socsoEisPermanentResident?: boolean | null;
  /** SOCSO & EIS statutory controls (item 5a461b99). `subjectToSocso`/`subjectToSkbbk` gate whether that
   *  scheme is contributed at all (unchecked ⇒ zero). `employerBears*` keep the scheme computed + reported in
   *  full but fund the employee's share from employer cost instead of deducting it from net (payroll wiring). */
  subjectToSocso?: boolean;
  subjectToSkbbk?: boolean;
  employerBearsSocso?: boolean;
  employerBearsEis?: boolean;
  employerBearsSkbbk?: boolean;
  /** Item 0d9bb2da — employer bears the employee's EPF contribution. The EPF employee + employer legs are
   *  still computed + reported in full; this only funds the employee's EPF share from employer cost instead
   *  of deducting it from net (payroll wiring mirrors employer_bears_socso/eis/tax). Defaults false. */
  employerBearsEpf?: boolean;
  /** Tax residency — non-residents pay flat 30% MTD (LHDN spec §D.a). Defaults to resident. */
  isResident?: boolean;
  /** EPF citizenship status — selects the Third Schedule rule (Part A / Part E / non-citizen 2%/2%).
   *  Defaults to 'citizen'. (Distinct from tax residency: a non-citizen can be tax-resident.) */
  epfCitizenship?: 'citizen' | 'pr' | 'non_citizen';
  /** EPF contribution mode (Wave 2B). 'voluntary_excess' uses the elected per-side rates (decimals,
   *  e.g. 0.15); a null rate keeps that side statutory. 'exempt' zeroes both (exempt employees only). */
  epfMode?: EpfMode;
  epfEmployeeRate?: number | null;
  epfEmployerRate?: number | null;
  /** Item 70b14723 — 'manual_amount' uses these instead of the rates: the exact monthly EPF figure in RM,
   *  per side. A null side keeps that side on the rule ("a blank side stays statutory"), which is what makes
   *  the ticket's three named categories the three combinations of the two. `epfManualReason` is MANDATORY
   *  for the mode and nulled for every other one. Amounts below the Third Schedule are accepted and
   *  recorded — see `resolveEpfElection`. A negative is refused here rather than at file-generation time. */
  epfEmployeeAmount?: number | null;
  epfEmployerAmount?: number | null;
  epfManualReason?: string | null;
  bankName?: string;
  bankAccountNo?: string;
  /** TP3 / opening balances for the PCB accumulators (ADR-0014) — YTD figures from a previous
   *  employer (or pre-migration months), applied only when tp3Year matches the pay year. */
  tp3Year?: number | null;
  tp3NetRemuneration?: number | null;
  tp3EpfClaimed?: number | null;
  tp3PcbPaid?: number | null;
  tp3ZakatPaid?: number | null;
  /** 1.2.4 Zakat election. zakatActive is the opt-in gate (false ⇒ no zakat). zakatState ∈ MY_STATES is
   *  display/metadata only. zakatMethod selects percent-of-MTD vs a fixed RM amount; the off-method amount
   *  is nulled by the setter. zakatEffectiveFrom/To are INERT display-only (no calc-path filtering). */
  zakatActive?: boolean;
  zakatState?: string | null;
  zakatMethod?: ZakatMethod | null;
  zakatPercent?: number | null;
  zakatFixed?: number | null;
  zakatEffectiveFrom?: string | null;
  zakatEffectiveTo?: string | null;
};

/** The full native normalizer shared by ordinary setters and refusal-only reviewed preparation. */
function normalizeStatutoryInputMY(p:StatutoryInput){
  // Item 35524d1f — the same rule setIcProfileMY has carried since 55865c32: a BLANK IC is accepted and
  // stored as null; any NON-blank value stays strict 12-digit MyKad. This opened with a bare
  // `if (!isValidIC(...)) throw`, which rejected '' as well, so the Create Employee wizard failed at its last
  // step for anyone who entered a bank account or an EPF number but no Identity No — a field no step marks
  // required, and one item e3ce0d4d made optional precisely so passport holders could be hired. ic_number has
  // been nullable since 0212; blank identity never participates in duplicate admission.
  const icRaw = (p.icNumber ?? '').trim();
  const icNumber = icRaw ? normalizeIC(icRaw) : null;
  if (icNumber !== null && !isValidIC(icNumber)) throw new InvalidICError();
  const taxCategory = [1, 2, 3].includes(Number(p.taxCategory)) ? Number(p.taxCategory) : 1;
  const numChildren = Math.max(0, Math.floor(Number(p.numChildren) || 0));
  const money = (v: number | null | undefined) =>
    v == null || Number.isNaN(Number(v)) ? null : Number(v).toFixed(2);
  const epf = resolveEpfElection(p); // throws InvalidEpfElectionError on a below-floor election
  const zakat = resolveZakatElection(p); // throws InvalidZakatSetupError on a bad election
  // SOCSO / EIS contribution-category override (item a7271737). The category is the single per-scheme control;
  // when a caller sends it we honour it, otherwise we DERIVE it from the legacy boolean so pre-existing callers
  // that only pass subjectToSocso / eisEligible still map onto a category ('none' <=> scheme off). We then derive
  // the legacy booleans back FROM the resolved category so the persisted row is always internally consistent and
  // every downstream reader (payroll kernel, reports) that still reads subject_to_socso / eis_eligible is unchanged.
  const socsoCatRaw =
    p.socsoCategory != null && isSocsoCategory(String(p.socsoCategory)) ? (String(p.socsoCategory) as SocsoCategory) : null;
  const eisCatRaw =
    p.eisCategory != null && isEisCategory(String(p.eisCategory)) ? (String(p.eisCategory) as EisCategory) : null;
  const socsoCategory: SocsoCategory = socsoCatRaw ?? ((p.subjectToSocso ?? true) ? 'auto' : 'none');
  const eisCategory: EisCategory = eisCatRaw ?? ((p.eisEligible ?? true) ? 'auto' : 'none');
  const subjectToSocso = socsoCategory !== 'none';
  const eisEligible = eisCategory !== 'none';
  // Board f9b437f4 — undefined (not sent) is resolved to the stored value by the preparers below.
  const perkesoFirstRegisteredOn = readPerkesoRegistrationDateMY(p.perkesoFirstRegisteredOn);
  // Board f9b437f4 revision 3 — likewise: undefined (not sent) keeps the stored tick; a new row without it is false.
  const socsoEisPermanentResident = p.socsoEisPermanentResident == null ? undefined : p.socsoEisPermanentResident === true;
  const values = {
    icNumber,
    epfNumber: p.epfNumber ?? null,
    socsoNumber: p.socsoNumber ?? null,
    taxNumber: p.taxNumber ?? null,
    taxCategory,
    numChildren,
    // Item a7271737 — persisted category override + the legacy booleans DERIVED from it (kept in sync so
    // downstream readers are unchanged). eisEligible doubles as the legacy "Subject to EIS".
    eisEligible,
    socsoCategory,
    eisCategory,
    perkesoFirstRegisteredOn: perkesoFirstRegisteredOn ?? null,
    socsoEisPermanentResident: socsoEisPermanentResident ?? false,
    // SOCSO & EIS statutory controls (item 5a461b99). Defaults preserve existing behaviour: subject_to_socso
    // on, employer_bears_* off. subject_to_skbbk defaults to false (reporter-approved for new employees;
    // migration 0198 backfilled pre-existing rows to true) — but on the setter path we default an
    // UNSPECIFIED value to the STORED value so a plain statutory save never silently flips it (the setter
    // is a full-row overwrite). The action always sends the checkbox state, so this only guards partial callers.
    subjectToSocso,
    subjectToSkbbk: p.subjectToSkbbk ?? false,
    employerBearsSocso: p.employerBearsSocso ?? false,
    employerBearsEis: p.employerBearsEis ?? false,
    employerBearsSkbbk: p.employerBearsSkbbk ?? false,
    // Item 0d9bb2da — employer-bears-EPF flag (default off ⇒ byte-identical). The action always sends the
    // checkbox state; this guards partial callers.
    employerBearsEpf: p.employerBearsEpf ?? false,
    isResident: p.isResident ?? true,
    epfCitizenship: p.epfCitizenship ?? 'citizen',
    epfMode: epf.epfMode,
    epfEmployeeRate: epf.epfEmployeeRate,
    epfEmployerRate: epf.epfEmployerRate,
    // Item 70b14723 — the typed amounts + reason. `resolveEpfElection` has already nulled whatever the
    // chosen category does not use, exactly as it already nulls the rates, so this full-row overwrite
    // CLEARS a previous category's figures instead of leaving them for a future reader to apply.
    epfEmployeeAmount: epf.epfEmployeeAmount,
    epfEmployerAmount: epf.epfEmployerAmount,
    epfManualReason: epf.epfManualReason,
    bankName: p.bankName ?? null,
    bankAccountNo: p.bankAccountNo ?? null,
    tp3Year: p.tp3Year ?? null,
    tp3NetRemuneration: money(p.tp3NetRemuneration),
    tp3EpfClaimed: money(p.tp3EpfClaimed),
    tp3PcbPaid: money(p.tp3PcbPaid),
    tp3ZakatPaid: money(p.tp3ZakatPaid),
    // 1.2.4 Zakat election (resolved + validated above).
    zakatActive: zakat.zakatActive,
    zakatState: zakat.zakatState,
    zakatMethod: zakat.zakatMethod,
    zakatPercent: zakat.zakatPercent,
    zakatFixed: zakat.zakatFixed,
    zakatEffectiveFrom: zakat.zakatEffectiveFrom,
    zakatEffectiveTo: zakat.zakatEffectiveTo,
  };
  return {values,epf,zakat,keepPerkesoFirstRegisteredOn:perkesoFirstRegisteredOn===undefined,
    keepSocsoEisPermanentResident:socsoEisPermanentResident===undefined};
}
async function prepareStatutoryProfileMYTx(tx:Tx,p:StatutoryInput,normalized=normalizeStatutoryInputMY(p)){
  const {values,epf,zakat,keepPerkesoFirstRegisteredOn,keepSocsoEisPermanentResident}=normalized;
    const [existing] = await tx
      .select({
        id: employeeStatutoryMy.id,
        taxCategory: employeeStatutoryMy.taxCategory,
        taxCircumstance: employeeStatutoryMy.taxCircumstance,
        taxApplicabilityEpoch: employeeStatutoryMy.taxApplicabilityEpoch,
        // Statutory-control flags read for the event's before/after (item 5a461b99 audit trail; item a7271737
        // adds the socso/eis category before/after so a category change is reconstructable from the log alone).
        subjectToSocso: employeeStatutoryMy.subjectToSocso,
        socsoCategory: employeeStatutoryMy.socsoCategory,
        eisCategory: employeeStatutoryMy.eisCategory,
        eisEligible: employeeStatutoryMy.eisEligible,
        subjectToSkbbk: employeeStatutoryMy.subjectToSkbbk,
        employerBearsSocso: employeeStatutoryMy.employerBearsSocso,
        employerBearsEis: employeeStatutoryMy.employerBearsEis,
        employerBearsSkbbk: employeeStatutoryMy.employerBearsSkbbk,
        employerBearsEpf: employeeStatutoryMy.employerBearsEpf,
        // Board f9b437f4 — both pick the Auto SOCSO category (and citizenship the EPF rule and EIS), so a change to
        // either marks the processed runs it makes stale; the entry date is also kept when a caller does not send it.
        epfCitizenship: employeeStatutoryMy.epfCitizenship,
        perkesoFirstRegisteredOn: employeeStatutoryMy.perkesoFirstRegisteredOn,
        // Board f9b437f4 revision 3 — the Permanent Resident tick decides SOCSO and EIS residency with the Nationality;
        // a change marks processed runs, and a caller that does not send it keeps it.
        socsoEisPermanentResident: employeeStatutoryMy.socsoEisPermanentResident,
        // Item 70b14723 — the EPF election's BEFORE side. Read here (not derived, not guessed) so the event
        // below can carry a before/after for the mode, the rates and the typed amounts together.
        epfMode: employeeStatutoryMy.epfMode,
        epfEmployeeRate: employeeStatutoryMy.epfEmployeeRate,
        epfEmployerRate: employeeStatutoryMy.epfEmployerRate,
        epfEmployeeAmount: employeeStatutoryMy.epfEmployeeAmount,
        epfEmployerAmount: employeeStatutoryMy.epfEmployerAmount,
        epfManualReason: employeeStatutoryMy.epfManualReason,
        // 124a979e — the Zakat election and the tax inputs this full-row save also overwrites, read so a change to
        // them marks the processed runs it makes stale (finishStatutoryProfileWriteMYTx). Not on the event.
        zakatActive: employeeStatutoryMy.zakatActive,
        zakatState: employeeStatutoryMy.zakatState,
        zakatMethod: employeeStatutoryMy.zakatMethod,
        zakatPercent: employeeStatutoryMy.zakatPercent,
        zakatFixed: employeeStatutoryMy.zakatFixed,
        zakatEffectiveFrom: employeeStatutoryMy.zakatEffectiveFrom,
        zakatEffectiveTo: employeeStatutoryMy.zakatEffectiveTo,
        numChildren: employeeStatutoryMy.numChildren,
        isResident: employeeStatutoryMy.isResident,
        tp3Year: employeeStatutoryMy.tp3Year,
        tp3NetRemuneration: employeeStatutoryMy.tp3NetRemuneration,
        tp3EpfClaimed: employeeStatutoryMy.tp3EpfClaimed,
        tp3PcbPaid: employeeStatutoryMy.tp3PcbPaid,
        tp3ZakatPaid: employeeStatutoryMy.tp3ZakatPaid,
      })
      .from(employeeStatutoryMy)
      .where(eq(employeeStatutoryMy.personId, p.personId))
      .limit(1).for('update');
    // Explicit identity changes must acknowledge the locked applicability boundary. Omitted legacy edits preserve it.
    if(p.taxCircumstance!==undefined && existing && (p.expectedApplicabilityEpoch!==undefined ? p.expectedApplicabilityEpoch!==existing.taxApplicabilityEpoch : existing.taxApplicabilityEpoch!==0))throw new TaxSelectionError('stale_context');
    const circumstance = writeTaxCircumstance({key:p.taxCircumstance,category:p.taxCategory,beforeKey:existing?.taxCircumstance,beforeCategory:existing?.taxCategory,epoch:existing?.taxApplicabilityEpoch});
    Object.assign(values,circumstance);
    // Board f9b437f4 — a caller that did not send the PERKESO entry date keeps the stored one.
    if(keepPerkesoFirstRegisteredOn&&existing)values.perkesoFirstRegisteredOn=existing.perkesoFirstRegisteredOn;
    // Board f9b437f4 revision 3 — the same for the Permanent Resident tick.
    if(keepSocsoEisPermanentResident&&existing)values.socsoEisPermanentResident=existing.socsoEisPermanentResident;
    return {values,epf,zakat,existing};
}
/** prepareStatutoryProfileMYTx for a person known to have no statutory row yet (the employee import's set path,
 * core/employee-import-set.ts, reads that none exists under the same row locks): the same values, no `existing`. */
export function prepareNewStatutoryProfileMY(p:StatutoryInput):Awaited<ReturnType<typeof prepareStatutoryProfileMYTx>>{
  const {values,epf,zakat}=normalizeStatutoryInputMY(p);
  Object.assign(values,writeTaxCircumstance({key:p.taxCircumstance,category:p.taxCategory,beforeKey:undefined,beforeCategory:undefined,epoch:undefined}));
  // As prepareStatutoryProfileMYTx returns when its read finds no row (the select's element type omits undefined).
  return {values,epf,zakat,existing:undefined as unknown as Awaited<ReturnType<typeof prepareStatutoryProfileMYTx>>['existing']};
}
async function writeStatutoryProfileMYTx(tx:Tx,ctx:SessionContext,p:StatutoryInput,prepared:Awaited<ReturnType<typeof prepareStatutoryProfileMYTx>>){
    const {values,existing}=prepared;
    let id: string;
    if (existing) {
      await tx
        .update(employeeStatutoryMy)
        .set({ ...values, updatedAt: sql`now()` })
        .where(eq(employeeStatutoryMy.id, existing.id));
      id = existing.id;
    } else {
      const [row] = await tx
        .insert(employeeStatutoryMy)
        .values({ tenantId: ctx.tenantId, personId: p.personId, ...values })
        .returning({ id: employeeStatutoryMy.id });
      id = row.id;
    }
    const eventId=await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'employee-statutory-my',
      aggregateId: id,
      eventType: existing ? 'statutory.my.updated' : 'statutory.my.created',
      actor: actorOf(ctx),
      subjectEmploymentId: await subjectEmploymentForPerson(tx, ctx.tenantId, p.personId),
      payload: statutoryProfileEventPayloadMY(p.personId, prepared),
    },{returnId:true});
    return finishStatutoryProfileWriteMYTx(tx, ctx, p, prepared, id, eventId as string);
}

/** The `statutory.my.created` / `statutory.my.updated` payload. Shared with the employee import's set path
 * (core/employee-import-set.ts). Carry the resolved EPF + zakat election on the event so a mode change is
 * reconstructable from the log alone (CLAUDE.md substrate discipline). Rates are decimals (e.g. '0.1500') or null.
 * The zakat percent/fixed are config rates, not per-payslip cleartext pay (ADR-0030), so they may be recorded. */
export function statutoryProfileEventPayloadMY(personId: string, {values, epf, zakat, existing}: Awaited<ReturnType<typeof prepareStatutoryProfileMYTx>>) {
  return {
        personId,
        // AFTER-ONLY, AND KEPT. These three were the whole EPF record on this event before item 70b14723,
        // and `test/epf-modes.test.ts` pins them as the substrate-discipline claim; a reader of the event
        // stream would break if they moved. The reconstructable before/after lives in `epfElection` below —
        // added beside them rather than replacing them, the same "retire, never delete" rule the message
        // catalogues follow.
        epfMode: epf.epfMode,
        epfEmployeeRate: epf.epfEmployeeRate,
        epfEmployerRate: epf.epfEmployerRate,
        // ── Item 70b14723 — THE EPF ELECTION, BEFORE AND AFTER ─────────────────────────────────────────
        // The three keys above are after-only, so until now "was auto, now voluntary_excess at 15%" could
        // NOT be reconstructed from the log: the event recorded where the employee ended up and nothing
        // about where they started. That was tolerable while the election was a rate; it is not once it can
        // be a ringgit figure that decides a payslip. The typed amounts and the reason therefore land in a
        // proper before/after block — the shape `statutoryControls` beside this has always had — and the
        // mode and rates come WITH them rather than being described twice in two different ways.
        // Rates are decimal strings ('0.1500'); amounts are 2dp strings ('500.00'); both null when unset.
        epfElection: {
          before: existing
            ? {
                epfMode: existing.epfMode,
                epfEmployeeRate: existing.epfEmployeeRate,
                epfEmployerRate: existing.epfEmployerRate,
                epfEmployeeAmount: existing.epfEmployeeAmount,
                epfEmployerAmount: existing.epfEmployerAmount,
                epfManualReason: existing.epfManualReason,
              }
            : null,
          after: {
            epfMode: values.epfMode,
            epfEmployeeRate: values.epfEmployeeRate,
            epfEmployerRate: values.epfEmployerRate,
            epfEmployeeAmount: values.epfEmployeeAmount,
            epfEmployerAmount: values.epfEmployerAmount,
            epfManualReason: values.epfManualReason,
          },
        },
        zakatActive: zakat.zakatActive,
        zakatState: zakat.zakatState,
        zakatMethod: zakat.zakatMethod,
        zakatPercent: zakat.zakatPercent,
        zakatFixed: zakat.zakatFixed,
        zakatEffectiveFrom: zakat.zakatEffectiveFrom,
        zakatEffectiveTo: zakat.zakatEffectiveTo,
        // SOCSO & EIS statutory controls (item 5a461b99) — before/after so a compliance auditor can
        // reconstruct who toggled subject-to / employer-bears and when, from the event log alone.
        statutoryControls: {
          before: existing
            ? {
                subjectToSocso: existing.subjectToSocso,
                subjectToEis: existing.eisEligible,
                subjectToSkbbk: existing.subjectToSkbbk,
                socsoCategory: existing.socsoCategory,
                eisCategory: existing.eisCategory,
                employerBearsSocso: existing.employerBearsSocso,
                employerBearsEis: existing.employerBearsEis,
                employerBearsSkbbk: existing.employerBearsSkbbk,
                // Item 0d9bb2da — EPF employer-bears before/after so a compliance auditor can reconstruct
                // who toggled it and when, from the event log alone.
                employerBearsEpf: existing.employerBearsEpf,
                // Board f9b437f4 — the PERKESO entry date that picks a non-citizen's Auto category.
                perkesoFirstRegisteredOn: existing.perkesoFirstRegisteredOn,
                // Board f9b437f4 revision 3 — "Malaysian Permanent Resident" (SOCSO and EIS residency).
                socsoEisPermanentResident: existing.socsoEisPermanentResident,
              }
            : null,
          after: {
            subjectToSocso: values.subjectToSocso,
            subjectToEis: values.eisEligible,
            subjectToSkbbk: values.subjectToSkbbk,
            socsoCategory: values.socsoCategory,
            eisCategory: values.eisCategory,
            employerBearsSocso: values.employerBearsSocso,
            employerBearsEis: values.employerBearsEis,
            employerBearsSkbbk: values.employerBearsSkbbk,
            employerBearsEpf: values.employerBearsEpf,
            perkesoFirstRegisteredOn: values.perkesoFirstRegisteredOn,
            socsoEisPermanentResident: values.socsoEisPermanentResident,
          },
        },
  };
}
async function finishStatutoryProfileWriteMYTx(tx:Tx,ctx:SessionContext,p:StatutoryInput,{values,existing}:Awaited<ReturnType<typeof prepareStatutoryProfileMYTx>>,id:string,eventId:string){
    // 3244584c — a changed EPF election or SOCSO/EIS control changes what a processed run computed. These
    // settings carry no effective date, so every processed run that paid the person is marked. A save that
    // leaves them as they were (an IC or address edit on the same form) marks nothing.
    //
    // 124a979e — the same for the Zakat election (Zakat) and for the tax inputs this full-row save carries (category,
    // circumstance, children, residency and the TP3 opening balances: Tax settings). None of them has an effective
    // date the payroll engine reads (the Zakat effective dates are display-only, see StatutoryInput), so every
    // processed run of the person that is not closed is marked. One read and one lock set for all categories.
    if (existing) {
      // `values` also carries the circumstance writeTaxCircumstance assigned onto it (prepareStatutoryProfileMYTx).
      const before = existing as Record<string, unknown>, after = values as Record<string, unknown>;
      const moved = (fields: readonly string[]) => fields.some((k) => String(before[k] ?? '') !== String(after[k] ?? ''));
      const categories: ('statutory' | 'zakat' | 'tax_profile')[] = [];
      if (moved(STATUTORY_RECALC_FIELDS_MY)) categories.push('statutory');
      if (moved(ZAKAT_RECALC_FIELDS_MY)) categories.push('zakat');
      if (moved(TAX_RECALC_FIELDS_MY)) categories.push('tax_profile');
      if (categories.length) {
        const { markRunsAffectedByEmploymentChangeTx } = await import('../../packs/payroll/service');
        await markRunsAffectedByEmploymentChangeTx(tx, ctx, { personId: p.personId, category: categories, from: null });
      }
    }
    return { id,eventId };
}

/** 3244584c — the statutory-profile columns the payroll engine reads (read on the `existing` projection). Board f9b437f4
 *  adds the EPF citizenship status (the EPF rule) and the PERKESO entry date; revision 3 the Permanent Resident tick
 *  (SOCSO and EIS residency, with the Nationality, whose own change is marked by the profile writer, core/org.ts). */
export const STATUTORY_RECALC_FIELDS_MY = ['subjectToSocso','socsoCategory','eisCategory','eisEligible','subjectToSkbbk',
  'employerBearsSocso','employerBearsEis','employerBearsSkbbk','employerBearsEpf','epfMode','epfEmployeeRate',
  'epfEmployerRate','epfEmployeeAmount','epfEmployerAmount','epfCitizenship','perkesoFirstRegisteredOn',
  'socsoEisPermanentResident'] as const;
/** 124a979e — every Zakat election column (the approved plan: any Zakat column change flags the employee). */
const ZAKAT_RECALC_FIELDS_MY = ['zakatActive','zakatState','zakatMethod','zakatPercent','zakatFixed',
  'zakatEffectiveFrom','zakatEffectiveTo'] as const;
/** 124a979e — the tax inputs of the full-row statutory save that move PCB (the TP3 opening balances included). */
const TAX_RECALC_FIELDS_MY = ['taxCategory','taxCircumstance','numChildren','isResident','tp3Year','tp3NetRemuneration',
  'tp3EpfClaimed','tp3PcbPaid','tp3ZakatPaid'] as const;

export async function setStatutoryProfileMY(ctx:SessionContext,p:StatutoryInput,outerTx?:Tx){
  ctx=captureStatutoryContext(ctx);p=structuredClone(p);
  // Preserve the ordinary API and native defaults, event fields, SYSTEM/bootstrap admission and math.
  const input=structuredClone(p);
  const normalized=normalizeStatutoryInputMY(input);
  const run=async(tx:Tx)=>{await statutoryWriteIntervalMYTx(tx,ctx,{personId:p.personId});const prepared=await prepareStatutoryProfileMYTx(tx,input,normalized),result=await writeStatutoryProfileMYTx(tx,ctx,input,prepared);return{id:result.id};};
  return outerTx?run(outerTx):withTenant(ctx,run);
}

/** New hire initializer: preserve an existing person's election; only a genuinely new profile defaults on. */
export async function initializeHiredStatutoryMY(ctx:SessionContext,p:StatutoryInput,outerTx?:Tx){
 ctx=captureStatutoryContext(ctx);p=structuredClone(p);
 const run=async(tx:Tx)=>{await statutoryWriteIntervalMYTx(tx,ctx,{personId:p.personId});const current=await getStatutoryProfileMYTx(tx,ctx,p.personId,{forUpdate:true});return setStatutoryProfileMY(ctx,{...p,subjectToSkbbk:p.subjectToSkbbk??current?.subjectToSkbbk??true},tx);};
 return outerTx?run(outerTx):withTenant(ctx,run);
}

/** A TP3 partial-save was attempted for a person with no Malaysian statutory row yet. */
export class NoStatutoryProfileError extends Error {
  constructor() {
    super('No Malaysian statutory profile yet — save the IC number on Bank & Statutory first.');
    this.name = 'NoStatutoryProfileError';
  }
}

/** A native statutory writer was asked about a person the caller cannot see. Same answer as an unknown person, so the
 * refusal says nothing about whether the person exists or has a profile (board 0bf0b3f9 D3, migration 10360). */
export class StatutorySubjectNotFoundError extends Error {
  constructor() {
    super('Employee not found.');
    this.name = 'StatutorySubjectNotFoundError';
  }
}

/** The native writers' authority is the caller's row security on the statutory row (core/statutory-source-lock.ts);
 * since 10360 a company-scoped HR administrator sees only their companies' people. When that load finds nothing, say
 * "no profile yet" only to a caller who can see the person; anyone else gets the same refusal as an unknown person.
 * Read only on the refusal path, so every successful write keeps its existing reads. */
/** withWrite hands a missing profile to its caller (which explains "save the IC first"); refuse first when the caller
 * cannot see the person at all. */
async function refuseUnseenStatutoryPersonMYTx(tx:Tx,personId:string){const e=await missingStatutoryProfileMYTx(tx,personId);if(e instanceof StatutorySubjectNotFoundError)throw e;}
async function missingStatutoryProfileMYTx(tx:Tx,personId:string):Promise<Error>{
  const id=String(personId).toLowerCase();
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id))return new StatutorySubjectNotFoundError();
  const [seen]=await tx.select({id:person.id}).from(person).where(eq(person.id,id)).limit(1);
  return seen?new NoStatutoryProfileError():new StatutorySubjectNotFoundError();
}

/** Just the four TP3 opening-balance columns (ADR-0014). Used by the dedicated Payroll-tab TP3 card. */
export type Tp3Input = {
  personId: string;
  tp3Year?: number | null;
  tp3NetRemuneration?: number | null;
  tp3EpfClaimed?: number | null;
  tp3PcbPaid?: number | null;
};

/** One normalization owner: retain the native Number/toFixed/null behavior for ordinary callers. */
function normalizedTp3OpeningValuesMY(p:Tp3Input){
  const money = (v: number | null | undefined) =>
    v == null || Number.isNaN(Number(v)) ? null : Number(v).toFixed(2);
  return {
    tp3Year: p.tp3Year ?? null,
    tp3NetRemuneration: money(p.tp3NetRemuneration),
    tp3EpfClaimed: money(p.tp3EpfClaimed),
    tp3PcbPaid: money(p.tp3PcbPaid),
  };
}
/** Closed private ancillary proof; never expose the underlying Zakat/LP/exemption values. */
const tp3AncillaryHashMY=sql<string>`encode(sha256(convert_to(jsonb_build_object('tp3ZakatPaid',${employeeStatutoryMy.tp3ZakatPaid},'tp3Lp',${employeeStatutoryMy.tp3Lp},'tp3ExemptionUsed',${employeeStatutoryMy.tp3ExemptionUsed})::text,'UTF8')),'hex')`;

/**
 * Partial update of ONLY the four TP3 opening-balance columns on employee_statutory_my, leaving the
 * rest of the statutory row (IC, EPF, SOCSO/EIS, bank, zakat election, tp3ZakatPaid) untouched. This is
 * the counterpart to setStatutoryProfileMY's full-row overwrite: item a6a47698 relocated the TP3 fields
 * onto the Payroll tab with their own save, so they can no longer ride the statutory form. Requires an
 * existing statutory row (TP3 has no meaning without an IC on file) — throws NoStatutoryProfileError
 * otherwise. Appends an `employee.tp3.updated` DomainEvent (before/after) per substrate discipline.
 */
export async function setTp3ProfileMY(ctx: SessionContext, p: Tp3Input,outerTx?:Tx) {
  ctx=captureStatutoryContext(ctx);p=structuredClone(p);
  const values=normalizedTp3OpeningValuesMY(p);
  const run=async (tx:Tx) => {
    await statutoryWriteIntervalMYTx(tx,ctx,{personId:p.personId});
    const [existing] = await tx
      .select({
        id: employeeStatutoryMy.id,ancillaryHash:tp3AncillaryHashMY,
        tp3Year: employeeStatutoryMy.tp3Year,
        tp3NetRemuneration: employeeStatutoryMy.tp3NetRemuneration,
        tp3EpfClaimed: employeeStatutoryMy.tp3EpfClaimed,
        tp3PcbPaid: employeeStatutoryMy.tp3PcbPaid,
      })
      .from(employeeStatutoryMy)
      .where(eq(employeeStatutoryMy.personId, p.personId))
      .limit(1).for('update');
    if (!existing) throw await missingStatutoryProfileMYTx(tx,p.personId);
    const [written]=await tx
      .update(employeeStatutoryMy)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(employeeStatutoryMy.id, existing.id)).returning({ancillaryHash:tp3AncillaryHashMY});
    if(!written||written.ancillaryHash!==existing.ancillaryHash)throw new Error('TP3 ancillary source changed');
    // 124a979e — the TP3 opening balances seed PCB for their assessment year: when they moved, mark the person's
    // processed runs (not closed) from January of the earlier of the old and new tp3 year to the end of the later.
    const moved = (['tp3Year','tp3NetRemuneration','tp3EpfClaimed','tp3PcbPaid'] as const)
      .some((k) => String(existing[k] ?? '') !== String(values[k] ?? ''));
    const years = [existing.tp3Year, values.tp3Year].filter((y): y is number => Number.isInteger(y));
    if (moved) {
      const { markRunsAffectedByEmploymentChangeTx } = await import('../../packs/payroll/service');
      await markRunsAffectedByEmploymentChangeTx(tx, ctx, years.length
        ? { personId: p.personId, category: 'tax_profile', from: `${Math.min(...years)}-01-01`, until: `${Math.max(...years) + 1}-01-01` }
        : { personId: p.personId, category: 'tax_profile', from: null });
    }
    const eventId=await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'employee-statutory',
      aggregateId: existing.id,
      eventType: 'employee.tp3.updated',
      actor: actorOf(ctx),
      subjectEmploymentId: await subjectEmploymentForPerson(tx, ctx.tenantId, p.personId),
      // before/after of only the four TP3 columns so a compliance auditor can reconstruct the opening
      // balances that seeded the PCB accumulators, from the event log alone. tp3* are YTD figures, not
      // per-payslip cleartext pay — recording them on the event is fine under ADR-0030.
      payload: {
        personId: p.personId,
        before: {
          tp3Year: existing.tp3Year,
          tp3NetRemuneration: existing.tp3NetRemuneration,
          tp3EpfClaimed: existing.tp3EpfClaimed,
          tp3PcbPaid: existing.tp3PcbPaid,
        },
        after: values,ancillaryAfterHash:written.ancillaryHash,
      },
    },{returnId:true});
    return { id: existing.id,eventId };
  };return outerTx?run(outerTx):withTenant(ctx,run);
}

/** A custom-holder switch was turned on without its required value (item ef720d3a). `field` names which.
 *  r393 (685d2380 step 3a) — the class and the rule it enforces moved to lib/custom-holder.ts, so the
 *  draft screen and `completeEmployeeDraft` judge a holder with the SAME predicate this setter refuses
 *  with. Re-exported here so every existing importer keeps working. */
export { IncompleteCustomHolderError };

/** Just the salary-payment bank columns + the custom-payment-holder controls (item ef720d3a). Used by the
 *  dedicated Bank Information card, which saves independently of the full statutory row. */
export type BankInput = {
  bankPayeeResidency?:'resident'|'non_resident'|null;
  personId: string;
  /** Optional Personnel nomination; its current employment/person ownership is resolved in the owner Tx. */
  employmentId?: string;
  bankName?: string | null;
  bankAccountNo?: string | null;
  enableCustomHolderName?: boolean;
  customHolderName?: string | null;
  enableCustomHolderId?: boolean;
  customHolderId?: string | null;
};

/**
 * Partial update of ONLY the bank + custom-payment-holder columns on employee_statutory_my, leaving the rest
 * of the statutory row (IC, EPF, SOCSO/EIS, PCB, zakat, TP3) untouched — the Bank Information card was split
 * out of the single full-row statutory form (item ef720d3a), so it needs its own partial setter, exactly like
 * setTp3ProfileMY. Requires an existing statutory row (bank details have no meaning without an IC on file) —
 * throws NoStatutoryProfileError otherwise. Validates require-when-enabled for both custom-holder fields.
 * Appends an `employee.bank.updated` DomainEvent (before/after) per substrate discipline.
 */
function normalizedBankValuesMY(p:BankInput){
  if(p.bankPayeeResidency!==undefined&&p.bankPayeeResidency!==null&&!['resident','non_resident'].includes(p.bankPayeeResidency))throw new Error('Choose a valid bank payee residency.');
  const enableName = p.enableCustomHolderName ?? false;
  const enableId = p.enableCustomHolderId ?? false;
  const holderName = (p.customHolderName ?? '').trim() || null;
  const holderId = (p.customHolderId ?? '').trim() || null;
  // Require-when-enabled (server-side; the client mirrors this). A flag on with a blank value is rejected so
  // an incomplete payee can never reach the disbursement path.
  const [gap] = customHolderGaps({
    enableCustomHolderName: enableName,
    customHolderName: holderName,
    enableCustomHolderId: enableId,
    customHolderId: holderId,
  });
  if (gap) throw new IncompleteCustomHolderError(gap);
  return {
    ...(p.bankPayeeResidency!==undefined?{bankPayeeResidency:p.bankPayeeResidency}:{}),
    bankName: (p.bankName ?? '').trim() || null,
    bankAccountNo: (p.bankAccountNo ?? '').trim() || null,
    // When a switch is off we null its stored value so a disabled holder can't linger and be resolved later.
    enableCustomHolderName: enableName,
    customHolderName: enableName ? holderName : null,
    enableCustomHolderId: enableId,
    customHolderId: enableId ? holderId : null,
  };
}
/** Interactive partial bank/passport writes retain the native HR floor and join the shared-person Workforce owner.
 * No-user provisioning retains its existing RLS/service behavior. A genuine unlinked USER still
 * takes every interactive check: absence of PERSON is never treated as a system principal. */
async function statutoryMaintenanceSubjectMYTx(tx:Tx,ctx:SessionContext,p:{personId:string;employmentId?:string},mode:'write'|'presentation'='write'){
 const presentation=mode==='presentation';
 if(presentation){
  if(ctx.userId&&!await isPresentationCarrierPrincipalCurrentTx(tx,ctx))throw new WorkforceAccessError();
 }else await statutoryWriteIntervalMYTx(tx,ctx,{personId:p.personId});
 if(ctx.userId){
  const [floor]=await tx.execute<{allowed:boolean}>(sql`select app.is_admin() and app.can_see_person(${p.personId}::uuid) as allowed`);
  if(floor?.allowed!==true)throw new WorkforceAccessError();
  if(presentation){
   const [scope]=await tx.execute<{allowed:boolean}>(sql`select app.access_workforce_person(${p.personId}::uuid,'workforce.maintain')
    ${p.employmentId===undefined?sql``:sql`and app.access_workforce_employment(${p.employmentId}::uuid,'workforce.view')
     and app.access_workforce_employment(${p.employmentId}::uuid,'workforce.maintain')`} as allowed`);
   if(scope?.allowed!==true)throw new WorkforceAccessError();
  }else await assertWorkforcePersonSharedTx(tx,ctx,p.personId,'maintain');
 }
 if(p.employmentId!==undefined){
  if(ctx.userId&&!presentation){await assertWorkforceEmploymentSharedTx(tx,ctx,p.employmentId,'view');await assertWorkforceEmploymentSharedTx(tx,ctx,p.employmentId,'maintain');}
  const selectedQuery=tx.select({personId:employment.personId}).from(employment).where(and(eq(employment.id,p.employmentId),eq(employment.tenantId,ctx.tenantId)));
  const [selected]=await (presentation?selectedQuery:selectedQuery.for('share'));
  if(!selected||selected.personId!==p.personId.toLowerCase())throw new WorkforceAccessError();
 }
}
/** Authority/identity metadata only: no bank or sibling statutory value is read for editor admission. */
async function canMaintainStatutoryProfileMY(supplied:SessionContext,p:{personId:string;employmentId:string}):Promise<boolean>{
 const ctx=captureStatutoryContext(supplied);p=structuredClone(p);
 const status=ctx.entitlements?.tenantStatus;
 // A suspended tenant's writer is read-only. Keep its editor unavailable without taking a row lock.
 if(status!=null&&!TENANT_STATUS_GOOD_STANDING.has(status)&&!ctx.statutoryOverride)return false;
 try{return await withPersonnelRead(ctx,async tx=>{await statutoryMaintenanceSubjectMYTx(tx,ctx,p,'presentation');return true;});}catch{return false;}
}
export function canMaintainBankProfileMY(ctx:SessionContext,p:{personId:string;employmentId:string}):Promise<boolean>{
 return canMaintainStatutoryProfileMY(ctx,p);
}
export async function setBankProfileMY(ctx: SessionContext, p: BankInput,
  /** Explicit enclosing transaction; ordinary callers retain their owned transaction. */
  outerTx?: Tx) {
  ctx=captureStatutoryContext(ctx);p=structuredClone(p);
  const values = normalizedBankValuesMY(p);
  const run = async (tx:Tx) => {
    // Only the native ESS caller's enclosing transaction may use its protected bank purpose.
    // Entry precedes the private bank read; the existing deferred delta/audit guards own completion.
    let directBank = false;
    if (outerTx) {
      await statutoryWriteIntervalMYTx(tx,ctx,{personId:p.personId});
      const [purpose] = await tx.execute<{allowed:boolean}>(sql`select app.profile_direct_bank_person(${p.personId}::uuid)
        and (${p.employmentId??null}::uuid is null or app.profile_direct_subject(${p.employmentId??null}::uuid)) as allowed`);
      directBank = purpose?.allowed === true;
    }
    if (!directBank) await statutoryMaintenanceSubjectMYTx(tx,ctx,p);
    const [existing] = await tx
      .select({
        id: employeeStatutoryMy.id,
        bankPayeeResidency: employeeStatutoryMy.bankPayeeResidency,
        bankName: employeeStatutoryMy.bankName,
        bankAccountNo: employeeStatutoryMy.bankAccountNo,
        enableCustomHolderName: employeeStatutoryMy.enableCustomHolderName,
        customHolderName: employeeStatutoryMy.customHolderName,
        enableCustomHolderId: employeeStatutoryMy.enableCustomHolderId,
        customHolderId: employeeStatutoryMy.customHolderId,
      })
      .from(employeeStatutoryMy)
      .where(eq(employeeStatutoryMy.personId, p.personId))
      .limit(1);
    if (!existing) throw await missingStatutoryProfileMYTx(tx,p.personId);
    await tx
      .update(employeeStatutoryMy)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(employeeStatutoryMy.id, existing.id));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'employee-statutory',
      aggregateId: existing.id,
      eventType: 'employee.bank.updated',
      actor: actorOf(ctx),
      subjectEmploymentId: await subjectEmploymentForPerson(tx, ctx.tenantId, p.personId),
      // before/after of only the bank + custom-holder columns so a compliance auditor can reconstruct who
      // changed the salary-payment destination (incl. a custom-holder activation) and when, from the log
      // alone. Bank account number + custom-holder ID are payee routing identifiers, not per-payslip
      // cleartext pay figures, so recording them on the event is consistent with the other statutory setters.
      payload: {
        personId: p.personId,
        before: {
          ...(p.bankPayeeResidency!==undefined?{bankPayeeResidency:existing.bankPayeeResidency}:{}),
          bankName: existing.bankName,
          bankAccountNo: existing.bankAccountNo,
          enableCustomHolderName: existing.enableCustomHolderName,
          customHolderName: existing.customHolderName,
          enableCustomHolderId: existing.enableCustomHolderId,
          customHolderId: existing.customHolderId,
        },
        after: values,
      },
    });
    return { id: existing.id };
  };
  return outerTx ? run(outerTx) : withTenant(ctx,run);
}

// ── Feedback 0df0c635 — Others Statutory card ──────────────────────────────────────────────────────────
/** Just the Others Statutory controls (feedback 0df0c635) — today only the per-employee "Subject to HRDF"
 *  checkbox. Used by the dedicated Others Statutory card on the Bank & Statutory tab, which saves
 *  independently of the full statutory row (like setTp3/setBank/setTax). */
export type OthersStatutoryInput = {
  personId: string;
  /** Tri-state stored value: explicit true/false = HR override; null clears back to "follow the company's
   *  HRDF registration default". The card's checkbox always submits an explicit true/false. */
  subjectToHrdf?: boolean | null;
};

/**
 * Feedback 0df0c635 — save ONLY the subject_to_hrdf column on employee_statutory_my, leaving the rest of
 * the statutory row (IC, EPF, SOCSO/EIS, tax, bank, TP3, zakat) untouched — the Others Statutory card is
 * its own partial-save card on the Bank & Statutory tab, exactly like setTp3ProfileMY/setBankProfileMY.
 * Requires an existing statutory row (the flag has no meaning before the identity row exists) — throws
 * NoStatutoryProfileError otherwise, so existing employee records remain unchanged until HR configures the
 * checkbox. Appends an `employee.others-statutory.updated` DomainEvent (before/after) per substrate
 * discipline, so an auditor can reconstruct who toggled HRDF subjectivity and when, from the log alone.
 */
export async function setOthersStatutoryMY(ctx: SessionContext, p: OthersStatutoryInput,outerTx?:Tx) {
  ctx=captureStatutoryContext(ctx);p=structuredClone(p);
  const subjectToHrdf = typeof p.subjectToHrdf === 'boolean' ? p.subjectToHrdf : null;
  const run=async(tx:Tx)=>{
    await statutoryWriteIntervalMYTx(tx,ctx,{personId:p.personId});
    const [existing] = await tx
      .select({ id: employeeStatutoryMy.id, subjectToHrdf: employeeStatutoryMy.subjectToHrdf })
      .from(employeeStatutoryMy)
      .where(eq(employeeStatutoryMy.personId, p.personId))
      .limit(1);
    if (!existing) throw await missingStatutoryProfileMYTx(tx,p.personId);
    await tx
      .update(employeeStatutoryMy)
      .set({ subjectToHrdf, updatedAt: sql`now()` })
      .where(eq(employeeStatutoryMy.id, existing.id));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'employee-statutory',
      aggregateId: existing.id,
      eventType: 'employee.others-statutory.updated',
      actor: actorOf(ctx),
      subjectEmploymentId: await subjectEmploymentForPerson(tx, ctx.tenantId, p.personId),
      // before/after of only the HRDF subjectivity flag — a config setting, not per-payslip cleartext pay,
      // so recording it is consistent with the sibling statutory setters (ADR-0030).
      payload: {
        personId: p.personId,
        before: { subjectToHrdf: existing.subjectToHrdf },
        after: { subjectToHrdf },
      },
    });
    return { id: existing.id };
  };
  return outerTx?run(outerTx):withTenant(ctx,run);
}

// ── Feedback 57840a6e — corrective step for accidental HRDF opt-outs ───────────────────────────────────
/** One row's verdict from correctAccidentalHrdfOptOutsMY. */
export type HrdfOptOutVerdict = {
  statutoryId: string;
  personId: string;
  /** reset_to_default = the No was written while the company was not_registered (the old checkbox's
   *  default capture) ⇒ provably accidental, cleared back to null. kept_explicit_no = written while the
   *  company WAS registered ⇒ HR actively unchecked a defaulted-ticked box, left alone. unclassified =
   *  no `employee.others-statutory.updated` write set it to false in the log, so nothing can be proven;
   *  reported for HR to confirm, never auto-changed. */
  verdict: 'reset_to_default' | 'kept_explicit_no' | 'unclassified';
  /** When the No was written (null when unclassified). */
  writtenAt: string | null;
  /** The company's HRDF band at that moment (null when unclassified). */
  companyHrdfStatusAtWrite: HrdfStatus | null;
};

/**
 * Feedback 57840a6e — repair the employees the OLD Others Statutory checkbox pinned to an explicit
 * "No" by accident. The checkbox rendered from the company's HRDF band, so while the company was
 * not_registered it showed UNCHECKED, and any save of that card (for any reason) wrote an explicit
 * false. Those rows then stay excluded from the HRD Corp levy for ever — hrdfSubject() honours an
 * explicit value over the company default — which is exactly the "HRDF not generated after payroll"
 * report. The forward fix (the tri-state select) only changes FUTURE saves; the already-poisoned rows
 * need this step.
 *
 * Deliberately NOT a blanket false → null flip: once stored, `false` alone cannot distinguish a
 * deliberate HR opt-out from the accidental default capture, and a blanket flip would silently
 * re-enrol staff HR genuinely meant to exclude. The DomainEvent log is the discriminator — for each
 * false row we find the write that set it (`employee.others-statutory.updated` with after = false) and
 * reconstruct the company's HRDF band at that instant from the `company.statutory.my.*` before/after
 * trail:
 *   • written while not_registered ⇒ the accidental default capture ⇒ reset to null (follow default);
 *   • written while mandatory/optional ⇒ HR actively said No ⇒ left untouched;
 *   • no such write in the log ⇒ unclassified, reported only.
 * Read-only by default (`apply` defaults to false) so an operator reviews the verdicts first, and safe
 * to run more than once — a corrected row is null, so it is no longer a candidate.
 *
 * Audit: every reset appends `employee.others-statutory.corrected` (before/after + why), so the
 * recalculated levy on the next payroll run is traceable to this step. Note the payslip snapshot only
 * stamps hrdfSubject when the stored value is non-null (core/payroll.ts), so a corrected employee's
 * NEXT slip legitimately drops that key — expected, not a snapshot violation.
 */
export async function correctAccidentalHrdfOptOutsMY(
  ctx: SessionContext,
  p: { companyId: string; apply?: boolean },
) {
  ctx=captureStatutoryContext(ctx);p=structuredClone(p);
  const apply = p.apply === true;
  return withTenant(ctx, async (tx) => {
    if(apply)await statutoryWriteIntervalMYTx(tx,ctx);
    // 1. The company's HRDF band today + every audited change to it, oldest first.
    const [coStat] = await tx
      .select({ hrdfStatus: companyStatutoryMy.hrdfStatus })
      .from(companyStatutoryMy)
      .where(eq(companyStatutoryMy.companyId, p.companyId))
      .limit(1);
    const currentStatus: HrdfStatus = coStat?.hrdfStatus ?? 'not_registered';
    const coEvents = await tx
      .select({ payload: domainEvent.payload, sequence: domainEvent.sequence })
      .from(domainEvent)
      .where(and(eq(domainEvent.tenantId, ctx.tenantId), eq(domainEvent.aggregateType, 'company-statutory-my')))
      .orderBy(asc(domainEvent.sequence));
    const timeline = coEvents
      .map((e) => ({
        seq: e.sequence,
        pl: e.payload as { companyId?: string; before?: { hrdfStatus?: HrdfStatus }; after?: { hrdfStatus?: HrdfStatus } } | null,
      }))
      .filter((x) => x.pl?.companyId === p.companyId && x.pl?.after?.hrdfStatus !== undefined)
      .map((x) => ({ seq: x.seq, before: x.pl!.before?.hrdfStatus ?? 'not_registered', after: x.pl!.after!.hrdfStatus! }));
    /** The company's band as of event `seq`. Ordering is by the log's own monotonic sequence, not by wall
     *  clock, so two writes in the same instant can never be judged out of order: the last change at-or-
     *  before seq wins; before the first recorded change the band was that change's `before`; with no
     *  recorded change it never moved off today's. */
    const statusAt = (seq: number): HrdfStatus => {
      if (timeline.length === 0) return currentStatus;
      let seen: HrdfStatus | null = null;
      for (const c of timeline) {
        if (c.seq <= seq) seen = c.after;
        else break;
      }
      return seen ?? timeline[0].before;
    };

    // 2. Candidates: explicit-false rows belonging to someone employed by this company.
    const candidates = await tx
      .selectDistinct({ id: employeeStatutoryMy.id, personId: employeeStatutoryMy.personId })
      .from(employeeStatutoryMy)
      .innerJoin(employment, eq(employment.personId, employeeStatutoryMy.personId))
      .where(and(eq(employment.companyId, p.companyId), eq(employeeStatutoryMy.subjectToHrdf, false)));

    const verdicts: HrdfOptOutVerdict[] = [];
    for (const row of candidates) {
      // The write that set this row to false — latest first, so a No re-affirmed later is judged by the
      // most recent decision (a Yes in between would have cleared the row from the candidate list anyway).
      const writes = await tx
        .select({ payload: domainEvent.payload, occurredAt: domainEvent.occurredAt, sequence: domainEvent.sequence })
        .from(domainEvent)
        .where(
          and(
            eq(domainEvent.tenantId, ctx.tenantId),
            eq(domainEvent.aggregateType, 'employee-statutory'),
            eq(domainEvent.aggregateId, row.id),
            eq(domainEvent.eventType, 'employee.others-statutory.updated'),
          ),
        )
        .orderBy(desc(domainEvent.sequence));
      const setter = writes.find((w) => (w.payload as { after?: { subjectToHrdf?: boolean | null } } | null)?.after?.subjectToHrdf === false);
      if (!setter) {
        verdicts.push({ statutoryId: row.id, personId: row.personId, verdict: 'unclassified', writtenAt: null, companyHrdfStatusAtWrite: null });
        continue;
      }
      const bandAtWrite = statusAt(setter.sequence);
      if (bandAtWrite !== 'not_registered') {
        verdicts.push({
          statutoryId: row.id,
          personId: row.personId,
          verdict: 'kept_explicit_no',
          writtenAt: setter.occurredAt.toISOString(),
          companyHrdfStatusAtWrite: bandAtWrite,
        });
        continue;
      }
      verdicts.push({
        statutoryId: row.id,
        personId: row.personId,
        verdict: 'reset_to_default',
        writtenAt: setter.occurredAt.toISOString(),
        companyHrdfStatusAtWrite: bandAtWrite,
      });
      if (!apply) continue;
      await tx
        .update(employeeStatutoryMy)
        .set({ subjectToHrdf: null, updatedAt: sql`now()` })
        .where(eq(employeeStatutoryMy.id, row.id));
      await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'employee-statutory',
        aggregateId: row.id,
        eventType: 'employee.others-statutory.corrected',
        actor: actorOf(ctx),
        subjectEmploymentId: await subjectEmploymentForPerson(tx, ctx.tenantId, row.personId),
        payload: {
          personId: row.personId,
          companyId: p.companyId,
          before: { subjectToHrdf: false },
          after: { subjectToHrdf: null },
          reason: 'accidental-hrdf-opt-out',
          writtenAt: setter.occurredAt.toISOString(),
          companyHrdfStatusAtWrite: bandAtWrite,
        },
      });
    }
    return {
      apply,
      scanned: candidates.length,
      corrected: verdicts.filter((v) => v.verdict === 'reset_to_default'),
      kept: verdicts.filter((v) => v.verdict === 'kept_explicit_no'),
      unclassified: verdicts.filter((v) => v.verdict === 'unclassified'),
    };
  });
}

// ── Item 8b5334db — Identification & Tax card ──────────────────────────────────────────────────────────
/** Legacy person tax classification. Approved incentives require a scoped employer-period declaration.
 * C-Suite is declared only on that employment-scoped surface, never as a global person privilege. */
export const TAX_RESIDENCIES = PERSONNEL_TAX_RESIDENCIES;
export type TaxResidency = (typeof TAX_RESIDENCIES)[number];
export const isTaxResidency = (v: string): v is TaxResidency => (TAX_RESIDENCIES as readonly string[]).includes(v);

/** How the child relief is maintained.
 *  - 'manual'     — HR keys num_children; payroll applies children × perChild.
 *  - 'auto'       — num_children AND child_relief_table are both derived from the Family register on every
 *                   dependent write (syncChildReliefFromFamily). Payroll prices the DERIVED GRID when the
 *                   register can be priced by category at all — every eligible child classified — and falls
 *                   back to children × perChild when it cannot.
 *  - 'auto_table' — item d64d0df4. HR keys the LHDN s.48 CATEGORY GRID directly against the employee
 *                   (child_relief_table) and payroll works the deduction out category by category at the
 *                   official amount for each, halved for anyone recorded in the 50% column. num_children
 *                   is still maintained as the whole HEAD COUNT so Form E / CP8D / EA are unaffected.
 *                   This mode exists for the case where an employee's DECLARED relief differs from what
 *                   the Family tab holds.
 *
 *  ⚠️ THIS BLOCK USED TO END "Payroll still applies children × perChild" FOR 'auto', AND "Payroll always
 *  reads num_children as the head count regardless of mode". Both stopped being true at a5f21891 (r344),
 *  which taught the payslip, the PCB drill-down and the multicycle worksheet to price a DERIVED grid on
 *  'auto'. The sentence survived the round that falsified it, and core/dependents.ts cited THIS FILE as its
 *  authority for the claim — so one stale comment was propping up another. Corrected in r351.
 *
 *  What IS still true, and is what the citation actually needs: the three ANNUAL readers — Form E, CP8D and
 *  the EA statement — read num_children as a plain head count, which is why the derived weighting is never
 *  written to that column. The one gate every consumer asks is core/dependents.ts
 *  `pricesChildReliefFromGrid`; no consumer carries its own copy, and a test pins that. */
export const CHILD_RELIEF_MODES = PERSONNEL_CHILD_RELIEF_MODES;
export type ChildReliefMode = (typeof CHILD_RELIEF_MODES)[number];
export const isChildReliefMode = (v: string): v is ChildReliefMode => (CHILD_RELIEF_MODES as readonly string[]).includes(v);

/**
 * Item d64d0df4 — the stored shape of the 'auto_table' grid: per LHDN s.48 category, the count of
 * children claimed at 100% and the count claimed at 50%.
 */
export type ChildReliefTableCell = { full: number; half: number };
export type ChildReliefTable = Record<string, ChildReliefTableCell>;

/** The five LHDN s.48 categories the grid is keyed by — the SAME keys the Family register already uses
 *  per child (core/dependents.ts CHILD_RELIEF_CATEGORIES). Duplicated here rather than imported because
 *  a country pack must not depend on a core service module; the two lists are pinned equal by a test. */
export const CHILD_RELIEF_TABLE_KEYS = CHILD_RELIEF_CATEGORY_KEYS;

/**
 * Validate-and-normalise a keyed child-relief grid. Whole numbers ≥ 0 only; unknown keys are DROPPED
 * (never thrown on — a caller predating a future category must not be able to fail a save); a category
 * with nothing in it is dropped too, so an empty grid normalises to null rather than to five zero rows.
 * Returns null when there is nothing to store, which is exactly what "not configured" means on the column.
 */
export function normaliseChildReliefTable(input: unknown): ChildReliefTable | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out: ChildReliefTable = {};
  for (const key of CHILD_RELIEF_TABLE_KEYS) {
    const cell = (input as Record<string, unknown>)[key];
    if (!cell || typeof cell !== 'object') continue;
    const c = cell as { full?: unknown; half?: unknown };
    const whole = (v: unknown) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
    };
    const full = whole(c.full);
    const half = whole(c.half);
    if (full === 0 && half === 0) continue;
    out[key] = { full, half };
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** A tax partial-save was attempted before an IC exists (the statutory row is seeded by the IC field on the
 *  Profile tab, item 8b5334db). Distinct message so the admin knows where to set it. */
export class NoIcYetError extends Error {
  constructor() {
    super('Save the IC number on the Profile tab first, then set the tax details.');
    this.name = 'NoIcYetError';
  }
}

/**
 * Item 8b5334db — save ONLY the icNumber column on employee_statutory_my. IC was relocated from the Bank &
 * Statutory card to the Profile tab (following the R34 TP3 split precedent), so it needs its own partial setter.
 * IC is a SEED of the statutory row, so unlike setTp3/setBank this UPSERTS: it creates the row when the person
 * has none yet. (It is no longer the row's notNull identity — the column has been nullable since 0212 and
 * setPassportProfileMY seeds a passport-identified row with no IC at all; that older claim has been corrected.)
 * Validates the IC (12 digits) and appends `employee.ic.updated`.
 * Persisting to the SAME column keeps setStatutoryAction's IC-derived SOCSO/EIS + EPF-number defaults working.
 *
 * Item 55865c32 — the Identity No (NRIC) field now shows for EVERY employee (the NRIC form is no longer hidden
 * for non-Malaysians), so a BLANK submit is reachable: it NO-OPS (`{ id: null }`) instead of throwing
 * InvalidICError — the NRIC is optional for a non-Malaysian who has none. Any NON-blank value stays
 * strict-MyKad: this field is specifically the Malaysian NRIC, not a free-form "other ID".
 */
/** Whether the existing IC writer can represent this exact requested change without preservation/no-op.
 * Clearing MyKad is not supported by that writer; old-card clearing needs a retained MyKad. */
export function canApplyIcProfileChangeMY(previous:{icNumber?:string|null;oldIcNumber?:string|null},next:{icNumber?:string|null;oldIcNumber?:string|null}):boolean {
 const ic=next.icNumber?.trim()?normalizeIC(next.icNumber):null,old=next.oldIcNumber?.trim()||null;
 return (!ic||isValidIC(ic))&&!(previous.icNumber&&!ic)&&Boolean(ic||old);
}

export async function setIcProfileMY(
  ctx: SessionContext,
  p: { personId: string; icNumber: string; oldIcNumber?: string | null },
  /** Explicit enclosing transaction; ordinary callers retain their owned transaction. */
  outerTx?: Tx,
) {
  ctx=captureStatutoryContext(ctx);p=structuredClone(p);
  const ic = (p.icNumber ?? '').trim() ? normalizeIC(p.icNumber) : null;
  /**
   * e4b541c6 — the CP39's `No. K/P Lama`. FREE TEXT, and deliberately NOT put through `isValidIC`: the
   * pre-1990 card is not the 12-digit MyKad this file validates, so the validator would refuse every
   * genuine value. Trimmed, blanks become NULL, nothing else is enforced.
   */
  const oldIc = (p.oldIcNumber ?? '').trim() || null;
  // Unchanged: a blank NRIC no-ops. It now no-ops only when there is NOTHING to save — an employee with
  // no MyKad but an old card (or a correction that clears one) still has something to write.
  if (!ic && !oldIc) return { id: null };
  if (ic && !isValidIC(ic)) throw new InvalidICError();
  const run = async (tx:Tx) => {
    await statutoryWriteIntervalMYTx(tx,ctx,{personId:p.personId});
    const [existing] = await tx
      .select({ id: employeeStatutoryMy.id, icNumber: employeeStatutoryMy.icNumber, oldIcNumber: employeeStatutoryMy.oldIcNumber })
      .from(employeeStatutoryMy)
      .where(eq(employeeStatutoryMy.personId, p.personId))
      .limit(1);
    let id: string;
    if (existing) {
      await tx
        .update(employeeStatutoryMy)
        // `ic ?? existing.icNumber` — a save that carries only the old card must not wipe the MyKad.
        .set({ icNumber: ic ?? existing.icNumber, oldIcNumber: oldIc, updatedAt: sql`now()` })
        .where(eq(employeeStatutoryMy.id, existing.id));
      id = existing.id;
    } else {
      const [row] = await tx
        .insert(employeeStatutoryMy)
        .values({ tenantId: ctx.tenantId, personId: p.personId, icNumber: ic, oldIcNumber: oldIc })
        .returning({ id: employeeStatutoryMy.id });
      id = row.id;
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'employee-statutory',
      aggregateId: id,
      eventType: 'employee.ic.updated',
      actor: actorOf(ctx),
      subjectEmploymentId: await subjectEmploymentForPerson(tx, ctx.tenantId, p.personId),
      // IC is a government identity number (like the SOCSO/bank routing identifiers already recorded on the
      // sibling statutory events); before/after so an auditor can reconstruct a correction from the log alone.
      payload: {
        personId: p.personId,
        before: { icNumber: existing?.icNumber ?? null, oldIcNumber: existing?.oldIcNumber ?? null },
        after: { icNumber: ic ?? existing?.icNumber ?? null, oldIcNumber: oldIc },
      },
    });
    return { id };
  };
  return outerTx ? run(outerTx) : withTenant(ctx,run);
}

/** Country-owned passport completeness or supplied-format refusal. */
export class PassportRequiredError extends Error {
  constructor() {
    super('A passport number is required for a non-Malaysian employee. Check any supplied passport dates and country code.');
    this.name = 'PassportRequiredError';
  }
}

export type PassportInput = {
  personId: string;
  /** Optional nomination; native authority and true ownership are rechecked in the same transaction. */
  employmentId?:string;
  passportNumber?: string | null;
  passportIssueDate?: string | null;
  passportExpiryDate?: string | null;
  passportRemark?: string | null;
  // Item 55865c32 — the passport's issuing country (optional; free text from the international country picker).
  passportIssuingCountry?: string | null;
  /** e4b541c6 — ISO 3166-1 alpha-2 for the CP39's `Kod Negara`. Chosen by HR; never derived from the line
   *  above, which holds a nationality demonym. */
  passportIssuingCountryCode?: string | null;
};

/**
 * Item e3ce0d4d — save ONLY the passport identification columns on employee_statutory_my. The counterpart to
 * setIcProfileMY. Like the IC setter this UPSERTS (seeds the statutory row when the person has none), but
 * SKIPS the MyKad IC validation entirely and leaves ic_number null/untouched. Appends
 * `employee.passport.updated` (before/after) — passport is a government identity document, mirroring the IC
 * event's audit posture.
 *
 * Item 55865c32 — the Passport Information section now shows for EVERY employee, so requiredness is derived
 * from the person's stored nationality (SERVER-SIDE — the client's live selection is never trusted):
 *   • non-Malaysian → number is mandatory; supplied dates and country code are validated;
 *   • Malaysian     → the passport is optional, but all-or-nothing: if ANY passport field is entered the trio
 *     must be complete (PassportRequiredError otherwise). An all-blank save CLEARS an existing passport block
 *     (audited before/after, same admin gate as every profile save) and NO-OPS (`{ id: null }`) when the
 *     person has no statutory row yet — nothing to clear, no empty row seeded.
 * Remark and issuing country are optional on every path.
 */
/** The same six-field normalization serves native writes and local reviewed reads. */
function normalizedPassportValuesMY(p:PassportFieldsMY){
  const number = (p.passportNumber ?? '').trim() || null;
  const issue = (p.passportIssueDate ?? '').trim() || null;
  const expiry = (p.passportExpiryDate ?? '').trim() || null;
  const remark = (p.passportRemark ?? '').trim() || null;
  const issuingCountry = (p.passportIssuingCountry ?? '').trim() || null;
  // e4b541c6 — the ISO alpha-2 the CP39's `Kod Negara` column wants. Uppercased because the column is a
  // CODE and a lowercase one would not match a statutory list; NOT derived from `issuingCountry`, which
  // holds a nationality demonym (see db/schema.ts and migration 0450).
  const issuingCountryCode = ((p.passportIssuingCountryCode ?? '').trim() || null)?.toUpperCase() ?? null;
  return {
    passportNumber: number,
    passportIssueDate: issue,
    passportExpiryDate: expiry,
    passportRemark: remark,
    passportIssuingCountry: issuingCountry,
    passportIssuingCountryCode: issuingCountryCode,
  };
}
/** Same country-owned passport completeness check for a proposed edit and the actual writer. */
export function validatePassportProfileMY(p:PassportInput,nationality:string|null|undefined){
 return validPassportMY(p,nationality);
}
/** Passport editor admission metadata only; the SAME native guard reads no government-ID fields. */
export function canMaintainPassportProfileMY(ctx:SessionContext,p:{personId:string;employmentId:string}):Promise<boolean>{
 return canMaintainStatutoryProfileMY(ctx,p);
}
export async function setPassportProfileMY(ctx: SessionContext, p: PassportInput,
  /** Explicit enclosing transaction; ordinary callers retain their owned transaction. */
  outerTx?: Tx) {
  ctx=captureStatutoryContext(ctx);p=structuredClone(p);
  const run = async (tx:Tx) => {
    await statutoryMaintenanceSubjectMYTx(tx,ctx,p);
    // Nationality is derived from the person RECORD inside the same RLS tx — never from the caller.
    const [subject] = await tx
      .select({ nationality: person.nationality })
      .from(person)
      .where(eq(person.id, p.personId))
      .limit(1);

    // Non-Malaysian primary identification requires the number. Malaysian: the trio is mandatory when a
    // partial passport was entered (all-or-nothing). No MyKad IC validation runs on this path.

    const [existing] = await tx
      .select({
        id: employeeStatutoryMy.id,
        passportNumber: employeeStatutoryMy.passportNumber,
        passportIssueDate: employeeStatutoryMy.passportIssueDate,
        passportExpiryDate: employeeStatutoryMy.passportExpiryDate,
        passportRemark: employeeStatutoryMy.passportRemark,
        passportIssuingCountry: employeeStatutoryMy.passportIssuingCountry,
        passportIssuingCountryCode: employeeStatutoryMy.passportIssuingCountryCode,
      })
      .from(employeeStatutoryMy)
      .where(eq(employeeStatutoryMy.personId, p.personId))
      .limit(1);
    const merged={...existing,...Object.fromEntries(Object.entries(p).filter(([,value])=>value!==undefined))};
    const values=normalizedPassportValuesMY(merged),anyFieldPresent=Object.values(values).some(Boolean);
    if(!validPassportMY(merged,subject?.nationality))throw new PassportRequiredError();
    // All-blank Malaysian save with no statutory row: nothing to clear — don't seed an empty row.
    if (!existing && !anyFieldPresent) return { id: null as string | null };
    let id: string;
    if (existing) {
      await tx
        .update(employeeStatutoryMy)
        .set({ ...values, updatedAt: sql`now()` })
        .where(eq(employeeStatutoryMy.id, existing.id));
      id = existing.id;
    } else {
      // Seed the row with the passport identity and NO IC (ic_number stays null — the partial ic_uq lets many
      // rows coexist with a null IC).
      const [row] = await tx
        .insert(employeeStatutoryMy)
        .values({ tenantId: ctx.tenantId, personId: p.personId, ...values })
        .returning({ id: employeeStatutoryMy.id });
      id = row.id;
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'employee-statutory',
      aggregateId: id,
      eventType: 'employee.passport.updated',
      actor: actorOf(ctx),
      subjectEmploymentId: await subjectEmploymentForPerson(tx, ctx.tenantId, p.personId),
      // Passport is a government identity document — before/after so an auditor can reconstruct a correction
      // from the log alone, exactly like the sibling employee.ic.updated event.
      payload: {
        personId: p.personId,
        before: existing
          ? {
              passportNumber: existing.passportNumber,
              passportIssueDate: existing.passportIssueDate,
              passportExpiryDate: existing.passportExpiryDate,
              passportRemark: existing.passportRemark,
              passportIssuingCountry: existing.passportIssuingCountry,
              passportIssuingCountryCode: existing.passportIssuingCountryCode,
            }
          : null,
        after: values,
      },
    });
    return { id: id as string | null };
  };
  return outerTx ? run(outerTx) : withTenant(ctx,run);
}

/** Just the tax columns of the Identification & Tax card (item 8b5334db). Used by the dedicated card, which
 *  saves independently of the full statutory row (like setTp3/setBank). */
export type TaxInput = {
  personId: string;
  employmentId?:string;
  expectedCompanyId?:string;
  expectedSelectionVersion?:number;
  expectedApplicabilityEpoch?:number;
  taxNumber?: string | null;
  taxCategory?: number;
  taxCircumstance?: TaxCircumstance | string | null;
  taxResidency?: TaxResidency | string | null;
  /** ADR 0183 — the HR-entered number of a custom PCB Income Tax Resident choice (RM or %), as typed. Read only
   *  with an employmentId: the employer-scoped selection owns it (saveTaxSelectionMYTx validates it). */
  customPcbValue?: string | null;
  numChildren?: number;
  childReliefMode?: ChildReliefMode | string | null;
  employerBearsTax?: boolean;
  /**
   * Item d64d0df4 — the employee is a registered disabled individual (OKU), which entitles them to a
   * FURTHER annual deduction in the PCB projection. This is the employee's CIRCUMSTANCE (tenant data);
   * the deduction AMOUNT is statutory and lives in the country pack's ruleset, never on this row.
   * Undefined ⇒ false, so a partial write cannot silently claim a relief nobody asked for.
   */
  disabledIndividual?: boolean;
  /**
   * Item d64d0df4 — the employee's SPOUSE is a registered disabled individual (OKU), entitling the
   * EMPLOYEE to a further deduction on top of the spouse deduction. Same separation as the field above:
   * the circumstance is tenant data, the AMOUNT is statutory and lives in the country pack's ruleset.
   * Like the spouse deduction it only moves the figure for tax category 2 (married, spouse not working).
   * Undefined ⇒ false, so a partial write cannot silently claim a relief nobody asked for.
   */
  disabledSpouse?: boolean;
  /**
   * Item d64d0df4 — the LHDN s.48 category grid, read by payroll ONLY in 'auto_table' mode. Passed
   * through `normaliseChildReliefTable` (whole numbers ≥ 0, unknown keys dropped, empty ⇒ null).
   * Undefined ⇒ null, matching the column's "not configured" state.
   */
  childReliefTable?: unknown;
  /**
   * R46 47146ea3 — write PROVENANCE, stamped onto the `employee.tax.updated` event payload so an auditor can
   * tell a machine-driven write from a human one. Absent (the default) ⇒ a human saved the Identity & Tax
   * form. 'auto_child_relief' ⇒ the num_children figure was derived from the Family/dependents register and
   * written without a human confirming it. This distinction is the whole reason the item was allowed to
   * relax the benefits-vs-tax firewall: the wall is replaced by traceability, so it must never be optional
   * on the automatic path. Does NOT change what is written — only how the event is labelled.
   */
  provenance?: TaxWriteProvenance;
};

/** Key-order-independent JSON (jsonb returns keys in its own order), null for undefined. */
function stableJsonMY(v: unknown): string {
  const norm = (x: unknown): unknown => Array.isArray(x) ? x.map(norm)
    : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x as object).sort().map((k) => [k, norm((x as Record<string, unknown>)[k])]))
    : x ?? null;
  return JSON.stringify(norm(v));
}
/** 124a979e — the Identification & Tax card's columns the PCB calculation reads (not the reference number). */
const TAX_PROFILE_RECALC_FIELDS_MY = ['taxCategory','taxCircumstance','numChildren','childReliefMode','taxResidency',
  'isResident','employerBearsTax','disabledIndividual','disabledSpouse','childReliefTable'] as const;

/** R46 47146ea3 — who/what moved a tax figure. See TaxInput.provenance. */
export type TaxWriteProvenance = 'auto_child_relief';

/**
 * Partial update of ONLY the tax columns on employee_statutory_my (taxNumber, taxCategory, taxResidency +
 * synced isResident, numChildren, childReliefMode, employerBearsTax), leaving the rest of the row (IC, EPF,
 * SOCSO/EIS, bank, TP3, zakat) untouched — the Identification & Tax card was split out of the single full-row
 * statutory form (item 8b5334db), exactly like setTp3/setBank. Requires an existing statutory row (the IC seeds
 * it on the Profile tab) — throws NoIcYetError otherwise. isResident is kept in sync as the legacy source of
 * truth (all resident and approved resident incentive schemes ⇒ true; non-resident ⇒ false). Appends `employee.tax.updated` (before/after).
 */
export async function setTaxProfileMY(ctx: SessionContext, p: TaxInput,
  /** Explicit enclosing transaction; ordinary callers retain their owned transaction. */
  outerTx?: Tx) {
  ctx=captureStatutoryContext(ctx);p=structuredClone(p);
  if(p.taxResidency!=null&&p.taxResidency!=='none'&&!selectedSchemeOk(p.taxResidency))throw new TaxSelectionError('invalid_scheme');
  // A custom PCB method is an employer decision with its own number; a person-only write has neither.
  if(!p.employmentId&&isCustomPcbScheme(p.taxResidency))throw new TaxSelectionError('invalid_scheme');
  const residency: TaxResidency =
    p.taxResidency != null && isTaxResidency(String(p.taxResidency)) ? (String(p.taxResidency) as TaxResidency) : 'resident';
  const mode: ChildReliefMode =
    p.childReliefMode != null && isChildReliefMode(String(p.childReliefMode)) ? (String(p.childReliefMode) as ChildReliefMode) : 'manual';
  const taxCategory = [1, 2, 3].includes(Number(p.taxCategory)) ? Number(p.taxCategory) : 1;
  const numChildren = Math.max(0, Math.floor(Number(p.numChildren) || 0));
  const values = {
    taxNumber: (p.taxNumber ?? '').trim() || null,
    taxCategory,
    numChildren,
    childReliefMode: mode,
    taxResidency: residency,
    // Approved incentive categories are resident. Explicit scheme owns their annual tax method.
    isResident: residency !== 'non_resident',
    employerBearsTax: p.employerBearsTax ?? false,
    // Item d64d0df4 — defaults to false, matching the column default, so an employee nobody has flagged
    // keeps today's PCB exactly and a caller that predates this field cannot claim the relief by omission.
    disabledIndividual: p.disabledIndividual ?? false,
    // Item d64d0df4 — both default to the "nothing claimed" state, matching the column defaults, so a
    // caller that predates these fields (the new-hire wizard, the bulk import, the zakat election path)
    // cannot claim a relief by omission and every existing employee keeps today's PCB exactly.
    disabledSpouse: p.disabledSpouse ?? false,
    childReliefTable: normaliseChildReliefTable(p.childReliefTable),
  };
  const run = async (tx:Tx) => {
    await statutoryWriteIntervalMYTx(tx,ctx,{personId:p.personId});
    if(p.employmentId)await taxSelectionContextMY(tx,ctx,p.employmentId,true);
    const [existing] = await tx
      .select({
        id: employeeStatutoryMy.id,
        taxNumber: employeeStatutoryMy.taxNumber,
        taxCategory: employeeStatutoryMy.taxCategory,
        taxCircumstance: employeeStatutoryMy.taxCircumstance,
        taxApplicabilityEpoch: employeeStatutoryMy.taxApplicabilityEpoch,
        numChildren: employeeStatutoryMy.numChildren,
        childReliefMode: employeeStatutoryMy.childReliefMode,
        taxResidency: employeeStatutoryMy.taxResidency,
        isResident: employeeStatutoryMy.isResident,
        employerBearsTax: employeeStatutoryMy.employerBearsTax,
        disabledIndividual: employeeStatutoryMy.disabledIndividual,
        disabledSpouse: employeeStatutoryMy.disabledSpouse,
        childReliefTable: employeeStatutoryMy.childReliefTable,
      })
      .from(employeeStatutoryMy)
      .where(eq(employeeStatutoryMy.personId, p.personId))
      .limit(1).for('update');
    if (!existing) throw new NoIcYetError();
    if(p.expectedApplicabilityEpoch!==undefined&&p.expectedApplicabilityEpoch!==existing.taxApplicabilityEpoch)throw new TaxSelectionError('stale_context');
    const circumstance=writeTaxCircumstance({key:p.taxCircumstance,category:p.taxCategory,beforeKey:existing.taxCircumstance,beforeCategory:existing.taxCategory,epoch:existing.taxApplicabilityEpoch});
    Object.assign(values,circumstance);
    if(p.employmentId&&circumstance.taxCircumstance==='none'&&p.taxResidency!=='none')throw new TaxSelectionError('invalid_scheme');
    if(p.taxResidency==='none'&&circumstance.taxCircumstance!=='none')throw new TaxSelectionError('invalid_scheme');
    // Write person applicability before acknowledging its epoch in the employer selection; one transaction.
    await tx.update(employeeStatutoryMy).set(circumstance).where(eq(employeeStatutoryMy.id,existing.id));
    if(p.employmentId){
      if(!p.expectedCompanyId||circumstance.taxCircumstance!=='none'&&!selectedSchemeOk(p.taxResidency))throw new TaxSelectionError('stale_context');
      await saveTaxSelectionMYTx(tx,ctx,{employmentId:p.employmentId,personId:p.personId,scheme:circumstance.taxCircumstance==='none'?'none':String(p.taxResidency),customValue:p.customPcbValue,expectedCompanyId:p.expectedCompanyId,expectedVersion:p.expectedSelectionVersion});
    }
    // Scoped field owns scheme. Person-only partial writers never alter that owner; scoped edits
    // preserve legacy person provenance rather than silently changing another employer's category.
    const persisted = p.employmentId ? {...values,taxResidency:existing.taxResidency,isResident:existing.isResident} : values;
    await tx
      .update(employeeStatutoryMy)
      .set({ ...persisted, updatedAt: sql`now()` })
      .where(eq(employeeStatutoryMy.id, existing.id));
    // 124a979e — a changed tax category, circumstance, child relief, residency, employer-bears-tax or disability
    // relief moves PCB on every processed run that paid the person. None of them carries an effective date, so every
    // processed run of theirs that is not closed is marked (the tax reference number alone moves no money). The
    // employer-scoped scheme marks its own employment in saveTaxSelectionMYTx.
    const before = existing as Record<string, unknown>, after = persisted as Record<string, unknown>;
    if (TAX_PROFILE_RECALC_FIELDS_MY.some((k) => stableJsonMY(before[k]) !== stableJsonMY(after[k]))) {
      const { markRunsAffectedByEmploymentChangeTx } = await import('../../packs/payroll/service');
      await markRunsAffectedByEmploymentChangeTx(tx, ctx, { personId: p.personId, category: 'tax_profile', from: null });
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'employee-statutory',
      aggregateId: existing.id,
      eventType: 'employee.tax.updated',
      actor: actorOf(ctx),
      subjectEmploymentId: await subjectEmploymentForPerson(tx, ctx.tenantId, p.personId),
      // before/after of only the tax columns so a compliance auditor can reconstruct residency / relief /
      // employer-bears changes (the inputs that drive PCB) from the event log alone. These are config settings,
      // not per-payslip cleartext pay, so recording them is consistent with the other statutory setters.
      payload: {
        personId: p.personId,
        before: existing
          ? {
              taxNumber: existing.taxNumber,
              taxCategory: existing.taxCategory,
              taxCircumstance:existing.taxCircumstance,
              taxApplicabilityEpoch:existing.taxApplicabilityEpoch,
              numChildren: existing.numChildren,
              childReliefMode: existing.childReliefMode,
              taxResidency: existing.taxResidency,
              employerBearsTax: existing.employerBearsTax,
              // d64d0df4 — a relief claim is exactly the kind of PCB input a compliance auditor has to be
              // able to reconstruct: it moves the employee's tax and it is a claim about a person.
              disabledIndividual: existing.disabledIndividual,
              // d64d0df4 — same reasoning: both are relief CLAIMS that move the employee's tax, so an
              // auditor has to be able to reconstruct them from the event log alone.
              disabledSpouse: existing.disabledSpouse,
              childReliefTable: existing.childReliefTable,
            }
          : null,
        after: persisted,
        // R46 47146ea3 — provenance. `auto: true` + a reason code ONLY on machine-driven writes; a human
        // save leaves both absent, so existing events and their readers are unchanged.
        ...(p.provenance ? { auto: true, provenance: p.provenance } : {}),
      },
    });
    return { id: existing.id };
  };
  return outerTx ? run(outerTx) : withTenant(ctx,run);
}

/**
 * 7ee14bbc — WHO ELSE IN THIS COMPANY IS FILED UNDER THE SAME INCOME TAX REFERENCE NUMBER.
 *
 * THE SAME WARNING AS THE CP39 PREVIEW'S, AT THE POINT THE NUMBER IS TYPED. The approved plan asks for
 * both halves in as many words — "a warning on the preview screen, before you print, when two employees
 * share a tax reference number" and "the same warning where the number is entered, so a duplicate is
 * caught at the point of typing rather than at filing time". Only the first half existed, so a duplicate
 * keyed today was discovered on the CP39 at filing time, which is the failure the second half names.
 * On the reporter's own records five numbers are each filed against two or three different people.
 *
 * ⚠️ OTHER PEOPLE, NOT OTHER EMPLOYMENTS. The row is keyed on `person_id`
 * (`employee_statutory_my_person_uq`), so one person holding two concurrent employments in this company
 * has ONE tax record, not two — `ne(person_id)` is what keeps this from reporting somebody as sharing a
 * number with themselves, which is exactly the false alarm the preview banner had to be fixed for.
 *
 * ADVISORY, and it can only ever be advisory: it is a read. The save is not gated on it — LHDN, not us,
 * decides whose number is right, and a screen that refused the save would leave HR unable to record
 * what the employee's own EA form says while a support ticket is open.
 *
 * SCOPED TO ONE COMPANY because that is the scope of the CP39 this warning exists to protect, and RLS
 * scopes the whole query to the tenant on top of it. A blank number is not a duplicate (that is the
 * missing-number gate's business) and returns [] without querying.
 */
export function taxNumberSharedWithMY(
  ctx: SessionContext,
  p: { personId: string; companyId: string; taxNumber: string | null | undefined },
): Promise<string[]> {
  const wanted = (p.taxNumber ?? '').trim();
  if (!wanted) return Promise.resolve([]);
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .selectDistinct({ personId: person.id, name: person.fullName })
      .from(employeeStatutoryMy)
      .innerJoin(person, eq(person.id, employeeStatutoryMy.personId))
      .innerJoin(employment, eq(employment.personId, employeeStatutoryMy.personId))
      .where(
        and(
          eq(employment.companyId, p.companyId),
          ne(employeeStatutoryMy.personId, p.personId),
          // Trimmed and case-folded on BOTH sides: `sg90010101` and `SG90010101 ` are one number to
          // LHDN, and a comparison that missed that would miss the pair it was written to catch. Same
          // rule as `duplicateCp39TaxNumbers`, which is what makes the two warnings agree.
          eq(sql`upper(trim(${employeeStatutoryMy.taxNumber}))`, wanted.toUpperCase()),
        ),
      )
      .orderBy(asc(person.fullName));
    return rows.map((r) => r.name);
  });
}

export function getStatutoryProfileMY(ctx: SessionContext, personId: string, outerTx?: Tx,opts:{forUpdate?:boolean}={}) {
  return outerTx ? getStatutoryProfileMYTx(outerTx, ctx, personId,opts) : withTenant(ctx, tx => getStatutoryProfileMYTx(tx, ctx, personId,opts));
}

/** Explicit owner read seam for a caller-held scoped report snapshot. */
export async function getStatutoryProfileMYTx(tx: Tx, ctx: SessionContext, personId: string,opts:{forUpdate?:boolean}={}) {
    const query = tx
      .select()
      .from(employeeStatutoryMy)
      .where(eq(employeeStatutoryMy.personId, personId))
      .limit(1);
    const [row]=await (opts.forUpdate?query.for('update'):query);
    return row ?? null;
  }

/** Set-wise form of getStatutoryProfileMYTx for a caller-held scoped snapshot (the Personnel export):
 * the same RLS read of the same rows, in one statement for every person. person_id is unique
 * (employee_statutory_my_person_uq), so a person maps to at most one row; a person with no visible
 * row is absent from the map (the single read's null). */
export async function getStatutoryProfilesMYTx(tx: Tx, ctx: SessionContext, personIds: readonly string[]) {
    const ids = [...new Set(personIds)];
    const rows = ids.length ? await tx.select().from(employeeStatutoryMy).where(inArray(employeeStatutoryMy.personId, ids)) : [];
    return new Map(rows.map(row => [row.personId, row] as const));
  }

/** Values and their exact MVCC revision come from the same RLS read/lock. A timestamp is not a revision. */
export function getStatutoryEditSnapshotMY(ctx: SessionContext, personId: string, outerTx?: Tx, opts: { forUpdate?: boolean } = {}) {
  const run = async (tx: Tx) => {
    const query = tx.select({ profile: employeeStatutoryMy, revision: sql<string>`xmin::text` })
      .from(employeeStatutoryMy).where(eq(employeeStatutoryMy.personId, personId)).limit(1);
    const [row] = await (opts.forUpdate ? query.for('update') : query);
    return row ? { profile: row.profile, rowId: row.profile.id, revision: row.revision } : null;
  };
  return outerTx ? run(outerTx) : withTenant(ctx, run);
}

/** Partial registration-number write. Never routes a narrow import through the full statutory overwrite. */
export async function setRegistrationNumbersMY(ctx:SessionContext,p:{personId:string;epfNumber?:string|null;socsoNumber?:string|null},outerTx?:Tx) {
  ctx=captureStatutoryContext(ctx);p=structuredClone(p);
  const values:{epfNumber?:string|null;socsoNumber?:string|null}={};
  if(p.epfNumber!==undefined)values.epfNumber=p.epfNumber?.trim()||null;
  if(p.socsoNumber!==undefined)values.socsoNumber=p.socsoNumber?.trim()||null;
  if(!Object.keys(values).length)throw new Error('Nothing to change.');
  const run=async(tx:Tx)=>{
    await statutoryWriteIntervalMYTx(tx,ctx,{personId:p.personId});
    const [before]=await tx.select({id:employeeStatutoryMy.id,epfNumber:employeeStatutoryMy.epfNumber,socsoNumber:employeeStatutoryMy.socsoNumber}).from(employeeStatutoryMy).where(eq(employeeStatutoryMy.personId,p.personId)).limit(1).for('update');
    if(!before)throw await missingStatutoryProfileMYTx(tx,p.personId);
    const fields=Object.entries(values).filter(([field,value])=>before[field as 'epfNumber'|'socsoNumber']!==value).map(([field])=>field);
    if(!fields.length)return {id:before.id};
    await tx.update(employeeStatutoryMy).set({...values,updatedAt:sql`now()`}).where(eq(employeeStatutoryMy.id,before.id));
    await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'employee-statutory',aggregateId:before.id,eventType:'employee.statutory-registration.updated',actor:actorOf(ctx),subjectEmploymentId:await subjectEmploymentForPerson(tx,ctx.tenantId,p.personId),payload:{fields}});
    return {id:before.id};
  };
  return outerTx?run(outerTx):withTenant(ctx,run);
}

/** UNMOUNTED existing Personnel EPF/SOCSO section only. The ordinary full setter below the
 * pack API remains full-width; this human source cannot acquire the dedicated Identity/Tax/Bank/
 * TP3/Zakat owners' policies merely because that legacy setter has their columns in its write-set.
 * Source facts are protected by actual canonical participants plus physical tuple ownership;
 * installed SQL, whole-transaction interleaving and authority proof remain release-blocking. */
export const reviewedStatutoryInputSchemaMY=z.object({
 personId:z.uuid().transform(id=>id.toLowerCase()),epfNumber:z.string().max(512).optional(),socsoNumber:z.string().max(512).optional(),
 socsoCategory:z.enum(['auto','first','second','none']).optional(),eisCategory:z.enum(['auto','none']).optional(),subjectToSkbbk:z.boolean().optional(),employerBearsSocso:z.boolean().optional(),employerBearsEis:z.boolean().optional(),employerBearsSkbbk:z.boolean().optional(),employerBearsEpf:z.boolean().optional(),
 epfCitizenship:z.enum(['citizen','pr','non_citizen']).optional(),epfMode:z.enum(['auto','voluntary_excess','exempt','manual_amount','manual_percentage','topup_percentage']).optional(),epfEmployeeRate:z.number().finite().nullable().optional(),epfEmployerRate:z.number().finite().nullable().optional(),epfEmployeeAmount:z.number().finite().nullable().optional(),epfEmployerAmount:z.number().finite().nullable().optional(),epfManualReason:z.string().max(4000).nullable().optional(),
}).strict();
async function lockReviewedStatutoryPersonIdMYTx(tx:Tx,ctx:SessionContext,personId:string){
 if(!ctx.userId)throw new Error('Statutory review unavailable');
 await lockReviewedStatutorySourceTx(tx,ctx);
 const [allowed]=await tx.execute<{ok:boolean}>(sql`select app.is_admin() and app.can_see_person(${personId}::uuid) and app.principal_snapshot_current() and current_setting('transaction_isolation')='read committed' and current_setting('transaction_read_only')='off' as ok`);
 if(allowed?.ok!==true)throw new Error('Statutory review unavailable');
 const [subject]=await tx.select({id:person.id}).from(person).where(and(eq(person.id,personId),eq(person.tenantId,ctx.tenantId))).for('update',{noWait:true});
 if(!subject)throw new Error('Statutory review unavailable');
 return subject.id;
}
async function lockReviewedStatutoryPersonMYTx(tx:Tx,ctx:SessionContext,personId:string){
 await lockReviewedStatutoryPersonIdMYTx(tx,ctx,personId);
 const [subject]=await tx.select({nationality:person.nationality}).from(person).where(and(eq(person.id,personId),eq(person.tenantId,ctx.tenantId)));
 const [snapshot]=await tx.select({profile:employeeStatutoryMy,revision:sql<string>`xmin::text`}).from(employeeStatutoryMy).where(and(eq(employeeStatutoryMy.personId,personId),eq(employeeStatutoryMy.tenantId,ctx.tenantId))).limit(1).for('update',{noWait:true});
 return snapshot?{...snapshot,nationality:subject?.nationality??null}:null;
}
/** Nomination-only actual native ownership; no preserved statutory columns are prefetched. */
export async function lockReviewedStatutoryProfileMYTx(tx:Tx,ctx:SessionContext,personId:string){ctx=captureStatutoryContext(ctx);const id=z.uuid().parse(personId).toLowerCase();await lockReviewedStatutoryPersonIdMYTx(tx,ctx,id);const [row]=await tx.select({id:employeeStatutoryMy.id}).from(employeeStatutoryMy).where(and(eq(employeeStatutoryMy.personId,id),eq(employeeStatutoryMy.tenantId,ctx.tenantId))).for('update',{noWait:true});if(!row)throw new NoStatutoryProfileError();return{personId:id,statutoryId:row.id};}
/** Same stored pass-through as the actual Personnel statutory section, resolved under its
 * protected current-person/profile interval. No caller can post or clear these preserved values. */
function composeReviewedStatutorySectionMY(input:z.infer<typeof reviewedStatutoryInputSchemaMY>,snapshot:NonNullable<Awaited<ReturnType<typeof lockReviewedStatutoryPersonMYTx>>>):StatutoryInput{
 const current=snapshot.profile;
 return {...input,icNumber:current.icNumber,
  socsoNumber:defaultSocsoEisNumber({socsoNumber:input.socsoNumber??null,icNumber:current.icNumber,nationality:snapshot.nationality}),
  taxNumber:current.taxNumber??undefined,taxCategory:current.taxCategory??1,numChildren:current.numChildren??0,isResident:current.isResident??true,
  bankName:current.bankName??undefined,bankAccountNo:current.bankAccountNo??undefined,tp3Year:current.tp3Year??null,
  tp3NetRemuneration:current.tp3NetRemuneration==null?null:Number(current.tp3NetRemuneration),tp3EpfClaimed:current.tp3EpfClaimed==null?null:Number(current.tp3EpfClaimed),tp3PcbPaid:current.tp3PcbPaid==null?null:Number(current.tp3PcbPaid),tp3ZakatPaid:current.tp3ZakatPaid==null?null:Number(current.tp3ZakatPaid),
  zakatActive:current.zakatActive??false,zakatState:current.zakatState??null,zakatMethod:current.zakatMethod??null,zakatPercent:current.zakatPercent==null?null:Number(current.zakatPercent),zakatFixed:current.zakatFixed==null?null:Number(current.zakatFixed),zakatEffectiveFrom:current.zakatEffectiveFrom??null,zakatEffectiveTo:current.zakatEffectiveTo??null};
}
async function prepareReviewedStatutorySectionMYTx(tx:Tx,ctx:SessionContext,value:unknown){
 const input=reviewedStatutoryInputSchemaMY.parse(structuredClone(value));if(Buffer.byteLength(JSON.stringify(input))>24576)throw new Error('Statutory review unavailable');
 const snapshot=await lockReviewedStatutoryPersonMYTx(tx,ctx,input.personId);if(!snapshot)throw new NoStatutoryProfileError();
 const fullInput=composeReviewedStatutorySectionMY(input,snapshot),prepared=await prepareStatutoryProfileMYTx(tx,fullInput),v=prepared.values;
 // Only directly changing EPF/SOCSO controls leave the pack; preserved private values never become
 // public review context. Their private source versions still invalidate a stale confirmation.
 const after={epfNumber:v.epfNumber,socsoNumber:v.socsoNumber,socsoCategory:v.socsoCategory,eisCategory:v.eisCategory,subjectToSocso:v.subjectToSocso,eisEligible:v.eisEligible,subjectToSkbbk:v.subjectToSkbbk,employerBearsSocso:v.employerBearsSocso,employerBearsEis:v.employerBearsEis,employerBearsSkbbk:v.employerBearsSkbbk,employerBearsEpf:v.employerBearsEpf,epfCitizenship:v.epfCitizenship,epfMode:v.epfMode,epfEmployeeRate:v.epfEmployeeRate,epfEmployerRate:v.epfEmployerRate,epfEmployeeAmount:v.epfEmployeeAmount,epfEmployerAmount:v.epfEmployerAmount,epfManualReason:v.epfManualReason};
 // Fail closed if a legacy inconsistent protected value would be silently normalized/repaired by
 // the full native setter. Only the explicit section controls above may change; another owner must
 // review a correction to any preserved value. New future native fields are protected by default.
 for(const [field,value] of Object.entries(v))if(!Object.prototype.hasOwnProperty.call(after,field)&&!isDeepStrictEqual(value,snapshot.profile[field as keyof typeof snapshot.profile]))throw new Error('Statutory review unavailable');
 const review={personId:input.personId,scope:'shared_person_across_employments' as const,operation:'personnel_epf_socso_section' as const,after,omittedInput:'native_defaults_for_editable_fields_shown_in_after' as const,preserved:'ic_tax_bank_tp3_zakat_from_locked_current_record' as const,untouched:'columns_outside_native_write_set_remain_unchanged' as const};
 const reviewedDigest=createHash('sha256').update(JSON.stringify(['country-statutory:MY:personnel-section:v1',{tenantId:ctx.tenantId,userId:ctx.userId,personId:ctx.personId??null},input,snapshot,review])).digest('hex');
 return {source:{input,review,reviewedDigest},fullInput,prepared};
}
export async function prepareReviewedStatutoryProfileMYTx(tx:Tx,ctx:SessionContext,value:unknown){ctx=captureStatutoryContext(ctx);return (await prepareReviewedStatutorySectionMYTx(tx,ctx,value)).source;}
export async function confirmReviewedStatutoryProfileMYTx(tx:Tx,ctx:SessionContext,value:unknown,expectedDigest:string){
 ctx=captureStatutoryContext(ctx);
 const {source,fullInput,prepared}=await prepareReviewedStatutorySectionMYTx(tx,ctx,value);if(!/^[a-f0-9]{64}$/.test(expectedDigest)||source.reviewedDigest!==expectedDigest)throw new Error('Statutory review unavailable');
 const native=await writeStatutoryProfileMYTx(tx,ctx,fullInput,prepared);
 return {statutoryId:native.id,eventId:native.eventId,personId:source.input.personId,eventType:'statutory.my.updated' as const};
}
/** Historical human native event plus CURRENT same-person record, not original values/latest event. */
export async function readReviewedStatutoryProfileReferenceMYTx(tx:Tx,ctx:SessionContext,p:{personId:string;statutoryId:string;eventId:string}){
 ctx=captureStatutoryContext(ctx);
 const ref=z.object({personId:z.uuid().transform(id=>id.toLowerCase()),statutoryId:z.uuid().transform(id=>id.toLowerCase()),eventId:z.uuid().transform(id=>id.toLowerCase())}).strict().parse(structuredClone(p));
 const binding=await lockReviewedStatutoryProfileMYTx(tx,ctx,ref.personId);if(binding.statutoryId!==ref.statutoryId)throw new Error('Statutory review unavailable');
 const [event]=await tx.select({id:domainEvent.id,eventType:domainEvent.eventType,personId:sql<string|null>`${domainEvent.payload}->>'personId'`}).from(domainEvent).where(and(eq(domainEvent.id,ref.eventId),eq(domainEvent.tenantId,ctx.tenantId),eq(domainEvent.aggregateType,'employee-statutory-my'),eq(domainEvent.aggregateId,ref.statutoryId),eq(domainEvent.actorType,'user'),eq(domainEvent.actorId,ctx.userId!),sql`${domainEvent.eventType} in ('statutory.my.created','statutory.my.updated')`));
 if(!event||typeof event.personId!=='string'||event.personId.toLowerCase()!==ref.personId)throw new Error('Statutory review unavailable');
 return {...ref,eventType:event.eventType as 'statutory.my.updated'|'statutory.my.created',currentRecordPresent:true as const,proof:'historical_native_event_current_person_record' as const};
}

/** One ordinary human/System read-modify-write interval for split-card pass-through callers.
 * No nested withTenant: callback readers and canonical setters receive this actual Tx explicitly. */
export function withStatutoryProfileWriteMY<T>(supplied:SessionContext,personId:string,work:(tx:Tx,current:Awaited<ReturnType<typeof getStatutoryProfileMYTx>>)=>Promise<T>){
 const ctx=captureStatutoryContext(supplied),id=personId;
 return withTenant(ctx,async tx=>{await statutoryWriteIntervalMYTx(tx,ctx,{personId:id});const current=await getStatutoryProfileMYTx(tx,ctx,id,{forUpdate:true});if(!current)await refuseUnseenStatutoryPersonMYTx(tx,id);return work(tx,current);});
}

/** Current mutable section fields only, after actual native person/statutory ownership. */
export async function readReviewedStatutoryEditableMYTx(tx:Tx,ctx:SessionContext,personId:string){ctx=captureStatutoryContext(ctx);const binding=await lockReviewedStatutoryProfileMYTx(tx,ctx,personId),[fields]=await tx.select({epfNumber:employeeStatutoryMy.epfNumber,socsoNumber:employeeStatutoryMy.socsoNumber,socsoCategory:employeeStatutoryMy.socsoCategory,eisCategory:employeeStatutoryMy.eisCategory,subjectToSkbbk:employeeStatutoryMy.subjectToSkbbk,employerBearsSocso:employeeStatutoryMy.employerBearsSocso,employerBearsEis:employeeStatutoryMy.employerBearsEis,employerBearsSkbbk:employeeStatutoryMy.employerBearsSkbbk,employerBearsEpf:employeeStatutoryMy.employerBearsEpf,epfCitizenship:employeeStatutoryMy.epfCitizenship,epfMode:employeeStatutoryMy.epfMode,epfEmployeeRate:employeeStatutoryMy.epfEmployeeRate,epfEmployerRate:employeeStatutoryMy.epfEmployerRate,epfEmployeeAmount:employeeStatutoryMy.epfEmployeeAmount,epfEmployerAmount:employeeStatutoryMy.epfEmployerAmount,epfManualReason:employeeStatutoryMy.epfManualReason}).from(employeeStatutoryMy).where(and(eq(employeeStatutoryMy.id,binding.statutoryId),eq(employeeStatutoryMy.tenantId,ctx.tenantId)));if(!fields)throw new NoStatutoryProfileError();return{...binding,fields};}
/** Purpose-authorized labels only. Caller has checked granular fields for the complete company set. */
export async function reviewedStatutoryChoiceMetadataMYTx(tx:Tx,ctx:SessionContext,supplied:readonly string[],limit=21){ctx=captureStatutoryContext(ctx);const companyIds=[...new Set(supplied.map(id=>z.uuid().parse(id).toLowerCase()))].sort();if(!companyIds.length)return[];if(companyIds.length>100||!Number.isInteger(limit)||limit<1||limit>21||!ctx.userId)throw new Error('Statutory choices unavailable');await lockReviewedStatutorySourceTx(tx,ctx);return tx.select({employmentId:employment.id,personId:person.id,employeeCode:employment.employeeCode,name:person.fullName,companyId:employment.companyId,companyName:company.legalName}).from(employment).innerJoin(company,and(eq(company.id,employment.companyId),eq(company.tenantId,employment.tenantId))).innerJoin(person,and(eq(person.id,employment.personId),eq(person.tenantId,employment.tenantId))).innerJoin(employeeStatutoryMy,and(eq(employeeStatutoryMy.personId,employment.personId),eq(employeeStatutoryMy.tenantId,employment.tenantId))).where(and(eq(employment.tenantId,ctx.tenantId),inArray(employment.companyId,companyIds),eq(company.country,'MY'),sql`app.principal_snapshot_current() and app.is_admin() and app.can_see_person(${person.id}) and app.is_admin_for(${company.id}) and app.can_admin_payroll_employment(${employment.id}) and app.access_workforce_employment(${employment.id},'workforce.maintain')`)).orderBy(asc(employment.id)).limit(limit);}
export async function readReviewedStatutoryLabelsMYTx(tx:Tx,ctx:SessionContext,employmentId:string,personId:string){ctx=captureStatutoryContext(ctx);await lockReviewedStatutoryProfileMYTx(tx,ctx,personId);const [row]=await tx.select({employmentId:employment.id,personId:person.id,employeeCode:employment.employeeCode,name:person.fullName,companyName:company.legalName}).from(employment).innerJoin(person,and(eq(person.id,employment.personId),eq(person.tenantId,employment.tenantId))).innerJoin(company,and(eq(company.id,employment.companyId),eq(company.tenantId,employment.tenantId))).where(and(eq(employment.id,employmentId),eq(person.id,personId),eq(employment.tenantId,ctx.tenantId),eq(company.country,'MY'),sql`app.is_admin_for(${company.id}) and app.can_admin_payroll_employment(${employment.id}) and app.access_workforce_employment(${employment.id},'workforce.maintain')`));if(!row)throw new Error('Statutory labels unavailable');return row;}

/** Country-owned exact Bank Information partial command preview. No write is performed here; both
 * review and the native setter use normalizedBankValuesMY, including disabled-holder clearing. */
export async function prepareReviewedBankMYTx(tx:Tx,ctx:SessionContext,p:BankInput){
 ctx=captureStatutoryContext(ctx);p=structuredClone(p);
 const snapshot=await lockReviewedStatutoryPersonMYTx(tx,ctx,p.personId);if(!snapshot)throw new NoStatutoryProfileError();
 const before={bankName:snapshot.profile.bankName,bankAccountNo:snapshot.profile.bankAccountNo,enableCustomHolderName:snapshot.profile.enableCustomHolderName,customHolderName:snapshot.profile.customHolderName,enableCustomHolderId:snapshot.profile.enableCustomHolderId,customHolderId:snapshot.profile.customHolderId},after=normalizedBankValuesMY(p);
 const [personVersion]=await tx.execute<{revision:string}>(sql`select xmin::text as revision from person where id=${p.personId}::uuid and tenant_id=${ctx.tenantId}::uuid`);
 return {statutoryId:snapshot.profile.id,before,after,reviewedDigest:createHash('sha256').update(JSON.stringify(['bank:MY:v1',snapshot,personVersion,after])).digest('hex')};
}

/** Minimal country-owned passport snapshot. Never reads IC, bank, tax or sibling statutory values. */
async function reviewedPassportSnapshotMYTx(tx:Tx,ctx:SessionContext,personId:string){
 ctx=captureStatutoryContext(ctx);const id=z.uuid().parse(personId).toLowerCase();await lockReviewedStatutoryPersonIdMYTx(tx,ctx,id);
 const [subject]=await tx.select({nationality:person.nationality,revision:sql<string>`xmin::text`}).from(person).where(and(eq(person.id,id),eq(person.tenantId,ctx.tenantId)));
 const [row]=await tx.select({statutoryId:employeeStatutoryMy.id,revision:sql<string>`xmin::text`,passportNumber:employeeStatutoryMy.passportNumber,passportIssueDate:employeeStatutoryMy.passportIssueDate,passportExpiryDate:employeeStatutoryMy.passportExpiryDate,passportRemark:employeeStatutoryMy.passportRemark,passportIssuingCountry:employeeStatutoryMy.passportIssuingCountry,passportIssuingCountryCode:employeeStatutoryMy.passportIssuingCountryCode}).from(employeeStatutoryMy).where(and(eq(employeeStatutoryMy.personId,id),eq(employeeStatutoryMy.tenantId,ctx.tenantId))).for('update',{noWait:true});
 if(!subject||!row)throw new NoStatutoryProfileError();const {statutoryId,revision,...fields}=row;return{statutoryId,revision,fields,subject};
}
export async function readReviewedPassportMYTx(tx:Tx,ctx:SessionContext,personId:string){const snapshot=await reviewedPassportSnapshotMYTx(tx,ctx,personId);return{statutoryId:snapshot.statutoryId,fields:snapshot.fields};}
export async function prepareReviewedPassportMYTx(tx:Tx,ctx:SessionContext,p:PassportInput){
 p=structuredClone(p);const snapshot=await reviewedPassportSnapshotMYTx(tx,ctx,p.personId);const merged={...snapshot.fields,...Object.fromEntries(Object.entries(p).filter(([,value])=>value!==undefined))};if(!validPassportMY(merged,snapshot.subject.nationality))throw new PassportRequiredError();
 const after=normalizedPassportValuesMY(merged);return{statutoryId:snapshot.statutoryId,before:snapshot.fields,after,reviewedDigest:createHash('sha256').update(JSON.stringify(['passport:MY:existing:v1',snapshot,after])).digest('hex')};
}

/** Existing hand opening balances only. Matching form membership uses the same person/year axis as
 * saveTp3 and payroll's year gate; even an undeclared/blank matching form belongs to that owner. */
async function reviewedTp3OpeningSnapshotMYTx(tx:Tx,ctx:SessionContext,personId:string){
 ctx=captureStatutoryContext(ctx);const id=z.uuid().parse(personId).toLowerCase();await lockReviewedStatutoryPersonIdMYTx(tx,ctx,id);
 const [row]=await tx.select({statutoryId:employeeStatutoryMy.id,revision:sql<string>`xmin::text`,ancillaryHash:tp3AncillaryHashMY,tp3Year:employeeStatutoryMy.tp3Year,tp3NetRemuneration:employeeStatutoryMy.tp3NetRemuneration,tp3EpfClaimed:employeeStatutoryMy.tp3EpfClaimed,tp3PcbPaid:employeeStatutoryMy.tp3PcbPaid}).from(employeeStatutoryMy).where(and(eq(employeeStatutoryMy.personId,id),eq(employeeStatutoryMy.tenantId,ctx.tenantId))).for('update',{noWait:true});
 if(!row||row.tp3Year==null)throw new Error('Open TP3 on the native Personnel screen.');
 const forms=await tx.select({id:employeeTp3.id,revision:sql<string>`xmin::text`}).from(employeeTp3).where(and(eq(employeeTp3.personId,id),eq(employeeTp3.tenantId,ctx.tenantId),eq(employeeTp3.assessmentYear,row.tp3Year))).orderBy(employeeTp3.id).for('share',{noWait:true});
 if(forms.length)throw new Error('Use the native Form TP3 owner for this person and year.');
 const {statutoryId,revision,ancillaryHash,...fields}=row;return{statutoryId,revision,ancillaryHash,formMembership:{personId:id,assessmentYear:row.tp3Year,forms},fields};
}
export async function readReviewedTp3OpeningMYTx(tx:Tx,ctx:SessionContext,personId:string){const snapshot=await reviewedTp3OpeningSnapshotMYTx(tx,ctx,personId);return{statutoryId:snapshot.statutoryId,fields:snapshot.fields};}
export async function prepareReviewedTp3OpeningMYTx(tx:Tx,ctx:SessionContext,p:Tp3Input){
 p=structuredClone(p);const snapshot=await reviewedTp3OpeningSnapshotMYTx(tx,ctx,p.personId);if(p.tp3Year!==snapshot.fields.tp3Year)throw new Error('TP3 year changes require native Personnel review.');
 const after=normalizedTp3OpeningValuesMY(p);return{statutoryId:snapshot.statutoryId,before:snapshot.fields,after,reviewedDigest:createHash('sha256').update(JSON.stringify(['tp3-opening:MY:hand:v1',snapshot,after])).digest('hex')};
}

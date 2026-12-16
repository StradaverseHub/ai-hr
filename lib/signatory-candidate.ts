/**
 * Board 3c2cbc4e — the shapes the Authorised Signatory search and display share between the server read
 * (core/read.ts `searchSignatoryCandidates`, core/statutory-signatory.ts) and the client field
 * (components/signatory-search-field.tsx). Dependency-free, so the client island imports no server module.
 */
import type { EmploymentStatus } from '../core/employment-status';

/** How many people the authorised-signatory search offers at once. Keep typing to narrow. */
export const SIGNATORY_SEARCH_LIMIT = 10;

/** One person the search offers: the employment that describes them, and its details. */
export type SignatoryCandidate = {
  personId: string;
  employmentId: string;
  name: string;
  employeeCode: string | null;
  position: string | null;
  department: string | null;
  company: string;
  companyId: string;
  /** Employed by the company whose statutory body is being edited. */
  sameCompany: boolean;
  status: EmploymentStatus;
};

/**
 * A body's SAVED signatory as the setup screen and the company's Statutory tab show them. Deliberately without the
 * IC and e-mail the forms print: the screen does not need them, so they never reach the browser.
 */
export type SavedSignatory = {
  authority: string;
  personId: string;
  name: string;
  employeeCode: string | null;
  position: string | null;
  companyName: string | null;
  sameCompany: boolean;
  /** They still hold an employment with no termination date, in any company. */
  active: boolean;
  /** They hold (or held) an employment at all; false for a person recorded without one. */
  employed: boolean;
};

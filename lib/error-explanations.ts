/**
 * Board a8305c22 — THE REVIEWED LIST of explanations Security Center > Search Error ID shows for an error record. Keyed by
 * the record's closed kind and, for a database refusal, its reason code. Not AI and not the error's text: an explanation
 * is chosen by key and its words live in messages/*.json (errorRecords.explanations.<key>). Each entry says how sure it
 * is (confirmed: the database named the rule; likely: the class of failure points to it; unknown: send the Error ID to
 * support) and who can fix it. Add entries only after review, as real errors are investigated (plan Part 2).
 * Pure and dependency-free: used by server pages and tests.
 */
import {DATABASE_ERROR_REASONS} from './database-error-token';

export type ExplanationConfidence = 'confirmed' | 'likely' | 'unknown';
export type ExplanationFixer = 'hr_admin' | 'system_admin' | 'developer';
export type ErrorExplanation = {key: string; confidence: ExplanationConfidence; fixer: ExplanationFixer};

/** Reason-specific explanations: the database named the rule that refused the change. */
const BY_REASON: Readonly<Record<string, ErrorExplanation>> = {
  dateOrder: {key: 'dateOrder', confidence: 'confirmed', fixer: 'hr_admin'},
  required: {key: 'required', confidence: 'confirmed', fixer: 'hr_admin'},
  textTooLong: {key: 'textTooLong', confidence: 'confirmed', fixer: 'hr_admin'},
  numberOutOfRange: {key: 'numberOutOfRange', confidence: 'confirmed', fixer: 'hr_admin'},
  invalidDate: {key: 'invalidDate', confidence: 'confirmed', fixer: 'hr_admin'},
  wrongFormat: {key: 'wrongFormat', confidence: 'confirmed', fixer: 'hr_admin'},
  choiceNotAllowed: {key: 'choiceNotAllowed', confidence: 'confirmed', fixer: 'hr_admin'},
  overlap: {key: 'overlap', confidence: 'confirmed', fixer: 'hr_admin'},
  missingReference: {key: 'missingReference', confidence: 'confirmed', fixer: 'hr_admin'},
  inUse: {key: 'inUse', confidence: 'confirmed', fixer: 'hr_admin'},
  closedPayroll: {key: 'closedPayroll', confidence: 'confirmed', fixer: 'hr_admin'},
  locked: {key: 'locked', confidence: 'confirmed', fixer: 'hr_admin'},
  changedMeanwhile: {key: 'changedMeanwhile', confidence: 'confirmed', fixer: 'hr_admin'},
  outsideScope: {key: 'outsideScope', confidence: 'confirmed', fixer: 'system_admin'},
};

/** Kind-level explanations, when no specific rule is known. */
const BY_KIND: Readonly<Record<string, ErrorExplanation>> = {
  permission: {key: 'permission', confidence: 'likely', fixer: 'system_admin'},
  duplicate: {key: 'duplicate', confidence: 'likely', fixer: 'hr_admin'},
  linked: {key: 'linked', confidence: 'likely', fixer: 'hr_admin'},
  invalidValue: {key: 'invalidValue', confidence: 'likely', fixer: 'hr_admin'},
  rule: {key: 'rule', confidence: 'likely', fixer: 'hr_admin'},
  nricDuplicate: {key: 'nricDuplicate', confidence: 'confirmed', fixer: 'hr_admin'},
  busy: {key: 'busy', confidence: 'likely', fixer: 'developer'},
  timeout: {key: 'timeout', confidence: 'likely', fixer: 'developer'},
  system: {key: 'unknown', confidence: 'unknown', fixer: 'developer'},
  job_failed: {key: 'jobFailed', confidence: 'unknown', fixer: 'developer'},
  unexpected: {key: 'unknown', confidence: 'unknown', fixer: 'developer'},
};

export const ERROR_EXPLANATION_KEYS: readonly string[] = [...new Set([...Object.values(BY_REASON), ...Object.values(BY_KIND)].map(e => e.key))];

/** The reason name of a stored two-letter code, or undefined. */
export function reasonOfCode(code: string | null | undefined): string | undefined {
  return code && Object.hasOwn(DATABASE_ERROR_REASONS, code) ? DATABASE_ERROR_REASONS[code as keyof typeof DATABASE_ERROR_REASONS].reason : undefined;
}

/** The reviewed explanation for a record; an unknown kind says the cause is not known yet. */
export function explainError(kind: string, reasonCode: string | null | undefined): ErrorExplanation {
  const reason = reasonOfCode(reasonCode);
  return (reason && BY_REASON[reason]) || BY_KIND[kind] || {key: 'unknown', confidence: 'unknown', fixer: 'developer'};
}

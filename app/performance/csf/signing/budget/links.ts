import type { SignScope } from '@/packs/strategy-scorecard/onehr/csf-signing-store';

/** A unit's or a group's year as an address carries it; budget/scope.ts reads it back. */
export const scopeQuery = (at: SignScope): string =>
  new URLSearchParams({ fy: String(at.fy), group: at.groupId, ...(at.companyId ? { unit: at.companyId } : {}) }).toString();

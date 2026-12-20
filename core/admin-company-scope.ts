/**
 * Board 3a58ec92 — being employed at a company never adds admin access to it.
 *
 * core/read.ts allowedCompanies answers every company a session may see, each labelled with how: `role` (a role grant
 * covers it: the granted company, a descendant of a granted parent company, or every company under a group-wide role)
 * or `employment` (the person merely works there). Admin screens, admin exports and admin analysis use only the
 * role-covered companies; the employment companies stay for Mine and self-service. A row without a label is the
 * pre-label shape, in which a role always covered the company (components/company-switcher.tsx reads it the same way).
 *
 * Kept apart from core/read.ts on purpose: it is a pure filter, so callers stay testable with a stubbed company list.
 * test/admin-company-scope-inventory.test.ts classifies every caller of allowedCompanies as admin or self-service and
 * fails when an admin caller does not apply this filter.
 */
export function isRoleCovered<T extends { access?: string }>(company: T): boolean {
  return company.access !== 'employment';
}

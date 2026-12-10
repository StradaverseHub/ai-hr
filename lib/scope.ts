import { cookies } from 'next/headers';
import { cache } from 'react';
import type { SessionContext } from '../db/client';
import { allowedCompanies, listCompanies } from '../core/read';
import { isRoleCovered } from '../core/admin-company-scope';
import { getSession } from './session';
import { requireAdmin } from './authz';

/**
 * The active company context (Odoo-style multi-company switcher). Returns the selected company ids
 * intersected with what the user is allowed to scope to; defaults to ALL allowed companies. This is
 * a UX filter layered on top of RLS — it never widens access, only narrows the view.
 */
export async function getScopeIds(allowedIds: string[]): Promise<string[]> {
  const raw = (await cookies()).get('company_scope')?.value;
  if (!raw) return allowedIds;
  const allowed = new Set(allowedIds);
  const scoped = raw.split(',').filter((id) => id && allowed.has(id));
  return scoped.length ? scoped : allowedIds;
}

// The root layout and page use the same cached session during a server render. Mixed audience: the top-bar company
// context, Mine and the scopedSession screens keep the companies the user merely works at (labelled `employment`).
export const companyContextForPage = cache(async (session: SessionContext) => {
  const allowed = await allowedCompanies(session);
  const scopeIds = await getScopeIds(allowed.map(company => company.id));
  return { allowed, scopeIds };
});

/**
 * Board 3a58ec92 — the company context of an ADMIN screen: only the companies a role assignment covers
 * (core/admin-company-scope.ts isRoleCovered over allowedCompanies). Being employed at a company never adds it to an
 * admin screen. The company_scope cookie is intersected with this set, so a pick of only the employer company falls back
 * to every role-covered company, exactly as a stale pick does in getScopeIds. Derived from the frame's cached
 * companyContextForPage read, so an admin page reads no extra statement.
 */
export const adminCompanyContextForPage = cache(async (session: SessionContext) => {
  const allowed = (await companyContextForPage(session)).allowed.filter(isRoleCovered);
  const scopeIds = await getScopeIds(allowed.map(company => company.id));
  return { allowed, scopeIds };
});

/**
 * The session plus the active company-context scope — what every page filters its lists by.
 *
 * `allowedCount` is the number of companies this user may reach AT ALL, as distinct from the
 * `scopeIds` subset they currently have selected. Returned because a caller showing "N of M" has no
 * other honest source for M: `listCompanies` is scoped to the TENANT, not to the user, so using it
 * told someone who can only reach 2 companies that they were seeing "2 of 8" (feedback ab77dc1f) —
 * implying six were being withheld, and incidentally disclosing how many companies the organisation
 * has to a user whose access does not otherwise reveal that.
 *
 * Additive, so the 17 existing callers destructuring `{ s, scopeIds }` are unaffected.
 */
export async function scopedSession(): Promise<{ s: SessionContext; scopeIds: string[]; allowedCount: number }> {
  const s = await getSession();
  const { allowed, scopeIds } = await companyContextForPage(s);
  return { s, scopeIds: [...scopeIds], allowedCount: allowed.length };
}

/** Admin-gated variant: redirects non-admins, then returns the session + the active ADMIN company scope (role-covered
 *  companies only, board 3a58ec92 — never a company the user is merely employed at). */
export async function scopedAdmin(): Promise<{ s: SessionContext; scopeIds: string[]; allowedCompanyIds?:string[] }> {
  const s = await requireAdmin();
  const { allowed, scopeIds } = await adminCompanyContextForPage(s);
  return { s, scopeIds: [...scopeIds], allowedCompanyIds: allowed.map(company => company.id) };
}

/**
 * The ISO country of the active company context — which country pack the country-admin screens mount
 * (ADR-0080 D4). Resolves the first in-scope company's `company.country`, defaulting to 'MY' when the
 * scope yields nothing (the guard then resolves the MY pack, matching today's MY-only reality). This
 * is what moves the config-route gate from "route exists" to "the acting company's pack declares the
 * section": a company in another country resolves that country's pack (or none → the route 404s).
 */
export async function actingCompanyCountry(): Promise<string> {
  const { s, scopeIds } = await scopedSession();
  const companies = await listCompanies(s);
  const inScope = companies.filter((c) => scopeIds.includes(c.id));
  return (inScope[0]?.country ?? companies[0]?.country ?? 'MY').toUpperCase();
}

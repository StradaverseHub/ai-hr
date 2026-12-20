/**
 * Board b8b9972e — what the Borang SIP 2 and SIP 2A screens and PDF routes do, in one place PER FORM.
 *
 * Two forms, two catalog ids, two loaders that never cross: `loadSip2` asks `reportPreview` for `my.sip-2` and builds
 * the form with `sip2From`; `loadSip2a` asks for `my.sip-2a` and builds it with `sip2aFrom`. This file holds only the
 * gate they share — the shape of the address and the admin's scope — so a URL that names another company's id is
 * answered the same way for both.
 *
 * REFUSALS: not-found (a malformed company id or month, a company outside this admin's scope — `scopedAdmin`, never
 * `isAdmin` — or a jurisdiction without the form: ONE answer, so the URL enumerates nothing), no-access (a company
 * in the context only because the admin works there, not one they administer: the read says so) and not-ready (No. Kod
 * Majikan or the company's name is missing: the screen says which, and the download is refused). A person with a
 * blank box does NOT hold the form: SIP 2 / 2A are completed by hand where the records are silent, so the screen
 * names them and the box prints empty.
 *
 * NO PACK IMPORT (ADR-0080 D1): through `reportPreview`.
 */
import { reportPreview } from '@/core/reporting';
import { scopedAdmin } from '@/lib/scope';
import { missingSip2Header, sip2From, type Sip2Form } from '@/lib/sip-2';
import { missingSip2aHeader, sip2aFrom, type Sip2aForm } from '@/lib/sip-2a';

export const SIP_2_REPORT_ID = 'my.sip-2';
export const SIP_2A_REPORT_ID = 'my.sip-2a';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

export type SipGap = { employmentId: string; name: string; missing: string[] };

export type SipRegistrationLoad<F> =
  | { ok: false; reason: 'not-found' }
  /** Not an administrator of this company (the read's `app.is_admin_for`): the screen goes to the criteria step. */
  | { ok: false; reason: 'no-access' }
  | { ok: false; reason: 'not-ready'; headerMissing: string[] }
  | { ok: true; form: F; headerMissing: string[]; gaps: SipGap[]; notes: string[] };

async function load<F>(
  reportId: string,
  p: { companyId: string; periodKey: string; includeIncomplete?: boolean },
  build: (r: { header: Record<string, unknown> | undefined; rows: readonly Record<string, unknown>[] }) => F,
  missingHeader: (h: Record<string, unknown> | undefined) => string[],
): Promise<SipRegistrationLoad<F>> {
  if (!UUID.test(p.companyId) || !PERIOD.test(p.periodKey)) return { ok: false, reason: 'not-found' };
  const { s, scopeIds } = await scopedAdmin();
  if (!scopeIds.includes(p.companyId)) return { ok: false, reason: 'not-found' };
  let result;
  try {
    result = await reportPreview(s, { companyId: p.companyId, reportId, periodKey: p.periodKey });
  } catch {
    return { ok: false, reason: 'not-found' };
  }
  if (!result.meta.hasBatch) return { ok: false, reason: 'no-access' };
  const headerMissing = missingHeader(result.meta.formHeader);
  if (headerMissing.length > 0 && !p.includeIncomplete) return { ok: false, reason: 'not-ready', headerMissing };
  return {
    ok: true,
    form: build({ header: result.meta.formHeader, rows: result.rows }),
    headerMissing,
    gaps: result.readiness.map((r) => ({ employmentId: r.employmentId, name: r.name, missing: r.missing })),
    notes: result.meta.notes ?? [],
  };
}

export function loadSip2(p: { companyId: string; periodKey: string; includeIncomplete?: boolean }): Promise<SipRegistrationLoad<Sip2Form>> {
  return load(SIP_2_REPORT_ID, p, sip2From, missingSip2Header);
}

export function loadSip2a(p: { companyId: string; periodKey: string; includeIncomplete?: boolean }): Promise<SipRegistrationLoad<Sip2aForm>> {
  return load(SIP_2A_REPORT_ID, p, sip2aFrom, missingSip2aHeader);
}

/** The document query: company and month. One spelling for the frame, the download and the listing. */
export function sipRegistrationQuery(p: { companyId: string; periodKey: string }): string {
  return new URLSearchParams({ companyId: p.companyId, periodKey: p.periodKey }).toString();
}

/** A person's record in People — where a date of birth, gender, race, identity number or position is fixed. */
export const personRecordHref = (employmentId: string) => `/admin/personnel/${encodeURIComponent(employmentId)}`;

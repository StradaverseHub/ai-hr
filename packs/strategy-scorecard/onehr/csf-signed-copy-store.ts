// OneHR CSF port: opening a signed copy, the PDF a signer gets of what they signed. Copies are kept by migration 19830, which also decides who opens which.
// Source: OneHR, source_module_commit_mail (the stored copies), source_module_commit_routes (the signed pack's download).
import { sql } from "drizzle-orm";
import { withTenant, type SessionContext } from "../../../db/client";
import { todayInKualaLumpur } from "../../../lib/hr-date";
import type { SignScope } from "./csf-signing-store";

/** This person's own signed copy, asked of the database each time; null when there is none for them, whatever the reason. Each opening is on record. */
export const openSignedCopy = (session: SessionContext, at: SignScope): Promise<{ name: string; content: Uint8Array } | null> => withTenant(session, async (tx) => {
  const [row] = [...await tx.execute<{ name: string; signed_on: string | null; content: Uint8Array }>(sql`SELECT name, signed_on, content
    FROM app.onehr_csf_copy_open(${at.groupId}::uuid, ${at.companyId}::uuid, ${at.fy}::integer)`)];
  if (!row) return null;
  // letters, digits and plain marks only, so the name is safe in a header
  const plain = row.name.replace(/[^A-Za-z0-9 ._()&-]+/g, "").trim(), whose = /[A-Za-z0-9]/.test(plain) ? plain : "signed pack";
  return { name: `FY${at.fy} Budget and CSF Plan for ${whose}_${row.signed_on ?? todayInKualaLumpur()}.pdf`, content: new Uint8Array(row.content) };
});

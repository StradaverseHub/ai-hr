// OneHR CSF port: a signed copy, the PDF a signer gets of what they signed: made after a signature, opened by its signer, drawn there and then when none
// is stored. Migrations 19830 and 20029 keep the copies and decide who opens which; the document's own gatherers ask who may read it as well.
// Source: OneHR, source_module_commit_mail (the stored copies), source_module_commit_routes (the signed pack's download).
import { sql } from "drizzle-orm";
import { withTenant, type SessionContext } from "../../../db/client";
import { todayInKualaLumpur } from "../../../lib/hr-date";
import { groupPagesPdf } from "./csf-pdf-group";
import { unitPagesPdf } from "./csf-pdf-unit";
import type { SignScope } from "./csf-signing-store";
import { gatherGroupDoc, gatherUnitDoc } from "./csf-unit-doc";

async function draw(session: SessionContext, at: SignScope): Promise<Uint8Array | null> {
  if (at.companyId) {
    const doc = await gatherUnitDoc(session, { groupId: at.groupId, companyId: at.companyId, fy: at.fy });
    return doc && await unitPagesPdf(doc);
  }
  const doc = await gatherGroupDoc(session, at);
  return doc && await groupPagesPdf(doc);
}

// letters, digits and plain marks only, so the name is safe in a header
const fileName = (fy: number, name: string, signedOn: string | null): string => {
  const plain = name.replace(/[^A-Za-z0-9 ._()&-]+/g, "").trim(), whose = /[A-Za-z0-9]/.test(plain) ? plain : "signed pack";
  return `FY${fy} Budget and CSF Plan for ${whose}_${signedOn ?? todayInKualaLumpur()}.pdf`;
};

/** This person's own signed copy, asked of the database each time: the stored one, else drawn now (never stored from here).
 * Null when there is none for them, whatever the reason. Each opening is on record, a drawn one only once its document is made. */
export async function openSignedCopy(session: SessionContext, at: SignScope): Promise<{ name: string; content: Uint8Array } | null> {
  const stored = await withTenant(session, async (tx) => [...await tx.execute<{ name: string; signed_on: string | null; content: Uint8Array }>(sql`SELECT name, signed_on, content
    FROM app.onehr_csf_copy_open(${at.groupId}::uuid, ${at.companyId}::uuid, ${at.fy}::integer)`)][0]);
  if (stored) return { name: fileName(at.fy, stored.name, stored.signed_on), content: new Uint8Array(stored.content) };
  const asked = await withTenant(session, async (tx) => [...await tx.execute<{ name: string; signed_on: string | null }>(sql`SELECT name, signed_on
    FROM app.onehr_csf_copy_asked(${at.groupId}::uuid, ${at.companyId}::uuid, ${at.fy}::integer)`)][0]);
  const content = asked ? await draw(session, at) : null;
  if (!asked || !content) return null;
  const kept = await withTenant(session, async (tx) => [...await tx.execute<{ ok: boolean }>(sql`SELECT
    app.onehr_csf_copy_drawn(${at.groupId}::uuid, ${at.companyId}::uuid, ${at.fy}::integer) AS ok`)][0]);
  return kept?.ok ? { name: fileName(at.fy, asked.name, asked.signed_on), content } : null;
}

// A failed query's own message carries its values, so only the database's error code, or the kind of error, is logged.
const failure = (error: unknown): string => {
  for (let e = error, n = 0; e instanceof Error && n < 4; e = e.cause, n++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return error instanceof Error ? error.name : "unknown";
};

/** After a signature: store every copy the finished chain still owes, each document drawn once. The signature is already in, so a copy that
 * cannot be found, drawn or stored is logged and left; it is drawn when asked for. Drawn in the signer's own session: what they may not read stays owed. */
export async function makeSignedCopies(session: SessionContext, groupId: string, fy: number): Promise<void> {
  let owed: Array<{ company_id: string | null; role: string; began: string }>;
  try {
    owed = await withTenant(session, async (tx) => [...await tx.execute<{ company_id: string | null; role: string; began: string }>(sql`SELECT company_id, role, clock_timestamp()::text AS began
      FROM app.onehr_csf_copies_missing(${groupId}::uuid, ${fy}::integer)`)]);
  } catch (error) {
    console.error("The signed copies owed were not read.", failure(error));
    return;
  }
  const drawn = new Map<string | null, Promise<Uint8Array | null>>();
  for (const due of owed) {
    try {
      let bytes = drawn.get(due.company_id);
      if (!bytes) drawn.set(due.company_id, bytes = draw(session, { groupId, companyId: due.company_id, fy }));
      const pdf = await bytes;
      if (pdf) await withTenant(session, (tx) => tx.execute(sql`SELECT app.onehr_csf_copy_put(${groupId}::uuid, ${due.company_id}::uuid, ${fy}::integer, ${due.role}, ${due.began}::timestamptz, ${Buffer.from(pdf)})`));
    } catch (error) {
      console.error("A signed copy was not made.", failure(error));
    }
  }
}

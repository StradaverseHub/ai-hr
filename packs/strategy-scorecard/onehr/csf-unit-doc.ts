// OneHR CSF port: gathers a unit's signing document from the database, for csf-pdf-unit.ts to draw. Nothing is stored and no page calls it yet.
// Source: source_module_commit_pdf `unit_doc_parts`, `_unit_slots`, `_bu_slots`, `_slot_item`, `_bm_agreed_rows`, `ring_title`, `short_unit`, `cosign_label`;
// source_module_commit `bu_board_label`.
// Every piece comes through the read that already guards it: the plan's lines, the agrees, the signatures and their pictures under their row rules, a Budget
// through app.onehr_csf_budget_lines, the names and the freeze's open items through app.onehr_csf_unit_doc (migration 19831). A piece the reader may not have
// is not in the document, and whoever may not read the unit's pack gets no document.
// Not here: a branch manager's own copy (their read of the signing holds their branch only) and the unit library's short names.
import { sql } from "drizzle-orm";
import { withTenant, type SessionContext, type Tx } from "../../../db/client";
import { isSuperSession } from "../../performance/onehr/role-admin-service";
import { properName } from "../../performance/onehr/source-guards";
import { readLines } from "./csf-budget-lines-store";
import { openSinceFreeze, type FrozenData } from "./csf-frozen-gaps";
import { agreedRows, mytStamp, type AgreedRow, type SignerBox, type UnitDoc } from "./csf-pdf-unit";
import { printedPlan, type ActionRow, type FactorRow, type KpiRow, type PlanRows } from "./csf-plan-print";
import { activeSign, cosignerBlocked, cosignerMembers, noGceoSlot, NOT_RECORDED, planBuStep, planCompanyOf, ROLE_LABEL, ROLES, ticksOf, unitBuSigners, unitPlan } from "./csf-signing";
import { screenStore } from "./csf-signing-page";
import { bmCard, bmRows, mayReadSignedPack, mytDay, readAll, type ReadStore, type ReadWorld } from "./csf-signing-read";
import { readWorld, signaturePicture, storeOf } from "./csf-signing-store";

const NOT_YET = "Not yet", MID = "·";

/** The live lines of one plan, under the plan's own row rules, in the plan's order. */
async function planRows(tx: Tx, plan: number, fy: number): Promise<PlanRows> {
  const factors = [...await tx.execute<FactorRow & Record<string, unknown>>(sql`SELECT id, number, name, definition, weight::text AS weight, owner_person_id AS owner,
      co_owner_person_id AS co_owner, group_std_fy, sort
    FROM public.onehr_csf_factor WHERE plan_id = ${plan} AND archived_at IS NULL ORDER BY sort, number`)];
  const kpis = [...await tx.execute<KpiRow & Record<string, unknown>>(sql`SELECT k.id, k.factor_id AS factor, k.number, k.name, k.unit, k.direction, k.is_gate, k.baseline::text AS baseline,
      k.threshold::text AS threshold, k.target::text AS target, k.stretch::text AS stretch, k.weight::text AS weight, k.owner_person_id AS owner, k.owner_role_text AS owner_role,
      k.frequency, k.ytd_basis, k.parts_kind, k.due_on::text AS due_on, k.group_std_ord, k.group_unit_own, k.group_unit_weight::text AS group_unit_weight, k.sort,
      (SELECT jsonb_agg(m.plan_month::text ORDER BY n) FROM generate_series(1, 12) n LEFT JOIN public.onehr_csf_kpi_month m ON m.kpi_id = k.id AND m.month = n) AS months
    FROM public.onehr_csf_kpi k WHERE k.plan_id = ${plan} AND k.archived_at IS NULL AND k.parent_kpi_id IS NULL ORDER BY k.sort, k.number COLLATE "C"`)];
  const actions = [...await tx.execute<ActionRow & Record<string, unknown>>(sql`SELECT id, factor_id AS factor, kpi_id AS kpi, number, name, what_changes, evidence_of_done AS done, target_text,
      start_on::text AS start, end_on::text AS "end", owner_person_id AS owner, sort
    FROM public.onehr_csf_action WHERE plan_id = ${plan} AND archived_at IS NULL ORDER BY sort, id`)];
  return { fy, factors, kpis, actions };
}

// ---- the boxes ----
const BOARD_SHORT: ReadonlyArray<readonly [string, string]> = [
  ["ASSISTANT GENERAL MANAGER", "AGM"], ["CHIEF EXECUTIVE OFFICER", "BU CEO"], ["CHIEF OPERATING OFFICER", "BU COO"], ["EXECUTIVE DIRECTOR", "ED"],
  ["MANAGING DIRECTOR", "MD"], ["GENERAL MANAGER", "GM"], ["DIRECTOR", "Director"],
]; // longest first
/** bu_board_label: a BU CEO's box label from the base of their job title; "BU CEO" for a title not on the list. */
export function buBoardLabel(title: string | null): string {
  const t = (title ?? "").replace(/[\u2013\u2014]/g, "-").replace(/\s+/g, " ").trim().toUpperCase();
  const base = t.split(/\s*[,(&/]\s*|\s*-\s*/)[0].trim().replace(/^ACTING\s+/, "");
  return BOARD_SHORT.find(([k]) => base === k || base.startsWith(`${k} `))?.[1] ?? ROLE_LABEL.bu;
}
/** Whole words off the end until it fits. */
function fewerWords(text: string, limit: number): string {
  const words = text.trim().split(/\s+/);
  while (words.length > 1 && words.join(" ").length > limit) words.pop();
  return words.join(" ");
}
const ringTitle = (t: string, limit: number): string => { const out = fewerWords(t, limit).replace(/[ ,;:&-]+$/, ""); return out.length <= limit ? out : ROLE_LABEL.bu; };
const shortUnit = (name: string, limit: number): string => (name.length <= limit ? name : fewerWords(name, limit).slice(0, limit).trim());

interface Facts { s: ReadStore; rw: ReadWorld; bg: string; unit: string; nameOf: (uid: number) => string; pictureOf: (id: number) => Promise<Uint8Array | null> }

/** One box: nothing agreed, agreed and not signed, or signed, by whom and on which day. `blind`: a co-signer with a plan of its own shows nothing here. */
async function slot(f: Facts, role: string, company: string, blind: boolean): Promise<SignerBox> {
  const tick = blind ? undefined : ticksOf(f.s, f.bg, f.rw.w, company, role).csf, sign = blind ? null : activeSign(f.rw.w, company, role, { unit: f.unit });
  const who = (sign ?? tick)?.userId ?? (role === "bu" ? f.s.holderOf(f.bg, company)?.id : undefined);
  const label = role === "bu" ? buBoardLabel(who === undefined ? null : f.s.jobTitle(who)) : ROLE_LABEL[role];
  if (role === "gceo" && noGceoSlot(f.s, f.bg, f.rw.w, f.unit)) return { role: label, sub: "No BG CEO seated", signed: false, picture: null };
  if (sign === null) return { role: label, sub: tick ? "Not yet signed" : NOT_YET, signed: false, picture: null };
  const picture = sign.signatureId === null ? null : await f.pictureOf(sign.signatureId);
  return { role: label, sub: `${f.nameOf(sign.userId)} ${MID} ${mytDay(sign.signedAt)}`, signed: true, picture };
}

async function boxesOf(f: Facts): Promise<SignerBox[]> {
  const { s, rw: { w }, bg, unit } = f, plan = unitPlan(w, unit), out: SignerBox[] = [];
  for (const role of ROLES) {
    if (role !== "bu") { out.push(await slot(f, role, "", false)); continue; }
    if (plan === null || !planBuStep(s, bg, w, plan)) continue;
    const members = cosignerMembers(w, unit);
    if (members.length === 0) { out.push(await slot(f, role, unit, false)); continue; }
    // a plan one member signs is named by its own unit; with two or more, each box is named by its member
    const signing = members.filter((m) => m !== unit && planCompanyOf(w, m) === unit).length;
    for (const [m] of unitBuSigners(s, bg, w, plan)) {
      const blind = cosignerBlocked(w, plan, m), box = await slot(f, role, m, blind);
      const named = blind || m === unit || signing >= 2 ? m : unit;
      out.push({ ...box, role: `${ringTitle(box.role, 18)} ${MID} ${shortUnit(named, 16)}` });
    }
  }
  return out;
}

/** _bm_agreed_rows: each named branch's agree and signature in the stored words; null for a unit without branch managers. */
async function branchRows(tx: Tx, f: Facts, groupId: string, fy: number): Promise<AgreedRow[] | null> {
  const card = bmCard(f.s, f.bg, f.unit, fy, f.rw);
  if (card === null) return null;
  const got = bmRows(f.rw.bw, card.company);
  const stored = new Map([...await tx.execute<{ id: number; agree: string; at: string; words: string | null; signed: string | null }>(sql`SELECT id, wording AS agree,
      to_char(agreed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') AS at, signed_wording AS words, to_char(signed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') AS signed
    FROM public.onehr_csf_branch_commit WHERE group_id = ${groupId}::uuid AND fy = ${fy} AND cleared_at IS NULL`)].map((r) => [r.id, r] as const));
  return card.branches.flatMap((b): AgreedRow[] => {
    const at = { key: `bm:${b.code}`, role: `${ROLE_LABEL.bm}, ${b.name}` }, r = got[b.code], row = r && stored.get(r.id);
    if (!r || !row) return b.named ? [{ ...at, who: "", what: "", words: NOT_YET, when: "" }] : [];
    const by = { ...at, uid: r.userId, who: f.nameOf(r.userId) };
    return [{ ...by, what: "Agreed the Budget and CSF Plan", words: row.agree.trim() || NOT_RECORDED, when: mytStamp(row.at) },
      ...(row.signed ? [{ ...by, what: "Signed", words: row.words?.trim() || NOT_RECORDED, when: mytStamp(row.signed) }] : [])];
  });
}

interface DocRow extends Record<string, unknown> { people: Array<{ id: number; name: string; title: string | null }>; gaps: Array<[string, string]>; facts: FrozenData | null }

/** A unit's signing document as it stands now, for whoever reads that unit's pack: the super admin, its BU CEO and co-signers, the BG CEO, the Group approver.
 * A co-signing company gives the document of the unit it signs with. null for anyone else, and for a unit with no plan.
 * A branch manager reads a narrower copy (their own rows only), so gets none here: app.onehr_csf_unit_doc is the last word on that. */
export const gatherUnitDoc = (session: SessionContext, at: { groupId: string; companyId: string; fy: number }): Promise<UnitDoc | null> => withTenant(session, async (tx) => {
  const { groupId, fy } = at, d = await readWorld(tx, groupId, fy);
  if (d === null || d.own) return null;
  const { store: base, me } = storeOf(d), asked = d.units.find((u) => u.id === at.companyId)?.name;
  if (asked === undefined) return null;
  const titles = new Map<number, string | null>(), names = new Map<number, string>();
  const s: ReadStore = { ...await screenStore(tx, base, groupId, fy, (uid) => titles.get(uid) ?? null), planExists: () => d.plans.length > 0 };
  const bg = d.group, rw = readAll(s, bg, fy), unit = planCompanyOf(rw.w, asked) ?? asked, plan = unitPlan(rw.w, unit), unitId = d.units.find((u) => u.name === unit)?.id;
  if (plan === null || unitId === undefined || !(isSuperSession(session) || mayReadSignedPack(s, me, bg, fy, unit))) return null;
  const doc = [...await tx.execute<DocRow>(sql`SELECT people, gaps, facts FROM app.onehr_csf_unit_doc(${plan.id}::integer)`)][0];
  if (!doc) return null;
  for (const p of doc.people) { titles.set(p.id, p.title); names.set(p.id, String(properName(p.name))); }
  const nameOf = (uid: number): string => names.get(uid) ?? "";
  const f: Facts = { s, rw, bg, unit, nameOf, pictureOf: (id) => signaturePicture(tx, id) };
  const linesOf = async (companyId: string) => (await readLines(tx, { groupId, companyId, fy }))?.lines ?? null;
  const members: UnitDoc["members"] = [];
  for (const m of cosignerMembers(rw.w, unit)) {
    const id = d.units.find((u) => u.name === m)?.id;
    const budget = m !== unit && id !== undefined && planCompanyOf(rw.w, m) === unit ? await linesOf(id) : null;
    if (budget !== null) members.push({ unit: m, budget });
  }
  return {
    fy, group: bg, unit, budget: await linesOf(unitId), members, csfs: printedPlan(await planRows(tx, plan.id, fy), nameOf),
    agreed: agreedRows(s, rw, bg, unit, fy, nameOf, await branchRows(tx, f, groupId, fy)), boxes: await boxesOf(f), openGaps: openSinceFreeze(doc.gaps, doc.facts),
  };
});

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
import type { GroupDoc, GroupUnit } from "./csf-pdf-group";
import type { Stamp } from "./csf-pdf-stamp";
import { printedPlan, type ActionRow, type FactorRow, type KpiRow, type PlanRows } from "./csf-plan-print";
import { activeSign, cosignerBlocked, cosignerMembers, groupBuStep, isBgceoOf, noGceoSlot, NOT_RECORDED, planBuStep, planCompanyOf, ROLE_LABEL, ROLES, ticksOf, unitBuSigners, unitPlan, unitsOf } from "./csf-signing";
import { screenStore } from "./csf-signing-page";
import { bmCard, bmRows, bmScopeOf, mayReadSignedPack, mytDay, readAll, signerTitle, type ReadStore, type ReadWorld } from "./csf-signing-read";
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

interface Facts {
  fy: number; s: ReadStore; rw: ReadWorld; bg: string; unit: string; nameOf: (uid: number) => string; pictureOf: (id: number) => Promise<Uint8Array | null> }

/** One box: nothing agreed, agreed and not signed, or signed, by whom and on which day. `blind`: a co-signer with a plan of its own shows nothing here. */
async function slot(f: Facts, role: string, company: string, blind: boolean): Promise<SignerBox> {
  const tick = blind ? undefined : ticksOf(f.s, f.bg, f.rw.w, company, role).csf, sign = blind ? null : activeSign(f.rw.w, company, role, { unit: f.unit });
  const who = (sign ?? tick)?.userId ?? (role === "bu" ? f.s.holderOf(f.bg, company)?.id : undefined);
  const label = role === "bu" ? buBoardLabel(who === undefined ? null : f.s.jobTitle(who)) : ROLE_LABEL[role];
  if (role === "gceo" && noGceoSlot(f.s, f.bg, f.rw.w, f.unit)) return { role: label, sub: "No BG CEO seated", signed: false, picture: null };
  if (sign === null) return { role: label, sub: tick ? "Not yet signed" : NOT_YET, signed: false, picture: null };
  const picture = sign.signatureId === null ? null : await f.pictureOf(sign.signatureId);
  const line = role === "bu" ? `${ringTitle(label, 18)} ${MID} ${shortUnit(company, 16)}` : role === "gceo" ? `${label} ${MID} ${shortUnit(f.bg, 24)}` : label;
  return { role: label, sub: `${f.nameOf(sign.userId)} ${MID} ${mytDay(sign.signedAt)}`, signed: true, picture, stamp: { name: f.nameOf(sign.userId), line, fy: f.fy, signed: true } };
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

type Lines = UnitDoc["budget"];
interface Open extends Omit<Facts, "unit"> { d: NonNullable<Awaited<ReturnType<typeof readWorld>>>; me: ReturnType<typeof storeOf>["me"]; idOf(name: string): string | undefined; linesOf(companyId: string | null): Promise<Lines>; planDoc(planId: number): Promise<DocRow | null> }

/** One group's signing as a document reads it; names and job titles come in with each plan's own read. null for anyone whose read is their own rows only. */
async function opening(tx: Tx, groupId: string, fy: number): Promise<Open | null> {
  const d = await readWorld(tx, groupId, fy);
  if (d === null || d.own) return null;
  const { store: base, me } = storeOf(d);
  const titles = new Map<number, string | null>(), names = new Map<number, string>();
  const s: ReadStore = { ...await screenStore(tx, base, groupId, fy, (uid) => titles.get(uid) ?? null), planExists: () => d.plans.length > 0 };
  return {
    fy, d, me, s, rw: readAll(s, d.group, fy), bg: d.group, nameOf: (uid) => names.get(uid) ?? "", pictureOf: (id) => signaturePicture(tx, id),
    idOf: (name) => d.units.find((u) => u.name === name)?.id,
    linesOf: async (companyId) => (await readLines(tx, { groupId, companyId: companyId as string, fy }))?.lines ?? null,
    planDoc: async (planId) => {
      const doc = [...await tx.execute<DocRow>(sql`SELECT people, gaps, facts FROM app.onehr_csf_unit_doc(${planId}::integer)`)][0];
      for (const p of doc?.people ?? []) { titles.set(p.id, p.title); names.set(p.id, String(properName(p.name))); }
      return doc ?? null;
    },
  };
}

/** The co-signing members whose own Budget is a page of this unit's plan. */
async function memberBudgets(o: Open, unit: string): Promise<UnitDoc["members"]> {
  const out: UnitDoc["members"] = [];
  for (const m of cosignerMembers(o.rw.w, unit)) {
    const id = o.idOf(m), budget = m !== unit && id !== undefined && planCompanyOf(o.rw.w, m) === unit ? await o.linesOf(id) : null;
    if (budget !== null) out.push({ unit: m, budget });
  }
  return out;
}

/** A unit's signing document as it stands now, for whoever reads that unit's pack: the super admin, its BU CEO and co-signers, the BG CEO, the Group approver.
 * A co-signing company gives the document of the unit it signs with. null for anyone else, and for a unit with no plan.
 * A branch manager reads a narrower copy (their own rows only), so gets none here: app.onehr_csf_unit_doc is the last word on that. */
/** A branch manager with no seat over the unit may not have the whole plan drawn; their own rows' copy is not built. */
function onlyBranch(session: SessionContext, o: Open, unit: string): boolean {
  const { s, me, bg, fy, rw } = o;
  if (isSuperSession(session) || !me || bmScopeOf(s, me, fy, false)?.[1] !== unit) return false;
  return !(isBgceoOf(me, bg) || s.chairId() === me.id || [...s.buceoSeats(me.id)].some(([sb, sc]) => sb === bg && (sc === unit || planCompanyOf(rw.w, sc) === unit)));
}

export const gatherUnitDoc = (session: SessionContext, at: { groupId: string; companyId: string; fy: number }): Promise<UnitDoc | null> => withTenant(session, async (tx) => {
  const { groupId, fy } = at, o = await opening(tx, groupId, fy);
  if (o === null) return null;
  const { s, rw, bg, nameOf } = o, asked = o.d.units.find((u) => u.id === at.companyId)?.name;
  if (asked === undefined) return null;
  const unit = planCompanyOf(rw.w, asked) ?? asked, plan = unitPlan(rw.w, unit), unitId = o.idOf(unit);
  if (plan === null || unitId === undefined || !(isSuperSession(session) || mayReadSignedPack(s, o.me, bg, fy, unit)) || onlyBranch(session, o, unit)) return null;
  const doc = await o.planDoc(plan.id);
  if (!doc) return null;
  const f: Facts = { ...o, unit };
  return {
    fy, group: bg, unit, budget: await o.linesOf(unitId), members: await memberBudgets(o, unit), csfs: printedPlan(await planRows(tx, plan.id, fy), nameOf),
    agreed: agreedRows(s, rw, bg, unit, fy, nameOf, await branchRows(tx, f, groupId, fy)), boxes: await boxesOf(f), openGaps: openSinceFreeze(doc.gaps, doc.facts),
  };
});

/** The group's signing document, for whoever reads the whole of it: the super admin, the BG CEO, the Group approver. null for anyone else, and with no plan. */
export const gatherGroupDoc = (session: SessionContext, at: { groupId: string; fy: number }): Promise<GroupDoc | null> => withTenant(session, async (tx) => {
  const { groupId, fy } = at, o = await opening(tx, groupId, fy);
  if (o === null) return null;
  const { s, rw, bg, nameOf } = o, plans = unitsOf(rw.w);
  if (!plans.length || !(isSuperSession(session) || mayReadSignedPack(s, o.me, bg, fy, ""))) return null;
  const docs: DocRow[] = [];
  for (const p of plans) { const doc = await o.planDoc(p.id); if (!doc) return null; docs.push(doc); }
  const units: GroupUnit[] = [], signed: Array<{ at: string; row: AgreedRow }> = [], unsigned: AgreedRow[] = [], openGaps: GroupDoc["openGaps"] = [];
  let last = "";
  const stamps: Stamp[] = [];
  for (const [i, plan] of plans.entries()) {
    const unit = plan.company, f: Facts = { ...o, unit }, facts: GroupUnit["seats"] = [], step = planBuStep(s, bg, rw.w, plan);
    for (const [m] of step ? unitBuSigners(s, bg, rw.w, plan) : []) {
      const sign = cosignerBlocked(rw.w, plan, m) ? null : activeSign(rw.w, m, "bu"), who = sign?.userId ?? s.holderOf(bg, m)?.id;
      facts.push([signerTitle(s, "bu", who ?? null), (who === undefined ? "" : nameOf(who)) || "–"]);
      const row = { key: `bu:${m}`, uid: sign?.userId, role: `${buBoardLabel(who === undefined ? null : s.jobTitle(who))}, ${m}` };
      stamps.push({ name: sign === null ? shortUnit(m, 16) : nameOf(sign.userId), line: `${ringTitle(row.role.split(",")[0], 18)} ${MID} ${shortUnit(m, 16)}`, fy, signed: sign !== null });
      if (sign === null) { unsigned.push({ ...row, who: "", what: "", words: NOT_YET, when: "" }); continue; }
      last = (sign.signedAt ?? "") > last ? sign.signedAt ?? "" : last;
      signed.push({ at: sign.signedAt ?? "", row: { ...row, who: nameOf(sign.userId), what: "Signed", words: sign.signedWording?.trim() || NOT_RECORDED, when: mytStamp(sign.signedAt) } });
    }
    const boxes = await boxesOf(f), bu = boxes.length - 2;
    units.push({
      unit, short: shortUnit(unit, 16), budget: await o.linesOf(o.idOf(unit) ?? null), members: await memberBudgets(o, unit),
      csfs: printedPlan(await planRows(tx, plan.id, fy), nameOf), seats: facts, boxes: boxes.map((b, k) => (k < bu && !b.signed ? { ...b, sub: "Not signed" } : b)),
    });
    openGaps.push(...openSinceFreeze(docs[i].gaps, docs[i].facts).map((g) => ({ unit, ...g })));
  }
  const group: Facts = { ...o, unit: "" }, lone = units.length === 1 ? units[0] : null;
  const bu: SignerBox[] = !groupBuStep(s, bg, rw.w) ? [] : lone ? (await boxesOf({ ...o, unit: lone.unit })).slice(0, -2)
    : [{ role: "BU CEOs", sub: `${signed.length}/${stamps.length} signed${last ? ` ${MID} ${mytDay(last)}` : ""}`, signed: false, picture: null, stamps }];
  signed.sort((a, b) => a.at.localeCompare(b.at));
  return {
    fy, group: bg, units, openGaps,
    budget: await o.linesOf(null) ?? lone?.budget ?? null,
    agreed: [...signed.map((x) => x.row), ...unsigned, ...agreedRows(s, rw, bg, "", fy, nameOf, [])],
    boxes: [...bu, await slot(group, "gceo", "", false), await slot(group, "ec", "", false)],
  };
});

/**
 * The link to OneHR's people, load side: what OneHR adds to ai-hr's staff records (head of department, BU CEO,
 * BG CEO, Group Chief groups). Pure: `people-link-load.ts` reads both sides and writes what this plans.
 *
 * Rules:
 *  - A person is matched on the exact, case-sensitive Employee ID, never by name, job, grade or a prefix.
 *  - An ID that is unknown, on two employments, or close to another only by case is HELD: listed with its
 *    reason, nothing written for it, and nothing already in ai-hr for it is changed.
 *  - Only what this load made (source 'import') is ever replaced or ended. What an ai-hr administrator made is
 *    KEPT and listed.
 *  - Line managers come from ai-hr's HR master; differences are listed, never written.
 */

/** OneHR's side, codes and unit names only: never a name, an email or a remark. */
export interface OnehrPeople {
  people: { code: string; managerCode: string | null; hodCode: string | null }[];
  seats: { seatType: 'bu_ceo' | 'bg_ceo'; unit: string; holderCode: string }[];
  groups: { name: string; chiefCode: string | null; members: { code: string; segment: string | null }[] }[];
  /** Held by OneHR with no home in ai-hr yet, or not a member of staff: counted, never loaded. */
  notLoaded: { adminAccounts: number; buCalibrators: number; userRoles: number; demoAccounts: number; withoutId: number };
}

export interface LinkFacts {
  /** Live employments only. */
  employments: { id: string; personId: string; code: string | null; companyId: string }[];
  companies: { id: string; name: string; parentId: string | null }[];
  managers: { employmentId: string; managerId: string }[];
  /** Rows not ended whose end date is still ahead, so a future-dated one is here too. */
  hod: { subjectId: string; hodId: string; source: string; validFrom: string }[];
  seats: { seatType: string; companyId: string | null; groupId: string | null; holderId: string; source: string; validFrom: string }[];
  groups: { id: string; name: string }[];
  members: { id: string; groupId: string; employmentId: string; source: string; validFrom: string }[];
}

export type HeldReason =
  | 'not_in_ai_hr' | 'case_differs' | 'on_two_employments' | 'case_ambiguous' | 'unusable_id' | 'not_on_onehr_roster'
  | 'unit_not_matched' | 'unit_matches_two' | 'not_a_business_group' | 'group_name_differs'
  | 'own_head' | 'head_in_another_business_group' | 'later_change_scheduled' | 'in_a_group_made_in_ai_hr'
  | 'holder_has_a_seat_made_in_ai_hr' | 'locked_calibration_work';
export type LinkItem = 'person' | 'head_of_department' | 'bu_ceo' | 'bg_ceo' | 'group_chief' | 'group' | 'group_member';
/** `ref` is an Employee ID, a unit name or a group name. */
export interface Listed { item: LinkItem; ref: string; reason: HeldReason }
export interface Kept { item: LinkItem; ref: string }

export interface LinkPlan {
  matched: number;
  hodRows: { employeeCode: string; hod: string }[];
  seatRows: { seatType: 'bu_ceo' | 'bg_ceo' | 'group_chief'; anchor: string; holder: string }[];
  groupsToCreate: string[];
  membersToEnd: { id: string; code: string }[];
  membersToAdd: { group: string; employmentId: string; code: string; segment: string | null }[];
  held: Listed[];
  keptFromAiHr: Kept[];
  /** Employee IDs whose line manager in ai-hr is not OneHR's. */
  managerDifferences: string[];
  notLoaded: OnehrPeople['notLoaded'];
}

/** Removes a current value, as in ai-hr's leader import. */
const NONE = 'NONE';
const loose = (v: string) => v.trim().toLowerCase();
const group = <T>(rows: readonly T[], key: (r: T) => string | null): Map<string, T[]> => {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    if (k === null) continue;
    (out.get(k) ?? out.set(k, []).get(k)!).push(r);
  }
  return out;
};

export interface PlanOptions {
  today: string;
  /** OneHR unit name to ai-hr legal name, only where the two differ. */
  units?: Readonly<Record<string, string>>;
  /** Employee IDs whose head of department change locked calibration work refuses (found by ai-hr's preview). */
  locked?: ReadonlySet<string>;
}

export function planPeopleLink(source: OnehrPeople, facts: LinkFacts, opts: PlanOptions): LinkPlan {
  // An empty roster would end everything the load ever made.
  if (!source.people.length) throw Error('OneHR returned no people. Nothing is planned.');

  const employments = new Map(facts.employments.map((e) => [e.id, e]));
  const byExact = group(facts.employments, (e) => e.code);
  const byLoose = group(facts.employments, (e) => (e.code ? loose(e.code) : null));
  const roster = new Set(source.people.map((p) => p.code));

  const held: Listed[] = [], keptFromAiHr: Kept[] = [];
  const hold = (item: LinkItem, ref: string, reason: HeldReason) => { held.push({ item, ref, reason }); };
  const match = (code: string): { id: string } | { reason: HeldReason } => {
    if (!roster.has(code)) return { reason: 'not_on_onehr_roster' };
    // The writers trim and ignore case, and read NONE as "remove": such an ID cannot be written safely.
    if (code !== code.trim() || code.toUpperCase() === NONE) return { reason: 'unusable_id' };
    const exact = byExact.get(code) ?? [], near = byLoose.get(loose(code)) ?? [];
    if (exact.length > 1) return { reason: 'on_two_employments' };
    if (!exact.length) return { reason: near.length ? 'case_differs' : 'not_in_ai_hr' };
    return near.length > 1 ? { reason: 'case_ambiguous' } : { id: exact[0].id };
  };

  const idOfCode = new Map<string, string>();
  for (const p of source.people) {
    const m = match(p.code);
    if ('id' in m) idOfCode.set(p.code, m.id);
    else hold('person', p.code, m.reason);
  }
  const codeOfId = new Map([...idOfCode].map(([code, id]) => [id, code]));
  /** An ai-hr employment no OneHR ID points at, even loosely, is one OneHR no longer holds. */
  const rosterLoose = new Set([...roster].map(loose));
  const goneFromOnehr = (id: string) => { const c = employments.get(id)?.code; return !!c && !rosterLoose.has(loose(c)) && (byExact.get(c) ?? []).length === 1; };

  const companies = new Map(facts.companies.map((c) => [c.id, c]));
  const node = (companyId: string) => companies.get(companyId)?.parentId ?? companyId;

  // ---- Heads of department, and line managers compared ----------------------------------------------------------
  const hodRows: LinkPlan['hodRows'] = [];
  const hodOf = group(facts.hod, (h) => h.subjectId);
  const managerOf = group(facts.managers, (m) => m.employmentId);
  const managerDifferences: string[] = [];
  for (const p of source.people) {
    const id = idOfCode.get(p.code);
    if (!id) continue;
    const lines = (managerOf.get(id) ?? []).map((l) => l.managerId);
    const wantManager = p.managerCode === null ? null : idOfCode.get(p.managerCode) ?? undefined;
    if (wantManager === undefined || (wantManager === null ? lines.length : !lines.includes(wantManager))) managerDifferences.push(p.code);

    const rows = hodOf.get(id) ?? [];
    const current = rows.find((r) => r.validFrom <= opts.today);
    let want: string | null = null;
    if (p.hodCode !== null) {
      const m = idOfCode.get(p.hodCode);
      if (!m) { const why = match(p.hodCode); hold('head_of_department', p.code, 'reason' in why ? why.reason : 'not_in_ai_hr'); continue; }
      want = m;
    }
    if (rows.some((r) => r.validFrom > opts.today)) { if (want !== (current?.hodId ?? null)) hold('head_of_department', p.code, 'later_change_scheduled'); continue; }
    if ((current?.hodId ?? null) === want) continue;
    if (current && current.source !== 'import') { keptFromAiHr.push({ item: 'head_of_department', ref: p.code }); continue; }
    if (want) {
      const me = employments.get(id)!, head = employments.get(want)!;
      if (me.personId === head.personId) { hold('head_of_department', p.code, 'own_head'); continue; }
      if (node(me.companyId) !== node(head.companyId)) { hold('head_of_department', p.code, 'head_in_another_business_group'); continue; }
    }
    if (opts.locked?.has(p.code)) { hold('head_of_department', p.code, 'locked_calibration_work'); continue; }
    hodRows.push({ employeeCode: p.code, hod: want ? p.hodCode! : NONE });
  }
  for (const [subjectId, rows] of hodOf) {
    const current = rows.find((r) => r.validFrom <= opts.today);
    if (!current || current.source !== 'import' || !goneFromOnehr(subjectId)) continue;
    const code = employments.get(subjectId)!.code!;
    if (opts.locked?.has(code)) hold('head_of_department', code, 'locked_calibration_work');
    else hodRows.push({ employeeCode: code, hod: NONE });
  }

  // ---- Seats ----------------------------------------------------------------------------------------------------
  const seatRows: LinkPlan['seatRows'] = [];
  const companiesByName = group(facts.companies, (c) => c.name);
  const groupByName = new Map(facts.groups.map((g) => [g.name, g]));
  const liveSeats = facts.seats.filter((s) => s.validFrom <= opts.today);
  /** Anchors OneHR names, so they are not ended below, whether or not their holder could be matched. */
  const wanted = new Set<string>();

  const planSeat = (seatType: 'bu_ceo' | 'bg_ceo' | 'group_chief', anchorId: string | null, anchor: string, holderCode: string) => {
    const anchored = (s: LinkFacts['seats'][number]) => s.seatType === seatType && (s.companyId ?? s.groupId) === anchorId;
    const current = anchorId === null ? undefined : liveSeats.find(anchored);
    const holder = idOfCode.get(holderCode);
    if (!holder) { const why = match(holderCode); hold(seatType, anchor, 'reason' in why ? why.reason : 'not_in_ai_hr'); return; }
    if (anchorId !== null && facts.seats.some((s) => anchored(s) && s.validFrom > opts.today)) { hold(seatType, anchor, 'later_change_scheduled'); return; }
    if (current?.holderId === holder) return;
    if (current && current.source !== 'import') { keptFromAiHr.push({ item: seatType, ref: anchor }); return; }
    // Appointing a BG CEO ends their other group seat: never one an administrator made.
    if (seatType === 'bg_ceo' && liveSeats.some((s) => s.seatType === 'bg_ceo' && s.holderId === holder && s.source !== 'import')) {
      hold(seatType, anchor, 'holder_has_a_seat_made_in_ai_hr'); return;
    }
    seatRows.push({ seatType, anchor, holder: holderCode });
  };

  for (const s of source.seats) {
    const name = opts.units?.[s.unit] ?? s.unit;
    const found = companiesByName.get(name) ?? [];
    if (found.length !== 1) { hold(s.seatType, s.unit, found.length ? 'unit_matches_two' : 'unit_not_matched'); continue; }
    if (s.seatType === 'bg_ceo' && found[0].parentId) { hold(s.seatType, s.unit, 'not_a_business_group'); continue; }
    wanted.add(`${s.seatType}:${found[0].id}`);
    planSeat(s.seatType, found[0].id, found[0].name, s.holderCode);
  }

  // ---- Group Chief groups and members ---------------------------------------------------------------------------
  const groupsToCreate: string[] = [], membersToAdd: LinkPlan['membersToAdd'] = [], membersToEnd: LinkPlan['membersToEnd'] = [];
  const membersOf = group(facts.members, (m) => m.employmentId);
  const keep = new Set<string>();
  for (const g of source.groups) {
    const found = groupByName.get(g.name);
    if (!found && facts.groups.some((x) => loose(x.name) === loose(g.name))) {
      hold('group', g.name, 'group_name_differs');
      for (const m of g.members) keep.add(idOfCode.get(m.code) ?? '');
      continue;
    }
    if (!found) groupsToCreate.push(g.name);
    if (g.chiefCode !== null) {
      if (found) wanted.add(`group_chief:${found.id}`);
      planSeat('group_chief', found?.id ?? null, g.name, g.chiefCode);
    }
    for (const m of g.members) {
      const id = idOfCode.get(m.code);
      if (!id) { const why = match(m.code); hold('group_member', m.code, 'reason' in why ? why.reason : 'not_in_ai_hr'); continue; }
      keep.add(id);
      const rows = membersOf.get(id) ?? [];
      if (found && rows.some((r) => r.groupId === found.id)) continue;
      if (rows.some((r) => r.source !== 'import')) { hold('group_member', m.code, 'in_a_group_made_in_ai_hr'); continue; }
      for (const r of rows) membersToEnd.push({ id: r.id, code: m.code });
      membersToAdd.push({ group: g.name, employmentId: id, code: m.code, segment: m.segment });
    }
  }
  for (const m of facts.members) {
    if (m.source !== 'import' || keep.has(m.employmentId)) continue;
    const code = codeOfId.get(m.employmentId) ?? (goneFromOnehr(m.employmentId) ? employments.get(m.employmentId)!.code! : null);
    if (code !== null) membersToEnd.push({ id: m.id, code });
  }

  // ---- Seats the load made that OneHR no longer holds -----------------------------------------------------------
  // A unit name that matched no company could be any of them: end no seat of that kind until it is mapped.
  const unmatched = new Set<string>(held.filter((h) => h.reason === 'unit_not_matched' || h.reason === 'unit_matches_two' || h.reason === 'not_a_business_group').map((h) => h.item));
  for (const s of liveSeats) {
    const anchorId = s.companyId ?? s.groupId!;
    if (s.source !== 'import' || wanted.has(`${s.seatType}:${anchorId}`)) continue;
    const anchor = s.companyId ? companies.get(s.companyId)?.name : facts.groups.find((g) => g.id === s.groupId)?.name;
    if (!anchor || unmatched.has(s.seatType)) continue;
    seatRows.push({ seatType: s.seatType as 'bu_ceo' | 'bg_ceo' | 'group_chief', anchor, holder: NONE });
  }

  return {
    matched: idOfCode.size, hodRows, seatRows, groupsToCreate, membersToEnd, membersToAdd, held, keptFromAiHr,
    managerDifferences, notLoaded: source.notLoaded,
  };
}

/** Counts only, for the dry run: no Employee ID, unit or group name. */
export function linkCounts(p: LinkPlan): string {
  const by = (rows: readonly string[]) => [...group(rows, (r) => r)].map(([k, v]) => `${k} ${v.length}`).sort().join(', ') || 'none';
  return [
    `People matched: ${p.matched}`,
    `Head of department changes: ${p.hodRows.filter((r) => r.hod !== NONE).length}, removals: ${p.hodRows.filter((r) => r.hod === NONE).length}`,
    `Seat appointments: ${p.seatRows.filter((r) => r.holder !== NONE).length}, endings: ${p.seatRows.filter((r) => r.holder === NONE).length}`,
    `Groups to create: ${p.groupsToCreate.length}; members to add: ${p.membersToAdd.length}, to end: ${p.membersToEnd.length}`,
    `Held: ${by(p.held.map((h) => `${h.item}/${h.reason}`))}`,
    `Made in ai-hr and kept: ${by(p.keptFromAiHr.map((k) => k.item))}`,
    `Line manager differences (not written): ${p.managerDifferences.length}`,
    `Not loaded: admin accounts ${p.notLoaded.adminAccounts}, BU calibrators ${p.notLoaded.buCalibrators}, user roles ${p.notLoaded.userRoles}, `
    + `demo accounts ${p.notLoaded.demoAccounts}, without an Employee ID ${p.notLoaded.withoutId}`,
  ].join('\n');
}

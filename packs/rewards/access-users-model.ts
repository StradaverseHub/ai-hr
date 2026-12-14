/** Board 5785648f: who counts as a Reward Desk user. Pure; reads the one access read (rewardAccessAdministration):
 *  per-review seats (reward_member) and whole-group grants (reward_group_role_grant via app.reward_access_group_holders).
 *  A person counts once, whatever number of seats or roles they hold. A seat counts while it is eligible (not disabled);
 *  a whole-group grant counts while it is active and its holder is eligible. Revoked or inactive people do not count. */
export type AccessUserSeat = { userId: string; disabled: boolean };
export type AccessUserGrant = { userId: string; active: boolean; eligible: boolean; current?: boolean };
export function rewardActiveAccessUserIds(members: readonly AccessUserSeat[], wholeGroup: readonly AccessUserGrant[]): Set<string> {
  const ids = new Set<string>();
  for (const m of members) if (!m.disabled) ids.add(m.userId);
  // df0567ea: a dated grant counts only while it is current (active and within its dates on the HR date).
  for (const g of wholeGroup) if ((g.current ?? g.active) && g.eligible) ids.add(g.userId);
  return ids;
}
export const rewardActiveAccessUserCount = (members: readonly AccessUserSeat[], wholeGroup: readonly AccessUserGrant[]) =>
  rewardActiveAccessUserIds(members, wholeGroup).size;

/** Board b47378d2 — the Access Users table. Pure: builds the one user table, in route order with revoked people last,
 *  and the company / Business Unit coverage banner from the one access read and the scope read. */
export type ScopeGrantRow = {
  // 6b85f06a: 'hr_admin' is HR Admin (Rewards) for named companies (no cycle).
  id: string; userId: string; name: string | null; email: string | null; role: 'pbp' | 'payroll' | 'bg' | 'hr_admin';
  coversUserId: string | null; coversName: string | null; wholeGroup: boolean;
  companies: { id: string; name: string }[]; units: { id: string; name: string }[];
  validFrom: string; validTo: string | null; status: 'active' | 'inactive' | 'revoked'; revision: number; reason: string; eligible: boolean;
};
export type OrgSeatRow = { seat: 'bu' | 'bg'; scopeId: string; scopeName: string | null; name: string; email: string | null; employed: boolean; since: string; userId: string | null; logins: number;
  employmentId?: string | null };
export type BackfillConflict = { kind: 'several-people' | 'named-differently' | 'no-employment'; seat: 'bu' | 'bg'; scopeId: string; scopeName: string | null; people: { name: string; organisation?: boolean }[] };
export type RewardAccessScopeRows = { grants: ScopeGrantRow[]; org: OrgSeatRow[]; conflicts: BackfillConflict[] };
/** Board 6b85f06a: one Pending confirmation row of the one-time carry-over (app.reward_access_owner_state). */
export type CarryoverRow = { id: string; userId: string; name: string | null; email: string | null; sourceRole: 'super_admin' | 'hr_admin_group' | 'hr_admin_company';
  sourceCompanies: { id: string; name: string }[]; proposedWholeGroup: boolean; proposedCompanies: { id: string; name: string }[]; revision: number; eligible: boolean };
export type RewardAccessOwnerState = { allowed: boolean; canDecide: boolean; canReview: boolean; lastReview: { on: string; by: string | null } | null;
  carryover: CarryoverRow[]; companies: { id: string; name: string }[] };
/** The quarterly review: a reminder once 90 days have passed since the last one (or when the list was never reviewed). */
export const ACCESS_REVIEW_DAYS = 90;
export function accessReviewDue(lastReviewedOn: string | null, today: string): boolean {
  if (!lastReviewedOn) return true;
  const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${lastReviewedOn}T00:00:00Z`)) / 86_400_000;
  return days >= ACCESS_REVIEW_DAYS;
}

export type AccessUserRole = 'bu' | 'bg' | 'proxy_bg' | 'gr' | 'ctro' | 'hr_admin' | 'ec' | 'pbp' | 'payroll' | 'er_contact';
export type AccessUserStatus = 'active' | 'inactive' | 'revoked' | 'pending';
export type AccessUserNote = 'orgRoute' | 'left' | 'noLogin' | 'severalLogins' | 'oldSetup' | 'oldSetupGrant' | 'notYet' | 'ended';
export type AccessUserRow = {
  key: string; userId: string | null; name: string; email: string | null; role: AccessUserRole;
  source: 'org' | 'grant' | 'group' | 'seat' | 'setup' | 'pending';
  wholeGroup: boolean; scope: string[]; extra: string[]; validFrom: string | null; validTo: string | null;
  status: AccessUserStatus; notes: AccessUserNote[]; coversName: string | null;
  grant?: ScopeGrantRow; group?: { revision: number; active: boolean; validFrom: string | null; validTo: string | null };
  setup?: { id: string; revision: number; companyId: string | null }; seats?: { unitId: string; role: string; locked: boolean }[];
  /** Company CEO / BU CEO: each company or Business Unit seat of the row (Organisation & route's record). */
  orgSeats?: { seat: 'bu' | 'bg'; scopeId: string; scopeName: string | null }[];
  /** Pending confirmation: the carry-over row and the Security Center role it came from. */
  carryover?: CarryoverRow;
};
export const ACCESS_ROUTE_ORDER: readonly AccessUserRole[] = ['bu', 'bg', 'proxy_bg', 'gr', 'ctro', 'hr_admin', 'ec', 'pbp', 'payroll', 'er_contact'];

type Review = { id: string; companyId: string; company: string; businessUnitId: string; unit: string; cycleId: string; year: number; kind: string; status: string;
  coverage?: { missing: readonly string[] } | null };
type Member = { userId: string; unitId: string; role: string; coversUserId?: string | null; name: string | null; email: string | null; disabled: boolean;
  validFrom?: string | null; validTo?: string | null; source?: string };
/** A whole-group holder (app.reward_access_group_holders). Board df0567ea adds HR Admin, each grant's dates and reason and
 *  old company-scoped set-up grants (source 'setup'). Board 6b85f06a: no Security Center rows. */
type Holder = { userId: string; name: string; email: string | null; role: 'gr' | 'ctro' | 'ec' | 'hr_admin' | 'er_contact'; active: boolean; eligible: boolean; revision: number;
  changedOn: string | null; validFrom?: string | null; validTo?: string | null; source?: 'grant' | 'setup'; setupId?: string | null;
  companyId?: string | null; companyName?: string | null };
type Page = { userId: string; companyId: string; capability: string; active: boolean };

/** The latest annual cycle among the reviews the viewer may administer (the one the table and banner describe). */
export function currentAccessCycle(reviews: readonly Review[]): string | null {
  return [...reviews].filter(r => r.kind === 'annual').sort((a, b) => b.year - a.year || a.cycleId.localeCompare(b.cycleId))[0]?.cycleId ?? null;
}

export function buildAccessUserRows(input: {
  reviews: readonly Review[]; members: readonly Member[]; wholeGroup: readonly Holder[]; scope: RewardAccessScopeRows; pages: readonly Page[];
  cycleId: string | null; today: string; pageLabel: (capability: string, company: string) => string; carryover?: readonly CarryoverRow[];
}): AccessUserRow[] {
  const { reviews, members, wholeGroup, scope, pages, cycleId, today, carryover = [] } = input;
  const inCycle = new Map(reviews.filter(r => r.cycleId === cycleId).map(r => [r.id, r]));
  const companyName = new Map(reviews.map(r => [r.companyId, r.company]));
  const rows: AccessUserRow[] = [];
  const statusOf = (validFrom: string | null, validTo: string | null): { status: AccessUserStatus; note: AccessUserNote | null } =>
    validTo && validTo < today ? { status: 'inactive', note: 'ended' } : validFrom && validFrom > today ? { status: 'inactive', note: 'notYet' } : { status: 'active', note: null };
  // Organisation & route: one row per person and seat, with every company (Company CEO) or Business Unit (BU CEO).
  const org = new Map<string, AccessUserRow>();
  for (const seat of scope.org) {
    const key = `org:${seat.seat}:${seat.userId ?? seat.email ?? seat.name}`;
    const notes: AccessUserNote[] = ['orgRoute'];
    if (!seat.employed) notes.push('left'); else if (seat.logins === 0) notes.push('noLogin'); else if (seat.logins > 1) notes.push('severalLogins');
    const row: AccessUserRow = org.get(key) ?? { key, userId: seat.userId, name: seat.name, email: seat.email, role: seat.seat, source: 'org', wholeGroup: false, scope: [],
      extra: [], validFrom: seat.since, validTo: null, status: seat.employed && seat.userId ? 'active' : 'inactive', notes, coversName: null, orgSeats: [] };
    if (seat.scopeName && !row.scope.includes(seat.scopeName)) row.scope.push(seat.scopeName);
    if (!row.orgSeats!.some(o => o.scopeId === seat.scopeId)) row.orgSeats!.push({ seat: seat.seat, scopeId: seat.scopeId, scopeName: seat.scopeName });
    if (seat.since < (row.validFrom ?? seat.since)) row.validFrom = seat.since;
    org.set(key, row);
  }
  rows.push(...org.values());
  for (const g of scope.grants) {
    const dated = statusOf(g.validFrom, g.validTo);
    const status: AccessUserStatus = g.status === 'revoked' ? 'revoked' : g.status === 'inactive' || !g.eligible ? 'inactive' : dated.status;
    const notes: AccessUserNote[] = g.status === 'inactive' || (g.status === 'active' && !g.eligible) ? ['left'] : dated.note && g.status === 'active' ? [dated.note] : [];
    rows.push({ key: `grant:${g.id}`, userId: g.userId, name: g.name ?? g.email ?? '—', email: g.email, role: g.role === 'bg' ? 'proxy_bg' : g.role, source: 'grant', wholeGroup: g.wholeGroup,
      scope: g.role === 'bg' ? g.units.map(u => u.name) : g.companies.map(c => c.name), extra: [], validFrom: g.validFrom, validTo: g.validTo, status, notes, coversName: g.coversName, grant: g });
  }
  for (const h of wholeGroup) {
    const source = h.source ?? 'grant';
    const validFrom = h.validFrom ?? null, validTo = h.validTo ?? null, dated = statusOf(validFrom, validTo);
    if (source === 'setup') {
      // df0567ea: an old company-scoped set-up grant, never widened on its own; Edit to Whole group or Revoke.
      rows.push({ key: `setup:${h.setupId}`, userId: h.userId, name: h.name, email: h.email, role: h.role, source: 'setup', wholeGroup: false,
        scope: h.companyName ? [h.companyName] : [], extra: [], validFrom, validTo, status: !h.eligible ? 'inactive' : dated.status,
        notes: ['oldSetupGrant', ...(!h.eligible ? ['left' as const] : dated.note ? [dated.note] : [])], coversName: null,
        setup: { id: h.setupId ?? '', revision: h.revision, companyId: h.companyId ?? null } });
      continue;
    }
    const status: AccessUserStatus = !h.active ? 'revoked' : !h.eligible ? 'inactive' : dated.status;
    rows.push({ key: `group:${h.userId}:${h.role}`, userId: h.userId, name: h.name, email: h.email, role: h.role, source: 'group', wholeGroup: true, scope: [], extra: [],
      validFrom: validFrom ?? h.changedOn, validTo, status, notes: h.active && !h.eligible ? ['left'] : h.active && dated.note ? [dated.note] : [], coversName: null,
      group: { revision: h.revision, active: h.active, validFrom, validTo } });
  }
  // Old review-by-review access of this cycle (source 'access'): one row per person and role, with its reviews' scope.
  const old = new Map<string, AccessUserRow>();
  for (const m of members) {
    const review = inCycle.get(m.unitId);
    if (!review || (m.source ?? 'access') !== 'access') continue;
    const role: AccessUserRole = m.coversUserId ? 'proxy_bg' : m.role as AccessUserRole, key = `seat:${m.userId}:${role}`;
    const row: AccessUserRow = old.get(key) ?? { key, userId: m.userId, name: m.name ?? m.email ?? '—', email: m.email, role, source: 'seat', wholeGroup: false, scope: [], extra: [],
      validFrom: m.validFrom ?? null, validTo: m.validTo ?? null, status: 'inactive', notes: ['oldSetup'], coversName: null, seats: [] };
    const label = role === 'bg' || role === 'proxy_bg' ? review.unit : review.company;
    if (!row.scope.includes(label)) row.scope.push(label);
    if (!m.disabled) row.status = 'active';
    row.seats!.push({ unitId: m.unitId, role: m.role, locked: review.status !== 'draft' });
    old.set(key, row);
  }
  rows.push(...old.values());
  // 6b85f06a: Pending confirmation (one-time carry-over). No access until Group Rewards keeps it; the proposed role is
  // HR Admin (Rewards) with the scope the person effectively had.
  for (const c of carryover) {
    rows.push({ key: `pending:${c.id}`, userId: c.userId, name: c.name ?? c.email ?? '—', email: c.email, role: 'hr_admin', source: 'pending',
      wholeGroup: c.proposedWholeGroup, scope: c.proposedCompanies.map(x => x.name), extra: [], validFrom: null, validTo: null, status: 'pending',
      notes: c.eligible ? [] : ['left'], coversName: null, carryover: c });
  }
  for (const row of rows) {
    if (!row.userId) continue;
    for (const p of pages) if (p.active && p.userId === row.userId) {
      const label = input.pageLabel(p.capability, companyName.get(p.companyId) ?? '');
      if (!row.extra.includes(label)) row.extra.push(label);
    }
    row.scope.sort((a, b) => a.localeCompare(b));
  }
  // Pending confirmation first (it needs a decision), revoked last.
  const rank = (s: AccessUserStatus) => (s === 'pending' ? -1 : s === 'revoked' ? 1 : 0);
  return rows.sort((a, b) => rank(a.status) - rank(b.status) || ACCESS_ROUTE_ORDER.indexOf(a.role) - ACCESS_ROUTE_ORDER.indexOf(b.role)
    || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

/** The coverage banner: by company and Business Unit for the Company CEO and BU CEO, once for the group for Group
 *  Rewards, CTRO, Executive Chairman and Payroll (a role missing on any of the cycle's reviews). */
export function accessCoverageBanner(reviews: readonly Review[], cycleId: string | null) {
  const current = reviews.filter(r => r.kind === 'annual' && r.cycleId === cycleId);
  const missing = (role: string) => current.filter(r => r.coverage?.missing.includes(role));
  const companies = [...new Map(missing('bu').map(r => [r.companyId, r.company])).values()].sort((a, b) => a.localeCompare(b));
  const units = [...new Map(missing('bg').map(r => [r.businessUnitId, r.unit])).values()].sort((a, b) => a.localeCompare(b));
  const group = (['gr', 'ctro', 'ec', 'payroll'] as const).map(role => ({ role, reviews: missing(role).length })).filter(g => g.reviews > 0);
  return { reviews: current.length, companies, units, group };
}

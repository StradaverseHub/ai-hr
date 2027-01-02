/**
 * Employees whose leave figures come about in every way the calculation knows, for the file of leave balances (0c66303a) and for the lines of
 * Balance Movement. One of each kind works in the first department, three in the second, and the copies differ in their days, so a figure
 * that reached the wrong employee shows. Written as stored rows with fixed dates: nothing here depends on the day the suite runs.
 * Every name is invented.
 */
import { eq } from 'drizzle-orm';
import type { SessionContext } from '../../db/client';
import * as schema from '../../db/schema';
import { AGED_FORFEIT_REASON, CARRY_FORFEIT_REASON_CAP, CARRY_FORFEIT_REASON_EXPIRY, createEligibilityRule, createEntitlementTemplate } from '../../packs/leave/service';
import { hireEmployee } from '../../core/org';
import { saveReplacementRequestSelection } from '../../core/replacement-credit-settings';
import { setToilPolicy } from '../../core/toil';
import { todayInKualaLumpur } from '../../lib/hr-date';
import { entitledCtx, owner, setModule, type Base } from '../harness';

export const KINDS = ['pool', 'earned', 'recalculated', 'leaver', 'anniversary', 'history', 'noBalance', 'rules', 'replacement', 'relinked', 'joiner'] as const;
export type Kind = (typeof KINDS)[number];
/** The leave types everybody has a line for, whatever is recorded, and those that take a record or a choice. REPLACEMENT is the one the
 *  product adds by itself when a company starts Replacement Credit before it has a Replacement Leave type. */
export const EVERYBODY = ['AGED', 'ANNUAL', 'EMERG', 'FAMILY', 'GRADE', 'HIDE', 'MONTHLY', 'MOVED', 'NAMED', 'NOPAY', 'REPLACEMENT', 'SICK', 'STUDY', 'TAKEN', 'VOL'] as const;
export const ONLY: Partial<Record<Kind, readonly string[]>> = { history: ['MAT', 'OLD'], replacement: ['RL'] };
export type Member = { kind: Kind; copy: number; employmentId: string; personId: string; code: string; name: string; department: 'Finance' | 'Operations' };
export type Figures = { hr: SessionContext; types: Record<string, string>; people: Member[]; of(kind: Kind, copy?: number): Member };

type Entry = { type: string; on: string; days: number; entry?: 'accrual' | 'debit' | 'adjustment' | 'in_lieu_accrual'; reason?: string; request?: string };
type Ask = { type: string; on: string; days: number; status: 'approved' | 'pending' | 'rejected'; unpaid?: number; half?: boolean; key?: string; dates?: ('approved' | 'rejected')[]; to?: string };

/** What is stored about one employee of a kind. `c` is the copy, 0 to 3. */
function recordsOf(kind: Kind, c: number): { ledger: Entry[]; asks: Ask[] } {
  const more = c * 0.5;
  const year = (type: string, days: number, y = 2026): Entry => ({ type, on: `${y}-01-01`, days: days + more });
  switch (kind) {
    // A shared balance: days brought forward over the limit, expired ones, and leave of the sharing types last year, this year and pending.
    case 'pool': return {
      ledger: [
        year('ANNUAL', 12, 2025), { type: 'ANNUAL', on: '2025-03-10', days: -4, entry: 'debit', request: 'own25' }, { type: 'ANNUAL', on: '2025-05-05', days: -2, entry: 'debit', request: 'emerg25' },
        { type: 'ANNUAL', on: '2026-01-01', days: -(1 + more), entry: 'adjustment', reason: CARRY_FORFEIT_REASON_CAP }, year('ANNUAL', 14), { type: 'ANNUAL', on: '2026-02-02', days: 1.25, entry: 'adjustment', reason: 'Fictional long service' },
        { type: 'ANNUAL', on: '2026-04-01', days: -2, entry: 'adjustment', reason: CARRY_FORFEIT_REASON_EXPIRY }, { type: 'ANNUAL', on: '2026-05-04', days: -3, entry: 'debit', request: 'own26' },
        { type: 'ANNUAL', on: '2026-06-08', days: -1, entry: 'debit', request: 'emerg26' }, { type: 'ANNUAL', on: '2026-07-07', days: -2, entry: 'debit', request: 'family26' }, year('ANNUAL', 14, 2027),
      ],
      asks: [
        { type: 'ANNUAL', on: '2025-03-10', days: 4, status: 'approved', key: 'own25' }, { type: 'EMERG', on: '2025-05-05', days: 2, status: 'approved', key: 'emerg25' },
        { type: 'ANNUAL', on: '2026-05-04', days: 3.5, unpaid: 0.5, status: 'approved', key: 'own26' }, { type: 'EMERG', on: '2026-06-08', days: 1, status: 'approved', key: 'emerg26' }, { type: 'FAMILY', on: '2026-07-07', days: 2, status: 'approved', key: 'family26' },
        { type: 'ANNUAL', on: '2026-10-05', days: 0.5, half: true, status: 'pending' }, { type: 'EMERG', on: '2026-11-09', days: 1 + more, status: 'pending' }, { type: 'FAMILY', on: '2027-02-10', days: 1, status: 'pending' },
        { type: 'EMERG', on: '2026-08-03', days: 1, status: 'rejected' },
      ],
    };
    // Earned month by month, with a rounding rule on the figure and a limit on what is brought forward.
    case 'earned': return {
      ledger: [...Array.from({ length: 12 }, (_, m): Entry => ({ type: 'MONTHLY', on: `2025-${String(m + 1).padStart(2, '0')}-28`, days: 1.17 })), { type: 'MONTHLY', on: '2026-01-01', days: -4.04, entry: 'adjustment', reason: CARRY_FORFEIT_REASON_CAP },
        ...Array.from({ length: 11 }, (_, m): Entry => ({ type: 'MONTHLY', on: `2026-${String(m + 1).padStart(2, '0')}-28`, days: 1.17 })), { type: 'MONTHLY', on: '2025-09-01', days: -(7 - more), entry: 'debit', request: 'last' }, { type: 'MONTHLY', on: '2026-09-07', days: -(1 + more), entry: 'debit', request: 'this' }],
      asks: [{ type: 'MONTHLY', on: '2025-09-01', days: 7 - more, status: 'approved', key: 'last' }, { type: 'MONTHLY', on: '2026-09-07', days: 1 + more, status: 'approved', key: 'this' }],
    };
    case 'recalculated': return {
      ledger: [year('ANNUAL', 14), { type: 'ANNUAL', on: '2026-03-01', days: 0.32, entry: 'adjustment', reason: 'sys:policy_recalc:fictional' }, { type: 'ANNUAL', on: '2026-03-01', days: -0.25, entry: 'adjustment', reason: 'sys:policy_recalc:fictional-down' },
        { type: 'ANNUAL', on: '2026-03-02', days: 0.1, entry: 'adjustment', reason: 'sys:profile_recalc:fictional' }, { type: 'ANNUAL', on: '2026-03-03', days: 0.3, entry: 'adjustment', reason: 'sys:policyXrecalc:only-a-wildcard-matches' },
        { type: 'STUDY', on: '2026-02-01', days: 0.2, entry: 'adjustment', reason: 'sys:a2c_recalc:fictional' }, year('AGED', 10), { type: 'AGED', on: '2026-06-30', days: -(1 + more), entry: 'adjustment', reason: AGED_FORFEIT_REASON }],
      asks: [],
    };
    case 'leaver': return { ledger: [year('ANNUAL', 14), { type: 'ANNUAL', on: '2026-04-06', days: -2, entry: 'debit', request: 'took' }], asks: [{ type: 'ANNUAL', on: '2026-04-06', days: 2, status: 'approved', key: 'took' }, { type: 'SICK', on: '2026-08-24', days: 1, status: 'pending' }] };
    case 'anniversary': return { ledger: [{ type: 'STUDY', on: '2025-04-01', days: 4 + more }, { type: 'STUDY', on: '2026-04-01', days: 6 }, { type: 'STUDY', on: '2026-05-11', days: -1, entry: 'debit', request: 'exam' }], asks: [{ type: 'STUDY', on: '2026-05-11', days: 1, status: 'approved', key: 'exam' }] };
    case 'history': return { ledger: [year('OLD', 2, 2025), { type: 'MAT', on: '2025-01-01', days: 98 }, { type: 'MAT', on: '2025-02-01', days: -98, entry: 'adjustment', reason: 'Fictional reversal' }, year('HIDE', 5)], asks: [] };
    // Leave types without a balance: paid and decided date by date, and unpaid.
    case 'noBalance': return {
      ledger: [{ type: 'NOPAY', on: '2026-03-16', days: 0, entry: 'debit', request: 'unpaid' }],
      asks: [{ type: 'VOL', on: '2026-02-09', to: '2026-02-11', days: 3, unpaid: 0, status: 'approved', dates: ['approved', 'approved', 'rejected'] }, { type: 'VOL', on: '2026-04-20', days: 1 + c, unpaid: 0, status: 'approved' },
        { type: 'NOPAY', on: '2026-03-16', days: 2, unpaid: 2, status: 'approved', key: 'unpaid' }, { type: 'NOPAY', on: '2026-12-07', days: 1, status: 'pending' }],
    };
    case 'rules': return { ledger: [year('GRADE', 8), year('NAMED', 3), year('TAKEN', 5)], asks: [] };
    case 'replacement': return { ledger: [{ type: 'RL', on: '2026-05-02', days: 1 + more, entry: 'in_lieu_accrual' }], asks: [] };
    // Leave Type MOVED used Annual Leave's balance once: its leave is on that ledger, and a day of Annual Leave is on its own.
    case 'relinked': return {
      ledger: [year('ANNUAL', 14), year('MOVED', 3), { type: 'ANNUAL', on: '2026-03-02', days: -(2 + more), entry: 'debit', request: 'moved' }, { type: 'MOVED', on: '2026-03-09', days: -1, entry: 'debit', request: 'annual' }],
      asks: [{ type: 'MOVED', on: '2026-03-02', days: 2 + more, status: 'approved', key: 'moved' }, { type: 'ANNUAL', on: '2026-03-09', days: 1, status: 'approved', key: 'annual' }, { type: 'MOVED', on: '2026-11-02', days: 1, status: 'pending' }],
    };
    case 'joiner': return { ledger: [{ type: 'ANNUAL', on: '2026-11-16', days: 1 + more }], asks: [] };
  }
}

const HIRED: Partial<Record<Kind, string>> = { anniversary: '2023-04-01', joiner: '2026-11-16', rules: '2021-02-15' };
const NAMES = ['Aisyah', 'Ben', 'Chandra', 'Devi', 'Élodie', 'Farid', 'Grace', 'Hana', 'Ivan', 'Jaya', 'Kim'];

/** Into the company and the two departments of `seedBase`. */
export async function buildLeaveFigures(b: Base): Promise<Figures> {
  const t = b.tenantId;
  await setModule(t, 'toil', 'active');
  const hr: SessionContext = { ...(await entitledCtx(b)), grants: [{ role: 'hr_admin', companyId: null }] };
  await setToilPolicy(hr, { companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 365, onExpiry: 'convert_to_pay', allowFirstScheduleEligible: false, autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true });

  const types: Record<string, string> = { ANNUAL: b.annualLeaveTypeId };
  await owner.db.update(schema.leaveType).set({ carryForwardEnabled: true, carryForwardMax: '5.00', carryForwardExpiryMode: 'date', carryForwardExpiryMonth: 3, carryForwardExpiryDay: 31, i18n: { ms: { name: 'Cuti Tahunan' }, zh: { name: '年假' } } }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
  const type = async (code: string, name: string, over: Partial<typeof schema.leaveType.$inferInsert> = {}) => {
    const [row] = await owner.db.insert(schema.leaveType).values({ tenantId: t, code, name, allowNegativeBalance: true, ...over }).returning({ id: schema.leaveType.id });
    types[code] = row!.id;
  };
  await type('EMERG', 'Emergency Leave', { balanceSourceTypeId: b.annualLeaveTypeId, i18n: { ms: { name: 'Cuti Kecemasan' } } });
  await type('FAMILY', 'Family Care Leave', { balanceSourceTypeId: b.annualLeaveTypeId });
  await type('MONTHLY', 'Monthly Leave', { accrualMethod: 'earned_monthly', earningChangedAt: new Date('2020-01-01T00:00:00Z'), yearCycleOverride: 'c2c', roundingMethod: 'nearest_half', carryForwardEnabled: true, carryForwardMax: '3.00' });
  await type('SICK', 'Sick Leave');
  await type('STUDY', 'Study Leave', { yearCycleOverride: 'a2a' });
  await type('AGED', 'Ageing Leave');
  await type('OLD', 'Retired Leave', { archivedAt: new Date('2025-06-01T00:00:00Z') });
  await type('HIDE', 'Hidden Leave', { visibleToEmployee: false });
  await type('MAT', 'Maternity Leave', { eligibility: { gender: ['female'] } });
  await type('VOL', 'Volunteer Leave', { entitlementType: 'none' });
  await type('NOPAY', 'No Pay Leave', { entitlementType: 'none', paid: false, allowUnpaidLeave: true });
  await type('GRADE', 'Grade Leave');
  await type('NAMED', 'Named Leave');
  await type('TAKEN', 'Chosen Leave');
  await type('MOVED', 'Moved Leave');
  await type('RL', 'Replacement Leave', { role: 'replacement', followReplacementCredit: true });

  const [earlier, now] = await Promise.all(['JG1', 'JG2'].map(async (code) => (await owner.db.insert(schema.jobGrade).values({ tenantId: t, code, name: code }).returning({ id: schema.jobGrade.id }))[0]!.id));
  const table = async (code: string, name: string, days: [number, number], criteria: Parameters<typeof createEligibilityRule>[1]['criteria'] | null) => {
    const { lineageId } = await createEntitlementTemplate(hr, { leaveTypeId: types[code]!, name, serviceBands: [{ fromYears: 0, toYears: 4, days: days[0] }, { fromYears: 4, toYears: null, days: days[1] }], validFrom: '2020-01-01' });
    return criteria && createEligibilityRule(hr, { name: `${name} rule`, templateLineageId: lineageId, criteria, validFrom: '2020-01-01' });
  };
  await table('ANNUAL', 'Annual table', [14, 18], { companyIds: [b.companyId] });
  await table('ANNUAL', 'Annual women table', [20, 24], { genders: ['female'] });
  await table('MONTHLY', 'Monthly table', [14, 14], {});
  await table('SICK', 'Sick table', [14, 22], null);
  await table('GRADE', 'Grade first table', [8, 9], { gradeIds: [earlier!] });
  await table('GRADE', 'Grade second table', [16, 24], { gradeIds: [now!] });
  await table('STUDY', 'Study table', [6, 6], {});
  const named = await table('NAMED', 'Named table', [3, 3], { companyIds: [b.companyId] });
  const chosen = await table('TAKEN', 'Chosen table', [5, 5], { companyIds: [b.companyId] });

  const people: Member[] = [];
  for (const [k, kind] of KINDS.entries()) for (let copy = 0; copy < 4; copy++) {
    const first = copy === 0, code = `F-${String(k + 1).padStart(2, '0')}${copy}`, name = `${NAMES[(k + copy * 3) % NAMES.length]} ${kind === 'joiner' ? 'Same Name' : `Fictional ${copy}`}`;
    const hired = await hireEmployee(hr, { person: { fullName: name, primaryEmail: `${code.toLowerCase()}@figures.test` }, employeeCode: code, companyId: b.companyId, departmentId: first ? b.deptA : b.deptB, employmentType: 'full_time', hiredOn: HIRED[kind] ?? '2024-01-01', grantLeaveTypes: [] });
    people.push({ kind, copy, ...hired, code, name, department: first ? 'Finance' : 'Operations' });
  }
  const ids = (kind: Kind) => people.filter((p) => p.kind === kind).map((p) => p.employmentId);
  for (const id of ids('leaver')) await owner.db.update(schema.employment).set({ terminatedOn: '2026-08-31' }).where(eq(schema.employment.id, id));
  for (const id of ids('anniversary')) await owner.db.update(schema.employment).set({ gradeId: earlier }).where(eq(schema.employment.id, id));
  for (const id of ids('rules')) await owner.db.update(schema.employment).set({ gradeId: now }).where(eq(schema.employment.id, id));
  await owner.db.insert(schema.employmentLeaveBenefitDate).values(ids('rules').slice(0, 2).map((employmentId) => ({ tenantId: t, employmentId, gradeId: now, keptGradeId: earlier, gradeStartedOn: '2026-07-01', benefitOn: '2026-09-01' })));
  // Named Leave is for the employees HR named, and somebody was taken out of Chosen Leave from June on.
  await owner.db.update(schema.entitlementEligibilityRule).set({ selectionMode: 'named' }).where(eq(schema.entitlementEligibilityRule.id, named!.id));
  await owner.db.insert(schema.entitlementEligibilityMember).values(ids('rules').filter((_, i) => i !== 1).map((employmentId) => ({ tenantId: t, ruleId: named!.id, employmentId })));
  await owner.db.insert(schema.entitlementEligibilityExclusion).values(ids('rules').filter((_, i) => i !== 2).map((employmentId) => ({ tenantId: t, ruleId: chosen!.id, employmentId, validFrom: '2026-06-01' })));
  await saveReplacementRequestSelection(hr, { companyId: b.companyId, selection: { mode: 'named', ops: [{ kind: 'add', employmentIds: ids('replacement') }] }, today: todayInKualaLumpur() });

  await owner.db.delete(schema.leaveLedger).where(eq(schema.leaveLedger.tenantId, t));
  for (const { kind, copy, employmentId } of people) {
    const { ledger, asks } = recordsOf(kind, copy), requests = new Map<string, string>();
    for (const ask of asks) {
      const [row] = await owner.db.insert(schema.leaveRequest).values({ tenantId: t, employmentId, leaveTypeId: types[ask.type]!, startDate: ask.on, endDate: ask.to ?? ask.on, days: ask.days.toFixed(2), unpaidDays: ask.unpaid?.toFixed(2) ?? null,
        durationType: ask.half ? 'half_day_am' : 'full_day', status: ask.status, createdAt: new Date(`${ask.on}T01:00:00Z`) }).returning({ id: schema.leaveRequest.id });
      if (ask.key) requests.set(ask.key, row!.id);
      if (ask.dates) await owner.db.insert(schema.leaveRequestDate).values(ask.dates.map((status, i) => ({ tenantId: t, leaveRequestId: row!.id, subjectEmploymentId: employmentId, leaveDate: `2026-02-${String(9 + i).padStart(2, '0')}`, days: '1.00', status })));
    }
    if (ledger.length) await owner.db.insert(schema.leaveLedger).values(ledger.map((l) => ({ tenantId: t, employmentId, leaveTypeId: types[l.type]!, entryType: l.entry ?? ('accrual' as const), days: l.days.toFixed(2), effectiveOn: l.on, reason: l.reason ?? null, sourceRequestId: l.request ? requests.get(l.request)! : null })));
  }
  return { hr, types, people, of: (kind, copy = 0) => people.find((p) => p.kind === kind && p.copy === copy)! };
}

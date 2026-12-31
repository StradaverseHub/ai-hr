/** d5444f97 — Leave Policy of a fictional leave type with a long pay item list, for the DOM and browser tests. */
import type { ReplacementLeaveCardData } from '../../app/admin/leave-config/types/follow-replacement-credit';
import { LeaveTypeTabs } from '../../app/admin/leave-config/types/leave-type-tabs';
import type { SaveLeaveTypeTab } from '../../app/admin/leave-config/types/tab-save';
import type { LeaveTypePayItems } from '../../core/leave-unpaid-pay-item';
import { replacementLeaveType } from './follow-rl-credit-screens';

const itemId = (n: number) => `0eeeeeee-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** Forty of each kind, by name as the server sends them, with the ones the tests look for among them. */
const many = (kind: 'earning' | 'deduction', from: number) =>
  Array.from({ length: 40 }, (_, i) => ({ id: itemId(from + i), code: `${kind === 'earning' ? 'E' : 'D'}${100 + i}`, name: `Fictional ${kind} ${String(i + 1).padStart(2, '0')}` }));
export const ENCASH = { id: itemId(901), code: 'LV_ENCASH', name: 'Leave encashment' };
export const NEGATIVE = { id: itemId(902), code: 'NEG_LV', name: 'Negative leave' };
export const OVERTAKEN = { id: itemId(903), code: 'OVR_LV', name: 'Overtaken leave' };
export const UNPAID = { id: itemId(904), code: 'UPL', name: 'Unpaid leave' };
export const NOTHING_SAVED: LeaveTypePayItems['saved'] = { unpaid: null, encashment: null, overtaken: null, negative: null };
export const payItems = (saved: Partial<LeaveTypePayItems['saved']> = {}): LeaveTypePayItems => ({
  earnings: [...many('earning', 100), ENCASH],
  deductions: [...many('deduction', 200), NEGATIVE, OVERTAKEN, UNPAID],
  saved: { ...NOTHING_SAVED, ...saved },
});

const noop = () => {};
/** The leave type's id, as its own links carry it. */
export const TYPE_ID = '0aaaaaaa-0000-4000-8000-0000d5444f97';
/** Replacement Leave whose Leave Policy has no Negative Balance setting (it follows Replacement Credit). */
export const FOLLOWS_CREDIT: ReplacementLeaveCardData = {
  follows: true, inUse: 1, companies: 1, tables: [], configurationHref: '/admin/leave-config/settings', shows: { tables: false, earning: false, negativeBalance: false },
};
export function LeavePolicyTab({ annual, paid = true, allowUnpaid = false, negative = false, maximum = 5, noBalance = false, replacement = null, items = payItems(), saveTab }: {
  annual: boolean;
  paid?: boolean;
  /** Allow Unpaid Leave, as stored. */
  allowUnpaid?: boolean;
  /** Allow Negative Balance, as stored, and how far. */
  negative?: boolean;
  maximum?: number;
  noBalance?: boolean;
  replacement?: ReplacementLeaveCardData | null;
  items?: LeaveTypePayItems;
  saveTab: SaveLeaveTypeTab;
}) {
  const name = annual ? 'Annual Leave' : 'Study Leave';
  return (
    <LeaveTypeTabs
      type={replacementLeaveType({
        id: TYPE_ID, name, code: annual ? 'AL' : 'STUDY', role: annual ? 'annual' : null, paid, allowUnpaidLeave: allowUnpaid, yearCycleOverride: 'c2c',
        allowNegativeBalance: negative, maxNegativeBalance: negative ? maximum : null, entitlementType: noBalance ? 'none' : 'balance',
      })}
      replacement={replacement}
      sweep={{ leaveTypeName: name, annualSwitch: annual ? 'on' : 'off', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
      checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
      checkFollowAction={async () => { throw new Error('Not asked in these tests'); }}
      view="policy"
      payItems={items}
      isAnnualLeave={annual}
      updateTypeAction={noop}
      setTypeRulesAction={noop}
      saveTabAction={saveTab}
    />
  );
}

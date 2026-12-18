import type { SessionContext } from '@/db/client';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { listCompanies } from '@/core/read';
import { POLICY_TYPES, type PolicyRow } from '@/core/payroll-policy';
import { listPayComponents } from '@/core/pay-components';
import { CUT_OFF_PER_TYPES, PAYROLL_FREQUENCIES, cutOffWindowFor, payrollFrequencyOf, payrollScheduleFor } from '@/core/payroll-policy-config';
import type { WizardCutOff, WizardPolicy } from './policy-wizard';

/**
 * 2b4ef17c — the props <PolicyWizard> needs, computed once on the server for the Create page (new/page.tsx) and
 * the Edit page ([id]/edit/page.tsx). This is the block that used to sit inline in the list page (page.tsx)
 * while the wizard opened under the policy list; it moved here unchanged so both pages render the SAME nine
 * steps, the SAME fields and the SAME read-only previews. Nothing here writes, validates or calculates pay:
 * the previews are the existing cut-off/schedule helpers of core/payroll-policy-config applied to the LAST
 * SAVED config, exactly as before.
 */

export const POLICY_LIST_HREF = '/admin/payroll-policy';
export const policyNewHref = () => `${POLICY_LIST_HREF}/new`;
export const policyEditHref = (id: string) => `${POLICY_LIST_HREF}/${encodeURIComponent(id)}/edit`;

// 2.1.4 — Monthly, Daily, Hourly and Custom-period are all selectable. Hourly persists its per-hour rate + the
// "only pull hours within shift schedule" toggle; the live end-to-end hourly payslip computation is a deferred
// follow-up (gated on the rate-storage decision). Custom-period persists a cut-off WINDOW (an anchor day for a
// non-calendar operational window) — recorded + validated now, but NOT yet applied to payroll calculation
// (deferred follow-up); statutory months stay calendar-bound by law.
const ENABLED_TYPES = ['monthly', 'daily', 'hourly', 'custom_period'];
// Anchor-day bounds mirror core/payroll-policy-config.ts (1..28 — avoids the 29–31 month-length trap).
const ANCHOR_MIN = 1;
const ANCHOR_MAX = 28;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A policy id from the address bar is only ever looked up when it is shaped like one. */
export const isPolicyId = (v: string) => UUID_RE.test(v);

export async function policyWizardProps(s: SessionContext, scopeIds: readonly string[], editing: PolicyRow | null) {
  const all = await listCompanies(s);
  const companies = all.filter((c) => scopeIds.includes(c.id)).map((c) => ({ id: c.id, name: c.name }));
  // f3148da1 Step 4 — pay components offered as the "convert OT excess to pay item" target (earnings only).
  const payComponents = (await listPayComponents(s, { readyOnly: true }))
    .filter((c) => c.kind === 'allowance')
    .map((c) => ({ id: c.id, name: c.name, code: c.code }));

  // 61d77e82 — the field-level prefill lives inside <PolicyWizard>, which derives it from editing.config. Here
  // are only the values the wizard's Review step needs as read-only props: the stored frequency, the raw cut-off
  // config, and the derived From/To + schedule previews.
  const config = editing?.config ?? null;
  // From/To preview: for the CURRENT month, the window each transaction type's saved cut-off resolves to
  // (derived, not stored). Read-only — it reflects the LAST SAVED config.
  const previewPeriod = todayInKualaLumpur().slice(0, 7); // 'YYYY-MM'
  const cutOffPreview = (['salary', ...CUT_OFF_PER_TYPES] as const).map((type) => {
    const window = cutOffWindowFor(type, config, null, previewPeriod);
    return { type, start: window.start, end: window.end };
  });
  // The GENERATED cut-off periods for the saved frequency (monthly ⇒ 1 cycle; weekly/biweekly ⇒ tiled cycles).
  const schedule = payrollScheduleFor(config, null, previewPeriod);

  const policy: WizardPolicy | null = editing
    ? {
        id: editing.id,
        name: editing.name,
        code: editing.code,
        description: editing.description,
        policyType: editing.policyType,
        status: editing.status,
        payRule: editing.payRule as WizardPolicy['payRule'],
        config: (config ?? null) as WizardPolicy['config'],
      }
    : null;

  return {
    mode: editing ? ('edit' as const) : ('create' as const),
    editing: policy,
    companies,
    payComponents,
    policyTypes: POLICY_TYPES,
    enabledTypes: ENABLED_TYPES,
    cutOffPerTypes: CUT_OFF_PER_TYPES,
    payrollFrequencies: PAYROLL_FREQUENCIES,
    editingFrequency: payrollFrequencyOf(config),
    editingCutOff: (config?.cutOff ?? null) as WizardCutOff,
    cutOffPreview,
    schedulePreview: { frequency: schedule.frequency, periods: schedule.periods.map((p) => ({ seq: p.seq, start: p.start, end: p.end })) },
    previewPeriod,
    anchorMin: ANCHOR_MIN,
    anchorMax: ANCHOR_MAX,
    cancelHref: POLICY_LIST_HREF,
  };
}

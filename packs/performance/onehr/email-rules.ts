// When each email goes and who gets it, as live OneHR has it. Words are in email-catalogue.ts; the super admin's switch
// for a kind (email-service.ts) is OFF until saved on.

export type EmailTiming = {
  /** When it is queued, in MYT. */
  when: string;
  /** Mass email: queued in waves (200 every 30 minutes unless the super admin changes it). */
  waves: boolean;
  /** Worked out again just before it sends; dropped when nothing is left or the kind is switched off. */
  recheck: boolean;
};

const at = (when: string, waves = false, recheck = false): EmailTiming => ({ when, waves, recheck });
const LEADER_PROGRESS = at('Weekly (Monday) or every N days, at the saved send time (09:00 unless changed)', true);
const GRADEH_PROGRESS = at('The day their part opens, 3 days before it closes and its last day', true, true);
const READY = at('Once, from 08:30, when the leader\'s own part can start', true);

export const EMAIL_TIMING: Record<string, EmailTiming> = {
  reminder: at('7, 3 and 1 days before a deadline, or when the super admin sends it', true, true),
  lp_buceo: LEADER_PROGRESS, lp_cg: LEADER_PROGRESS, lp_bgceo: LEADER_PROGRESS, lp_hod: LEADER_PROGRESS,
  lp_bgadmin: LEADER_PROGRESS,
  release_lead: at('On a result release; a revoke sends nothing', true),
  release_person: at('On a result release; a revoke sends nothing', true),
  redo_notice: at('When Group People adds or swaps a KPI line or competency after someone started', true, true),
  ready_hod: READY, ready_buceo: READY, ready_cg: READY,
  tb_round2: at('When the second Talent Box round opens', true),
  quick_start_open: at('When a part opens early for someone', false),
  kpi27_review: at('From 08:30 on the day the review opens', true),
  kpi27_done: at('From 08:30 on the day after', true),
  gradeh_reminder: at('The day their part opens, and the reminder days before it ends for them', true, true),
  gradeh_lp_hod: GRADEH_PROGRESS, gradeh_lp_buceo: GRADEH_PROGRESS,
  late_pass_reminder: at('Once a day while a late pass is open', true, true),
  kpi27_imported: at('After the KPI import', true),
  idp27_ck_open: at('When the check-in opens', true, true),
  idp27_ck_remind7: at('7 days before the check-in closes', true, true),
  idp27_ck_due: at('On the closing day', true, true),
  idp27_ck_card: at('When the card is ready', false, true),
  idp27_ck_missed: at('After the check-in closes', true, true),
  admin_joiners: at('When new joiners are added or imported', false, false),
};

/** One email a person, from the highest role held (live OneHR's LP_RANK). The BG admin copy is its own run, not ranked. */
export const ROLE_RANK = ['lp_bgceo', 'lp_buceo', 'lp_cg', 'lp_hod'] as const;

export function highestRoleOnly<T extends { userId: string; kind: string }>(rows: readonly T[]): T[] {
  const rank = (k: string) => { const i = (ROLE_RANK as readonly string[]).indexOf(k); return i < 0 ? ROLE_RANK.length : i; };
  const best = new Map<string, T>();
  for (const r of rows) {
    const seen = best.get(r.userId);
    if (!seen || rank(r.kind) < rank(seen.kind)) best.set(r.userId, r);
  }
  return [...best.values()];
}

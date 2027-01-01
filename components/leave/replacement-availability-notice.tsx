/**
 * r219 (7966ee35) — "Replacement Leave in Lieu Option Not Available", answered on the screen.
 *
 * WHERE THE BUTTON WOULD BE, THE REASON. `replacementRequestAvailability` decides whether an employee may
 * ask to be credited for time they already worked, and it has always returned WHY it said no. Both
 * surfaces that asked it — the employee's own My Absence page and HR's view of that same
 * employee (Leave Management › Leave Entitlement) — branched on the boolean and rendered nothing at all, so "the option is not available" was the
 * whole of what anyone could learn. The reporter turned every Leave config switch on, twice, against a
 * cause that sits ABOVE Leave config and could not be reached from there.
 *
 * ONE COMPONENT FOR EVERY READER, and that is load-bearing rather than a convenience: two `if` ladders over
 * one object is how `no_eligibility_match` (8ebf77ae) came to have an admin panel and an employee panel
 * describing one configuration two different ways. The reader selects how a cause is SAID, never which cause
 * is named: an employee reads what to do in one plain sentence (2af612d5), the same person when they also
 * administer that setting reads which control to use and gets a link to it, and HR on Leave Management reads
 * the cause and where it is put right.
 *
 * NOT A CLIENT COMPONENT. Both callers are server pages, so only the finished sentence reaches the browser: what an
 * employee is not told on the screen is not in the page behind it either.
 *
 * ⚠️ THE CONTROLS ARE NAMED FROM THE CONFIG SCREEN'S OWN VOCABULARY, NEVER RETYPED. A sentence telling an
 * administrator to switch something on is worthless if it calls that switch something the screen does not.
 * The captions and the menu path are interpolated from the keys Replacement Credit Configuration and the
 * sidebar actually render (`admin.replacementCreditConfig.*`, `admin.replacementLeave.*`, `nav.*`).
 *
 * NOTHING IS RE-DERIVED HERE. The verdict arrives already decided as plain serialisable data; this file
 * maps a reason to a sentence and paints a box. It renders NULL when there is nothing to say, so a caller
 * can mount it on the availability alone.
 *
 * VISUAL PARITY with the entitlement-status notice in LeaveDetailsPanel.tsx (`role="status"`, amber) — the
 * two answer the same shape of question on the same screens, and a second visual vocabulary for "here is
 * why the thing you expected is missing" would read as a different kind of thing.
 *
 * Substrate: read-only presentation → NO DomainEvent. // substrate: read-only, no event
 */
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Info } from 'lucide-react';
import { btnGhost } from '@/components/ui';
import {
  REPLACEMENT_CONSENT_NOTICE,
  REPLACEMENT_NOTICE_COPY,
  type ReplacementNoticeReason,
} from '@/lib/replacement-availability';

/** Whose leave is on screen — the signed-in employee's own, or an employee HR is looking up. */
export type ReplacementNoticeAudience = 'self' | 'admin';

export function ReplacementAvailabilityNotice({
  availability,
  audience,
  setting = null,
  refused = false,
}: {
  /**
   * The already-resolved verdict. Structural rather than the service's own type, so a screen can add a cause of its own;
   * the REASON union is imported from `lib/replacement-availability`, the module the service types its own `reason` from,
   * so the two cannot drift apart without failing to typecheck.
   */
  availability: { allowed: boolean; reason?: ReplacementNoticeReason; requiresFirstScheduleConsent?: boolean };
  audience: ReplacementNoticeAudience;
  /** Only for somebody who can change the setting behind the reason, as the server decided it
   *  (lib/replacement-credit-config-access.ts): the address that opens it, and the company it is set for. */
  setting?: { href: string; company: string } | null;
  /** The employee has just sent a request and this is why it was not taken: said at once, not when convenient. */
  refused?: boolean;
}) {
  const t = useTranslations('replacementRequest');
  // The settings screen's own captions and the sidebar's own path. See the header: these are read, never
  // retyped, so a renamed switch renames itself inside every sentence that points at it.
  const tConfig = useTranslations('admin.replacementCreditConfig');
  const tPolicy = useTranslations('admin.replacementLeave');
  const tNav = useTranslations('nav');
  const controls = {
    // 75bdb706 — the switches live on Leave › Settings › Replacement Credit Configuration (they were on the Rules tab
    // of Leave Credit). Both halves are the rail's and the card's own labels, so the sentence reads the path to click.
    config: `${tNav('moduleLeave')} › ${tNav('leaveSettings')}`,
    screen: tNav('replacementCreditConfig'),
    startButton: tConfig('start'),
    requestSwitch: tConfig('requestsSwitch'),
    selectButton: tConfig('selectButton'),
    eligibilitySection: tConfig('requestsTitle'),
    allowSwitch: tPolicy('allowEligibleLabel'),
  };

  // ALLOWED — one thing may still be worth saying, and only one. An employee inside the First Schedule
  // whose company HAS switched the override on gets the button, and the form will ask them to trade the
  // statutory overtime cash for banked time. That is a legal position, not a preference, so it is named
  // before the form is opened rather than discovered inside it.
  if (availability.allowed) {
    if (!availability.requiresFirstScheduleConsent) return null;
    return (
      <div
        role="status"
        data-testid="replacement-availability-notice"
        className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground"
      >
        <Info aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          <span className="block font-medium text-foreground">{t(REPLACEMENT_CONSENT_NOTICE.title, controls)}</span>
          <span className="mt-0.5 block">
            {t(
              audience === 'admin' ? REPLACEMENT_CONSENT_NOTICE.bodyAdmin : REPLACEMENT_CONSENT_NOTICE.body,
              controls,
            )}
          </span>
        </span>
      </div>
    );
  }

  // REFUSED, but the caller has no reason to give (it never asked the service — an admin page with no
  // employee selected, say). An unexplained box is the defect this file exists to end, so it renders
  // nothing rather than a generic "unavailable".
  const reason = availability.reason;
  if (!reason) return null;
  const copy = REPLACEMENT_NOTICE_COPY[reason];
  const admin = audience === 'admin';
  const manage = !admin && setting && copy.bodyManage ? { body: copy.bodyManage, ...setting } : null;

  return (
    <div
      role={refused ? 'alert' : 'status'}
      data-testid="replacement-availability-notice"
      className="flex flex-col items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <div className="min-w-0">
        <p className="font-semibold">{t((admin && copy.titleAdmin) || copy.title, controls)}</p>
        <p className="mt-0.5">
          {manage ? t(manage.body, { ...controls, company: manage.company }) : t((admin && copy.bodyAdmin) || copy.body, controls)}
        </p>
      </div>
      {manage && (
        <Link href={manage.href} className={`${btnGhost} shrink-0 border-amber-400 bg-background text-foreground dark:border-amber-700`} data-testid="replacement-open-setting">
          {t('unavailable.openSetting')}
        </Link>
      )}
    </div>
  );
}

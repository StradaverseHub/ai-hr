'use client';

import { useTranslations } from 'next-intl';
import { btnGhost } from '@/components/ui';
import { START_TOUR_EVENT, YEAR_END_TOUR_ID } from '@/lib/onboarding-tour';

/** Starts the Year-End tour of the Performance home; the shell's OnboardingTour draws it. */
export function YearEndTourButton() {
  const t = useTranslations('onboarding');
  return (
    <button type="button" className={btnGhost}
      onClick={() => window.dispatchEvent(new CustomEvent(START_TOUR_EVENT, { detail: { tourId: YEAR_END_TOUR_ID } }))}>
      {t('launch')}
    </button>
  );
}

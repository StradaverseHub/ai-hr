'use client';

import { createContext, useContext } from 'react';
import { useTranslations } from 'next-intl';

/**
 * 8c6b510b — THE EMPLOYEE SOMEBODY ELSE APPLIES FOR. The Request Leave form is one form for an employee and for HR applying for
 * them (Leave › HR › Request on Behalf); a few of its lines speak to the applicant. Under this context they name the employee
 * instead. Without it, on every other form, nothing changes.
 */
export const ApplyingForContext = createContext<string | null>(null);
export const useApplyingFor = () => useContext(ApplyingForContext);

/** The lines that speak to the applicant (`leave`), and the same lines about a named employee (`leaveOnBehalf.form`). */
const ABOUT_THE_EMPLOYEE = {
  'typeOffer.otherLeave': 'otherLeave',
  'typeOffer.noDays': 'noDays',
  'typeOffer.credits.validOnApproval': 'validOnApproval',
} as const;

export function useSayToApplicant() {
  const name = useApplyingFor(), own = useTranslations('leave'), about = useTranslations('leaveOnBehalf.form');
  return (key: keyof typeof ABOUT_THE_EMPLOYEE, values: Record<string, string | number> = {}) =>
    (name == null ? own(key, values) : about(ABOUT_THE_EMPLOYEE[key], { ...values, name }));
}

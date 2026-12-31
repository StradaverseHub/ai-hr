'use client';

import { createContext, useCallback, useContext, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';

/**
 * 8c6b510b — THE EMPLOYEE SOMEBODY ELSE APPLIES FOR. The Request Leave form is one form for an employee and for HR applying for
 * them (Leave › HR › Request on Behalf); a few of its lines speak to the applicant. Inside <ApplyingFor> they name the employee
 * instead. Outside it, on every other form, nothing changes and nothing more is read.
 */
type Values = Record<string, string | number>;
/** The lines that speak to the applicant (`leave.typeOffer`), and the same lines about a named employee (`leaveOnBehalf.form`). */
const ABOUT_THE_EMPLOYEE = {
  otherLeave: 'otherLeave',
  noDays: 'noDays',
  'credits.validOnApproval': 'validOnApproval',
  'credits.none': 'noCredits',
} as const;
type Line = keyof typeof ABOUT_THE_EMPLOYEE;

const SayAboutEmployee = createContext<((line: Line, values?: Values) => string) | null>(null);

export function ApplyingFor({ name, children }: { name: string; children: ReactNode }) {
  const t = useTranslations('leaveOnBehalf.form');
  const say = useCallback((line: Line, values: Values = {}) => t(ABOUT_THE_EMPLOYEE[line], { ...values, name }), [t, name]);
  return <SayAboutEmployee.Provider value={say}>{children}</SayAboutEmployee.Provider>;
}

/** Null where the applicant is the reader. Otherwise says one of the lines above about the employee. */
export const useSayAboutEmployee = () => useContext(SayAboutEmployee);

'use server';
import {getSession} from '@/lib/session';
import {companyRegistrationPayrollWarning} from '@/core/company-registration-readiness';
import {assertPayrollCompanies} from '@/core/payroll-company-access';
/** Board 3a58ec92 — the companies named must be ones this person administers payroll for (refused and recorded otherwise). */
export async function checkRegistrationReadiness(input:{companyIds:string[];payPeriod:string;employmentIds?:string[];payrollCycleId?:string}){const s=await getSession();await assertPayrollCompanies(s,(input.companyIds??[]).filter(Boolean),{surface:'payroll_process',...(/^\d{4}-\d{2}$/.test(input.payPeriod??'')?{payPeriod:input.payPeriod}:{})});return companyRegistrationPayrollWarning(s,input);}

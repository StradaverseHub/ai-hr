/** ADR-0032 C5 — what a worked shift pays on top: the configurable premium of its Shift (never statutory). One rule for the
 * payroll prefill (core/payroll.ts prefillShiftDifferentialFromRoster) and the screens that show the days behind it. The
 * amount is not rounded here: Payroll rounds the employee's total of the period once. Pure. */
import type {ShiftDifferential} from '../db/schema';

/** The ordinary hourly rate a percentage premium is taken on: the monthly wages over 26 days of 8 hours. */
export const ordinaryHourlyRate=(basic:string|number,allowance:string|number|null|undefined)=>(Number(basic)+Number(allowance??0))/26/8;

export function shiftPremiumAmount(premium:ShiftDifferential,workedMinutes:number,hourlyRate:number):number{
 const hours=workedMinutes/60;
 if(premium.kind==='flat_per_shift')return premium.value;
 if(premium.kind==='flat_hourly')return premium.value*hours;
 return premium.kind==='percent'?hourlyRate*hours*(premium.value/100):0;
}

import {payrollProrationRatio} from './payroll-proration';
/** Existing payroll basic-pay owners, shared with source-aware formula simulation.
 * These legacy Number boundaries are preserved; the new formula evaluator remains exact decimal. */
const daysInMonth=(year:number,month:number)=>new Date(Date.UTC(year,month,0)).getUTCDate();
const round2=(n:number)=>Math.round(n*100)/100;
export const payrollRateBasic=(rate:number,quantity:number)=>round2(rate*quantity);
/** d8da094f — one part of a month paid at one Basic Salary rate. `days` and `divisor` are the
 * policy's own proration counts (calendar, cut-off window, custom divisor or working days). */
export type PayrollBasicSegment={from:string;to:string;rate:number;days:number;divisor:number;amount:number};
export type PayrollBasicSplit={segments:PayrollBasicSegment[];amount:number;rate:number};
type ProrationOptions=Parameters<typeof payrollProrationRatio>[3];
const addDays=(d:string,n:number)=>new Date(Date.parse(`${d}T00:00:00Z`)+n*86_400_000).toISOString().slice(0,10);
/**
 * d8da094f — Basic Salary for a month with more than one rate, as the standard for every monthly-rated
 * employee. The paid window (the salary cut-off window clipped to hire and last payable date) is cut at
 * every Basic Salary change; each part is paid rate × its days ÷ the policy divisor, rounded per part.
 *
 * Days are counted CUMULATIVELY through payrollProrationRatio, the single proration owner, so the parts
 * always add up to exactly the tenure factor a single-rate month would use: no day is counted twice or
 * left out, and a custom divisor smaller than the window cannot pay more than one month.
 *
 * Rows are non-superseded compensation records, valid from `validFrom` to the day before `validTo`
 * (exclusive; null = open). Consecutive records with the same Basic Salary are one rate, so an
 * allowance-only change does not split the month. Returns undefined, and the month keeps the existing
 * single-rate figure, when only one rate applies in the paid window, or when the records in the paid
 * window do not cover every paid day exactly once (a gap, an overlap, or a first record starting after
 * the first paid day): the split never guesses a rate for a day no single record covers.
 */
export function payrollBasicSplit(rows:readonly{basic:number;validFrom:string;validTo:string|null}[],payPeriod:string,hiredOn:string,terminatedOn:string|null,opts?:ProrationOptions):PayrollBasicSplit|undefined{
 if(rows.length<2)return undefined;
 const [year,month]=payPeriod.split('-').map(Number),dim=daysInMonth(year,month);
 const windowStart=opts?.window?.start??`${payPeriod}-01`,windowEnd=opts?.window?.end??`${payPeriod}-${String(dim).padStart(2,'0')}`;
 const paidStart=hiredOn>windowStart?hiredOn:windowStart,paidEnd=terminatedOn&&terminatedOn<windowEnd?terminatedOn:windowEnd;
 if(paidStart>paidEnd)return undefined;
 // Only the records that reach the paid window, in order; they must tile [paidStart, paidEnd] exactly.
 const inWindow=rows.filter(r=>r.validFrom<=paidEnd&&(r.validTo===null||r.validTo>paidStart)).sort((a,b)=>a.validFrom.localeCompare(b.validFrom));
 if(inWindow.length<2||inWindow[0].validFrom>paidStart)return undefined;
 for(let i=0;i<inWindow.length;i++){
  const end=inWindow[i].validTo,next=inWindow[i+1];
  if(next?end!==next.validFrom:end!==null&&end<=paidEnd)return undefined;
 }
 const rates:{basic:number;validFrom:string}[]=[];
 for(const r of inWindow)if(!rates.length||rates[rates.length-1].basic!==r.basic)rates.push({basic:r.basic,validFrom:r.validFrom});
 const parts=[{from:paidStart,rate:rates[0].basic}];
 for(const r of rates.slice(1))parts.push({from:r.validFrom,rate:r.basic});
 if(parts.length<2)return undefined;
 const segments:PayrollBasicSegment[]=[];let counted=0;
 for(let i=0;i<parts.length;i++){
  const to=i+1<parts.length?addDays(parts[i+1].from,-1):paidEnd;
  const {numerator,denominator}=payrollProrationRatio(payPeriod,hiredOn,to,opts);
  const days=Math.max(0,numerator-counted);counted=Math.max(counted,numerator);
  segments.push({from:parts[i].from,to,rate:parts[i].rate,days,divisor:denominator,amount:round2(parts[i].rate*days/denominator)});
 }
 const amount=round2(segments.reduce((s,x)=>s+x.amount,0)),paidDays=segments.reduce((s,x)=>s+x.days,0);
 // The monthly rate for figures valued per day off the monthly basic (unpaid leave, absence): the rates
 // weighted by the days each was paid. With no payable day the rate in force at the end applies.
 const rate=paidDays>0?round2(segments.reduce((s,x)=>s+x.rate*x.days,0)/paidDays):parts[parts.length-1].rate;
 return {segments,amount,rate};
}
/** Reads the `basicSegments` stamp a payslip carries. Anything malformed reads as no breakdown. */
export function readPayrollBasicSegments(statutory:unknown):PayrollBasicSegment[]{
 const raw=(statutory as {basicSegments?:unknown}|null)?.basicSegments;
 if(!Array.isArray(raw))return [];
 const date=/^\d{4}-\d{2}-\d{2}$/;
 const ok=raw.every((x)=>x&&typeof x==='object'&&date.test(String((x as PayrollBasicSegment).from))&&date.test(String((x as PayrollBasicSegment).to))&&['rate','days','divisor','amount'].every((k)=>Number.isFinite(Number((x as Record<string,unknown>)[k]))));
 return ok?raw.map((x:PayrollBasicSegment)=>({from:x.from,to:x.to,rate:Number(x.rate),days:Number(x.days),divisor:Number(x.divisor),amount:Number(x.amount)})):[];
}
export function eligibleWorkingDays(
  payPeriod: string,
  hiredOn: string,
  terminatedOn: string | null,
  holidays: Set<string>,
): number {
  const [year, month1] = payPeriod.split('-').map(Number);
  const dim = daysInMonth(year, month1);
  const periodStart = `${payPeriod}-01`;
  const periodEnd = `${payPeriod}-${String(dim).padStart(2, '0')}`;
  const start = hiredOn > periodStart ? hiredOn : periodStart;
  const end = terminatedOn && terminatedOn < periodEnd ? terminatedOn : periodEnd;
  if (start > periodEnd || end < periodStart) return 0;
  let days = 0;
  for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += 86_400_000) {
    const d = new Date(t).toISOString().slice(0, 10);
    const iso = ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1; // 1=Mon … 7=Sun
    if (iso <= 5 && !holidays.has(d)) days++;
  }
  return days;
}


export const payrollRoundAmount = (n: number, method?: string | null): number => {
  switch (method) {
    case 'up':
      return Math.ceil(round2(n));
    case 'down':
      return Math.floor(round2(n));
    case 'nearest':
      return Math.round(round2(n));
    default:
      return round2(n);
  }
};

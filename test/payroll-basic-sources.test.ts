import {expect,it} from 'vitest';
import {eligibleWorkingDays,payrollBasicSplit,payrollRateBasic,readPayrollBasicSegments} from '../lib/payroll-basic';
import {payrollProrationRatio,payrollProrationFactor} from '../lib/payroll-proration';
it('counts the paid entity segment and excludes holidays across a leap-day month',()=>{
 expect(eligibleWorkingDays('2024-02','2024-02-26','2024-02-29',new Set(['2024-02-28']))).toBe(3);
 expect(payrollRateBasic(100,3)).toBe(300);
 expect(eligibleWorkingDays('2024-02','2024-03-01',null,new Set())).toBe(0);
});
// d8da094f — Basic Salary split by rate, the standard for every monthly-rated employee.
const rec=(basic:number,validFrom:string)=>({basic,validFrom});
/** Contiguous records as the compensation writers store them: each ends (exclusive) where the next starts. */
const chain=(...rs:{basic:number;validFrom:string}[])=>rs.map((r,i)=>({...r,validTo:rs[i+1]?.validFrom??null}));
const sum=(xs:{days:number}[])=>xs.reduce((s,x)=>s+x.days,0);
it("pays the reporter's November example part by part: 22,000 to the 3rd, 24,150 from the 4th",()=>{
 const split=payrollBasicSplit(chain(rec(22000,'2026-05-04'),rec(24150,'2026-11-04')),'2026-11','2026-05-04',null)!;
 expect(split.segments).toEqual([
  {from:'2026-11-01',to:'2026-11-03',rate:22000,days:3,divisor:30,amount:2200},
  {from:'2026-11-04',to:'2026-11-30',rate:24150,days:27,divisor:30,amount:21735},
 ]);
 expect(split.amount).toBe(23935);
 expect(split.rate).toBe(23935);
});
it('keeps the old calendar result for a single mid-month change and declines a single-rate month',()=>{
 expect(payrollBasicSplit(chain(rec(3100,'2026-01-01'),rec(6200,'2026-05-16')),'2026-05','2026-01-01',null)!.amount).toBe(4700);
 expect(payrollBasicSplit(chain(rec(3100,'2026-05-01')),'2026-05','2026-01-01',null)).toBeUndefined();
 // A change on the first day of the month is a single rate for the whole month.
 expect(payrollBasicSplit(chain(rec(3100,'2026-01-01'),rec(6200,'2026-05-01')),'2026-05','2026-01-01',null)).toBeUndefined();
 // An allowance-only revision keeps the same Basic Salary and must not split the month.
 expect(payrollBasicSplit(chain(rec(3100,'2026-01-01'),rec(3100,'2026-05-16')),'2026-05','2026-01-01',null)).toBeUndefined();
 // A change after the month is not in this month.
 expect(payrollBasicSplit(chain(rec(3100,'2026-01-01'),rec(6200,'2026-06-02')),'2026-05','2026-01-01',null)).toBeUndefined();
});
it('splits at every change in the month, counting each day exactly once',()=>{
 const split=payrollBasicSplit(chain(rec(3000,'2025-01-01'),rec(3300,'2026-11-11'),rec(3600,'2026-11-21')),'2026-11','2025-01-01',null)!;
 expect(split.segments.map(s=>[s.from,s.to,s.rate,s.days])).toEqual([
  ['2026-11-01','2026-11-10',3000,10],['2026-11-11','2026-11-20',3300,10],['2026-11-21','2026-11-30',3600,10]]);
 expect(sum(split.segments)).toBe(30);
 expect(split.amount).toBe(3300);
});
it('starts on the joining date and stops on the last payable date in the same month',()=>{
 const joiner=payrollBasicSplit(chain(rec(3000,'2026-11-10'),rec(3600,'2026-11-21')),'2026-11','2026-11-10',null)!;
 expect(joiner.segments.map(s=>[s.from,s.to,s.days])).toEqual([['2026-11-10','2026-11-20',11],['2026-11-21','2026-11-30',10]]);
 expect(joiner.amount).toBe(1100+1200);
 const leaver=payrollBasicSplit(chain(rec(3000,'2025-01-01'),rec(3600,'2026-11-11')),'2026-11','2025-01-01','2026-11-20')!;
 expect(leaver.segments.map(s=>[s.from,s.to,s.days])).toEqual([['2026-11-01','2026-11-10',10],['2026-11-11','2026-11-20',10]]);
 expect(leaver.amount).toBe(1000+1200);
 // A change after the leaving date is not paid.
 expect(payrollBasicSplit(chain(rec(3000,'2025-01-01'),rec(3600,'2026-11-25')),'2026-11','2025-01-01','2026-11-20')).toBeUndefined();
});
it("uses the policy's divisor and day counting, and parts never add up to more than the month",()=>{
 // Working days, Monday to Friday, November 2026 has 21; the change on Monday 16th splits 10 + 11.
 const work=payrollBasicSplit(chain(rec(2100,'2025-01-01'),rec(4200,'2026-11-16')),'2026-11','2025-01-01',null,{workingDayBasis:{roster:[1,2,3,4,5],holidays:new Set()}})!;
 expect(work.segments.map(s=>[s.days,s.divisor])).toEqual([[10,21],[11,21]]);
 expect(work.amount).toBe(1000+2200);
 // A fixed 26-day divisor counted on calendar days caps the month at 26 days, exactly like a single rate.
 const fixed=payrollBasicSplit(chain(rec(2600,'2025-01-01'),rec(5200,'2026-11-11')),'2026-11','2025-01-01',null,{divisorDays:26})!;
 expect(fixed.segments.map(s=>[s.days,s.divisor])).toEqual([[10,26],[16,26]]);
 expect(sum(fixed.segments)).toBe(26);
 expect(fixed.amount).toBe(1000+3200);
 // Equal rates either side of a change: the parts add up to exactly the single-rate month.
 expect(payrollBasicSplit(chain(rec(2600,'2025-01-01'),rec(5200,'2026-11-11'),rec(2600,'2026-11-21')),'2026-11','2025-01-01',null,{divisorDays:26})!.segments.map(s=>s.days)).toEqual([10,10,6]);
});
it('cuts the salary cut-off window, not the calendar month',()=>{
 const split=payrollBasicSplit(chain(rec(3000,'2025-01-01'),rec(6000,'2026-11-01')),'2026-11','2025-01-01',null,{window:{start:'2026-10-26',end:'2026-11-25'}})!;
 expect(split.segments.map(s=>[s.from,s.to,s.days,s.divisor])).toEqual([['2026-10-26','2026-10-31',6,31],['2026-11-01','2026-11-25',25,31]]);
 expect(split.amount).toBe(Math.round((3000*6/31)*100)/100+Math.round((6000*25/31)*100)/100);
});
it("keeps today's figure when the records do not cover every paid day exactly once",()=>{
 const gap=[{basic:3000,validFrom:'2025-01-01',validTo:'2026-11-10'},{basic:3600,validFrom:'2026-11-15',validTo:null}];
 expect(payrollBasicSplit(gap,'2026-11','2025-01-01',null)).toBeUndefined();
 const overlap=[{basic:3000,validFrom:'2025-01-01',validTo:null},{basic:3600,validFrom:'2026-11-15',validTo:null}];
 expect(payrollBasicSplit(overlap,'2026-11','2025-01-01',null)).toBeUndefined();
 // The first record starts after the first paid day: no record covers 1 to 4 November.
 expect(payrollBasicSplit(chain(rec(3000,'2026-11-05'),rec(3600,'2026-11-15')),'2026-11','2025-01-01',null)).toBeUndefined();
 // The last record ends before the paid window does.
 expect(payrollBasicSplit([{basic:3000,validFrom:'2025-01-01',validTo:'2026-11-15'},{basic:3600,validFrom:'2026-11-15',validTo:'2026-11-25'}],'2026-11','2025-01-01',null)).toBeUndefined();
 // A record that ends before the paid window starts is ignored, not treated as a gap.
 const before=[{basic:2000,validFrom:'2024-01-01',validTo:'2025-01-01'},...chain(rec(3000,'2025-01-01'),rec(3600,'2026-11-16'))];
 expect(payrollBasicSplit(before,'2026-11','2024-01-01',null)!.amount).toBe(1500+1800);
 // A leaver whose record closes the day after the last payable date is fully covered.
 expect(payrollBasicSplit([{basic:3000,validFrom:'2025-01-01',validTo:'2026-11-11'},{basic:3600,validFrom:'2026-11-11',validTo:'2026-11-21'}],'2026-11','2025-01-01','2026-11-20')!.amount).toBe(1000+1200);
});
it('reads only a well-formed basicSegments stamp',()=>{
 const segments=[{from:'2026-11-01',to:'2026-11-03',rate:22000,days:3,divisor:30,amount:2200}];
 expect(readPayrollBasicSegments({basicSegments:segments})).toEqual(segments);
 expect(readPayrollBasicSegments({})).toEqual([]);
 expect(readPayrollBasicSegments(null)).toEqual([]);
 expect(readPayrollBasicSegments({basicSegments:[{from:'x',to:'2026-11-03',rate:1,days:1,divisor:1,amount:1}]})).toEqual([]);
});
it('keeps exact proration counts and the legacy quotient identical for cutoff and working-day windows',()=>{
 const options={window:{start:'2024-02-26',end:'2024-03-25'},workingDayBasis:{roster:[1,2,3,4,5],holidays:new Set(['2024-03-01'])}};
 const ratio=payrollProrationRatio('2024-03','2024-03-04','2024-03-08',options);expect(ratio).toEqual({numerator:5,denominator:20});
 expect(payrollProrationFactor('2024-03','2024-03-04','2024-03-08',options)).toBe(0.25);
});

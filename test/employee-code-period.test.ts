/**
 * Board a1412a3d — the pure Employee ID resolver (lib/employee-code-period.ts). One ID may name several periods of
 * ONE person; a dated row belongs to the period current on its date, an undated row to the newest period, and two
 * different people behind one key are ambiguous, never a silent pick. Fictional data only.
 */
import {describe,expect,it} from 'vitest';
import {chooseEmployeeCodePeriod,chooseEmployeeCodePeriodForRange,EmployeeCodeIndex,periodFactsOf,periodFactsOfEmploymentRow,type EmployeeCodePeriodFacts} from '../lib/employee-code-period';

type Row={id:string;personId:string|null;code:string;periodEnd:string|null;periodOrder:string|null};
// One person, three periods sharing FIC0067: 2018-2019, 2021-2023 (ended by a Last Working Date), and the open one.
const first:Row={id:'emp-1',personId:'p-1',code:'FIC0067',periodEnd:'2019-06-30',periodOrder:'20180101000000000000'};
const second:Row={id:'emp-2',personId:'p-1',code:'FIC0067',periodEnd:'2023-03-31',periodOrder:'20210101000000000000'};
const current:Row={id:'emp-3',personId:'p-1',code:'FIC0067',periodEnd:null,periodOrder:'20240101000000000000'};
const other:Row={id:'emp-9',personId:'p-2',code:'FIC0100',periodEnd:null,periodOrder:'20200101000000000000'};
const facts=(r:Row):EmployeeCodePeriodFacts=>periodFactsOf(r);

describe('chooseEmployeeCodePeriod',()=>{
  it('a single candidate is the answer, whatever the date',()=>{
    expect(chooseEmployeeCodePeriod([other],'1990-01-01',facts)).toBe(other);
    expect(chooseEmployeeCodePeriod([other],null,facts)).toBe(other);
  });
  it('no candidates resolve to nothing',()=>{
    expect(chooseEmployeeCodePeriod([],'2024-01-01',facts)).toBeUndefined();
  });
  it('an undated row belongs to the newest (open) period, whatever order the rows were read in',()=>{
    for(const order of [[first,second,current],[current,second,first],[second,current,first]])
      expect(chooseEmployeeCodePeriod(order,null,facts)).toBe(current);
  });
  it('a dated row belongs to the period current on that date, the end day included',()=>{
    const rows=[current,first,second];
    expect(chooseEmployeeCodePeriod(rows,'2018-05-01',facts)).toBe(first);
    expect(chooseEmployeeCodePeriod(rows,'2019-06-30',facts)).toBe(first);   // the last day is still the old period
    expect(chooseEmployeeCodePeriod(rows,'2022-02-15',facts)).toBe(second);
    expect(chooseEmployeeCodePeriod(rows,'2023-03-31',facts)).toBe(second);
    expect(chooseEmployeeCodePeriod(rows,'2024-07-01',facts)).toBe(current);
  });
  it('a date in the gap between two periods belongs to the period that followed',()=>{
    expect(chooseEmployeeCodePeriod([first,second,current],'2020-01-01',facts)).toBe(second);
    expect(chooseEmployeeCodePeriod([first,second,current],'2023-06-01',facts)).toBe(current);
  });
  it('when every period has ended, a date after the last one (or no date) belongs to the newest',()=>{
    const ended={...current,periodEnd:'2025-01-31'};
    expect(chooseEmployeeCodePeriod([first,second,ended],'2026-01-01',facts)).toBe(ended);
    expect(chooseEmployeeCodePeriod([first,second,ended],undefined,facts)).toBe(ended);
  });
  it('accepts a timestamp-shaped date and ignores a malformed one (treated as undated)',()=>{
    expect(chooseEmployeeCodePeriod([first,current],'2018-05-01T00:00:00Z',facts)).toBe(first);
    expect(chooseEmployeeCodePeriod([first,current],'01/05/2018',facts)).toBe(current);
  });
  it('two people behind one key are ambiguous, dated or not',()=>{
    const clash={...other,code:'FIC0067'};
    expect(chooseEmployeeCodePeriod([first,clash],null,facts)).toBe('ambiguous');
    expect(chooseEmployeeCodePeriod([first,clash],'2018-05-01',facts)).toBe('ambiguous');
  });
  it('a candidate without a person cannot be told apart from another period: ambiguous',()=>{
    expect(chooseEmployeeCodePeriod([first,{...second,personId:null}],null,facts)).toBe('ambiguous');
  });
  it('the same row read twice (two joins) is one candidate',()=>{
    expect(chooseEmployeeCodePeriod([other,{...other}],null,facts)).toEqual(other);
  });
  it('equal ends fall back to the creation stamp, then the id',()=>{
    const a={...first,id:'emp-a',periodEnd:'2020-01-01',periodOrder:'1'},b={...first,id:'emp-b',periodEnd:'2020-01-01',periodOrder:'2'};
    expect(chooseEmployeeCodePeriod([b,a],null,facts)).toBe(b);
    expect(chooseEmployeeCodePeriod([b,a],'2019-01-01',facts)).toBe(a);
    const c={...a,id:'emp-c',periodOrder:'1'};
    expect(chooseEmployeeCodePeriod([c,a],null,facts)).toBe(c);
  });
});

describe('EmployeeCodeIndex',()=>{
  const index=new EmployeeCodeIndex([first,other,current,second,{...other,id:'emp-blank',code:''}],r=>r.code.toLowerCase(),facts);
  it('indexes by the folded key and skips blank codes',()=>{
    expect([...index.keys()].sort()).toEqual(['fic0067','fic0100']);
    expect(index.has('fic0067')).toBe(true);
    expect(index.has('FIC0067')).toBe(false);
    expect(index.candidates('fic0067').map(r=>r.id)).toEqual(['emp-1','emp-3','emp-2']);
    expect(index.candidates('none')).toEqual([]);
  });
  it('resolves per row date without another read',()=>{
    expect(index.resolve('fic0067','2019-01-01')).toBe(first);
    expect(index.resolve('fic0067','2022-01-01')).toBe(second);
    expect(index.resolve('fic0067')).toBe(current);
    expect(index.resolve('fic0100','2001-01-01')).toBe(other);
    expect(index.resolve('missing')).toBeUndefined();
  });
  it('resolveOne turns an ambiguous key into nothing',()=>{
    const folded=new EmployeeCodeIndex([first,{...other,code:'fic0067'}],r=>r.code.toLowerCase(),facts);
    expect(folded.resolve('fic0067')).toBe('ambiguous');
    expect(folded.resolveOne('fic0067')).toBeUndefined();
    expect(index.resolveOne('fic0067','2019-01-01')).toBe(first);
  });
});

describe('two open periods of one person',()=>{
  it('are ambiguous: a kept Employee ID never produces them, so nothing can say which is meant',()=>{
    const concurrent:Row={...current,id:'emp-4',periodOrder:'20240601000000000000'};
    expect(chooseEmployeeCodePeriod([current,concurrent],'2024-07-01',facts)).toBe('ambiguous');
    expect(chooseEmployeeCodePeriod([first,current,concurrent],null,facts)).toBe('ambiguous');
    expect(chooseEmployeeCodePeriodForRange([current,concurrent],'2024-07-01','2024-07-31',r=>({...facts(r),start:'2024-01-01'}))).toBe('ambiguous');
  });
});

describe('chooseEmployeeCodePeriodForRange',()=>{
  type Ranged=Row&{periodStart:string|null};
  const a:Ranged={...first,periodStart:'2018-01-01'},b:Ranged={...second,periodStart:'2021-01-01'},c:Ranged={...current,periodStart:'2024-01-01'};
  const ranged=(r:Ranged)=>periodFactsOf(r);
  it('the one period overlapping the month is the answer',()=>{
    expect(chooseEmployeeCodePeriodForRange([a,b,c],'2022-05-01','2022-05-31',ranged)).toBe(b);
    expect(chooseEmployeeCodePeriodForRange([c,a,b],'2019-06-01','2019-06-30',ranged)).toBe(a);
    expect(chooseEmployeeCodePeriodForRange([a,b,c],'2024-02-01','2024-02-29',ranged)).toBe(c);
  });
  it('a month two periods overlap (a rehire inside it) is ambiguous',()=>{
    const early:Ranged={...a,periodEnd:'2021-01-10'};
    expect(chooseEmployeeCodePeriodForRange([early,b],'2021-01-01','2021-01-31',ranged)).toBe('ambiguous');
  });
  it('a month no period overlaps falls back to the single-date rule on its first day',()=>{
    expect(chooseEmployeeCodePeriodForRange([a,b,c],'2020-03-01','2020-03-31',ranged)).toBe(b);
  });
  it('without a full range it is the undated rule; one candidate or none answer directly',()=>{
    expect(chooseEmployeeCodePeriodForRange([a,b,c],null,'2022-05-31',ranged)).toBe(c);
    expect(chooseEmployeeCodePeriodForRange([b],'1990-01-01','1990-01-31',ranged)).toBe(b);
    expect(chooseEmployeeCodePeriodForRange([] as Ranged[],'2022-01-01','2022-01-31',ranged)).toBeUndefined();
  });
  it('two people behind one key are ambiguous',()=>{
    expect(chooseEmployeeCodePeriodForRange([a,{...other,periodStart:'2020-01-01'}],'2018-02-01','2018-02-28',ranged)).toBe('ambiguous');
  });
});

describe('periodFactsOfEmploymentRow',()=>{
  it('ends a period at the earliest exit date it carries and orders it by hire date',()=>{
    expect(periodFactsOfEmploymentRow({employmentId:'e-1',personId:'p-1',employeeCode:'FIC0067',resignationDate:'2023-02-01',lastWorkingDate:'2023-03-31',terminatedOn:null,hiredOn:'2021-01-04'}))
      .toEqual({id:'e-1',personId:'p-1',end:'2023-02-01',order:'2021-01-04',start:'2021-01-04'});
    expect(periodFactsOfEmploymentRow({employmentId:'e-2',personId:'p-1',employeeCode:'FIC0067',hiredOn:'2024-01-01'}).end).toBeNull();
  });
  it('without a person id the exact stored Employee ID stands in for the person, so case-folded twins stay two people',()=>{
    const rows=[{employmentId:'e-1',employeeCode:'FIC0067',terminatedOn:'2019-06-30',hiredOn:'2018-01-01'},{employmentId:'e-2',employeeCode:'FIC0067',hiredOn:'2024-01-01'}];
    const index=new EmployeeCodeIndex(rows,r=>r.employeeCode.toLowerCase(),periodFactsOfEmploymentRow);
    expect(index.resolve('fic0067')).toBe(rows[1]);
    expect(index.resolve('fic0067','2019-01-01')).toBe(rows[0]);
    const twins=new EmployeeCodeIndex([rows[1],{employmentId:'e-3',employeeCode:'fic0067',hiredOn:'2024-02-01'}],r=>r.employeeCode.toLowerCase(),periodFactsOfEmploymentRow);
    expect(twins.resolve('fic0067')).toBe('ambiguous');
  });
});

/** Board 77cc26d7, step 2 — whether what HR checked is still the answer. Pure.
 *
 * The close asks the check again for the dates it holds, and compares the whole answer: each date with its lines, the open items and the
 * allowances. The digest tells the two reasons apart: where it is different the attendance itself changed; where it is the same and the answer
 * is not, a setting did. What is stored is always what HR checked. */
import {isDeepStrictEqual} from 'node:util';
import type {CheckedAllowance,CheckedEmployee,CloseChange,CloseOpenItem} from '../../lib/attendance-close';

/** One date as the close finds it. held: this close marked it. closed: another close has it. marked: closed, and leave changed since.
 * `later`: it was closed after the check. */
export type CloseDay={state:'held'|'closed'|'marked';later:boolean};
export type CloseComparison={/** Null: nothing is different. */change:CloseChange|null;/** The allowance periods that can be stored. */store:{companyId:string;allowance:CheckedAllowance}[];/** And how many cannot be, with this close. */left:number};

const allowanceKey=(allowance:CheckedAllowance)=>`${allowance.policyId}|${allowance.from}`;
/** As the database gives a stored value back: without what JSON leaves out. */
const plain=<T,>(value:T):T=>JSON.parse(JSON.stringify(value)) as T;
const same=(a:unknown,b:unknown)=>isDeepStrictEqual(plain(a),plain(b));
const onlyIn=(items:readonly CloseOpenItem[],others:readonly CloseOpenItem[])=>items.filter(item=>!others.some(other=>same(item,other)));

/** One employee: `checked` and `now` are their rows, one for each company that employed them in the range. */
export function compareWithCheck(p:{checked:readonly CheckedEmployee[];now:readonly CheckedEmployee[];dayOf:(date:string)=>CloseDay|undefined;stored:(allowance:CheckedAllowance)=>boolean}):CloseComparison{
 const attendance=new Set<string>(),setting=new Set<string>(),store:CloseComparison['store']=[];let settings=false,left=0;
 const holds=p.checked.some(row=>row.days.some(day=>p.dayOf(day.date)?.state==='held'));
 // Nothing of this employee is being closed, so nothing can stay open: the allowance is only not stored.
 const another=()=>{if(holds)settings=true;else left++;};
 for(const row of p.checked){
  const now=p.now.find(other=>other.companyId===row.companyId),days=new Map(now?.days.map(day=>[day.date,day])),held=new Set<string>();
  for(const day of row.days){
   const state=p.dayOf(day.date)?.state;
   // Another close has the date already: it is left as it is.
   if(state==='closed'||state==='marked')continue;
   if(state!=='held'){attendance.add(day.date);continue;}
   held.add(day.date);
   const found=days.get(day.date);if(!found){setting.add(day.date);continue;}
   const {digest:before,...was}=day,{digest:after,...is}=found;
   if(before!==after)attendance.add(day.date);else if(!same(was,is))setting.add(day.date);
  }
  const ofHeld=(items:readonly CloseOpenItem[])=>items.filter(item=>item.date===null||held.has(item.date)),was=ofHeld(row.openItems),is=ofHeld(now?.openItems??[]);
  for(const item of [...onlyIn(was,is),...onlyIn(is,was)]){
   if(item.date===null)settings=true;
   // A clocking made without a connection waits beside the attendance, so the digest does not have it.
   else if(item.kind==='offline_waiting')attendance.add(item.date);
   else if(!attendance.has(item.date))setting.add(item.date);
  }
  const answers=new Map(now?.allowances.map(allowance=>[allowanceKey(allowance),allowance])),known=new Set(row.allowances.map(allowanceKey));
  for(const allowance of row.allowances){
   if(p.stored(allowance))continue;
   if(!allowance.dates.every(date=>{const state=p.dayOf(date)?.state;return state==='held'||state==='closed';}))left++;
   else if(same(allowance,answers.get(allowanceKey(allowance))??null))store.push({companyId:row.companyId,allowance});
   else another();
  }
  // A period HR was not shown: another close completed it meanwhile, or the policy is new.
  for(const allowance of answers.values())if(!known.has(allowanceKey(allowance))){if(allowance.dates.some(date=>p.dayOf(date)?.later))left++;else another();}
 }
 const change:CloseChange|null=attendance.size?{reason:'attendance',dates:[...attendance].sort()}:setting.size||settings?{reason:'setting',dates:[...setting].sort()}:null;
 return change?{change,store:[],left:0}:{change,store,left};
}

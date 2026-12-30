/** The cycle's final bands file: production's columns and order, one row a person, both axes side by side. */
import { defaultBand } from './rating-record-model';

export type FinalBandAxis={bg:string|null;bgDefault:boolean;group:string|null;groupDefault:boolean;lockedAt:Date|string|null;suggestion:{band:string|null;tie:readonly [string,string]|null}|null;final:string|null;finalDefault:boolean;remark:string;by:string;at:Date|string|null};
/** An axis the person is not on, or the cycle does not run, is null and its cells are blank. */
export type FinalBandRow={scope:string;chief:string;employeeCode:string;name:string;businessGroup:string;company:string;department:string;performance:FinalBandAxis|null;potential:FinalBandAxis|null};

const axisColumns=['BG CEO','Group Chief','Group Chief locked (MYT)','Suggested','Final band','Remark','Decided by','Decided at (MYT)'] as const;
export const finalBandHeaders:string[]=['Group Chief scope','Group Chief','Employee ID','Name','Business group','Business unit','Department',...axisColumns.map(c=>`Performance: ${c}`),...axisColumns.map(c=>`Potential: ${c}`)];
export const finalBandsHolds="Everyone in a Group Chief's scope this cycle, one row a person: the BG CEO's call, the Group Chief's, the suggestion the scope's mode makes, the final band and its remark, performance and potential side by side. Bands the Group Chief has not locked are not counted. A band marked (default) was filled in by the lock; nobody gave it.";

export const myt=(value:Date|string|null)=>value?new Date(new Date(value).getTime()+8*3600000).toISOString().slice(0,16).replace('T',' '):'';
const call=(band:string|null,filled:boolean)=>band?filled?defaultBand(band):band:'';
const axisCells=(a:FinalBandAxis|null)=>a?[call(a.bg,a.bgDefault),call(a.group,a.groupDefault),myt(a.lockedAt),a.suggestion?.band??a.suggestion?.tie?.join(' or ')??'',call(a.final,a.finalDefault),a.remark,a.by,myt(a.at)]:axisColumns.map(()=>'');
export const finalBandExportRow=(r:FinalBandRow)=>[r.scope,r.chief,r.employeeCode,r.name,r.businessGroup,r.company,r.department,...axisCells(r.performance),...axisCells(r.potential)];
const keys=['scope','businessGroup','company','department','name','employeeCode'] as const;
export const sortFinalBandRows=(rows:FinalBandRow[])=>[...rows].sort((a,b)=>{for(const k of keys){const order=a[k].localeCompare(b[k]);if(order)return order;}return 0;});

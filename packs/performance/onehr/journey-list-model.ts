/** The left list of a part (_journey_nav.html): one row a card, what is left on top, what is done folded. */
import type { PerformanceWorkspaceItem } from './service';

export type ListItem=Pick<PerformanceWorkspaceItem,'key'|'title'|'view'|'module'|'stage'|'state'|'locked'|'count'|'relationship'>;
export type ListLine={kind:'answered'|'filled';answered:number;total:number}|{kind:'relationship';value:string}|{kind:'submitted'|'done'|'waiting'|'locked'|'review'|'fill'};
/** A panel row says who the colleague is to the person; the rater's list says who the person is to the rater. */
const MIRROR:Record<string,string>={line_manager:'direct_report',matrix_manager:'matrix_report',direct_report:'line_manager',peer:'peer'};
export const relationToRater=(relationship:string)=>MIRROR[relationship]??null;

export function listLine(item:ListItem):ListLine {
  const relation=item.stage==='feedback'&&item.relationship?relationToRater(item.relationship):null;
  if(relation)return {kind:'relationship',value:relation};
  if(item.locked||item.state==='later')return {kind:'locked'};
  if(item.state==='done')return {kind:item.view==='mine'?'submitted':'done'};
  if(item.state==='waiting')return {kind:'waiting'};
  if(item.count)return {kind:item.module==='pm'?'filled':'answered',...item.count};
  return {kind:item.view==='mine'?'fill':'review'};
}
/** Colleagues and reports show as people (initials); one's own card shows as a dot. */
export const isPersonRow=(item:Pick<ListItem,'view'|'stage'|'module'>)=>item.module!=='cal'&&(item.view!=='mine'||item.stage==='feedback');
export const initials=(name:string)=>{const w=name.trim().split(/\s+/).filter(Boolean);return ((w[0]?.[0]??'')+(w.length>1?w[w.length-1][0]:'')).toUpperCase();};

export type ListGroups<T>={done:number;total:number;turn:T[];waiting:T[];later:T[];finished:T[]};
export function listGroups<T extends Pick<ListItem,'state'>>(items:T[]):ListGroups<T> {
  const of=(s:ListItem['state'])=>items.filter(i=>i.state===s),finished=of('done');
  return {done:finished.length,total:items.length,turn:of('open'),waiting:of('waiting'),later:of('later'),finished};
}

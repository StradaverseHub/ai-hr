/** The left list of a part (_journey_nav.html): one row a card, what is left on top, what is done folded. */
import { UP_NEXT, type JourneyQueue, type QueueRow } from './competency-journey-model';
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

export type ListWords<T>={progress:(done:number,total:number)=>string;line:(item:T)=>string;turnKey?:string;summary:{open:string;done:string};title:string};
/** Where the reader is in a part's list, the shape the left panel draws (app.py _nq_build / _team_queue): the card on
 * screen with its neighbours, the reader's own turn from there round to the start, then what waits, is not open yet and
 * is done. Works from the rows already read. */
export function listQueue<T extends ListItem>(items:T[],current:string|undefined,words:ListWords<T>):JourneyQueue|null {
  if(!items.length)return null;
  const g=listGroups(items),state=(i:T):QueueRow['state']=>i.state==='open'?'turn':i.state==='done'?'done':'waiting';
  const rows=new Map(items.map(i=>[i.key,{id:i.key,name:i.title,line:words.line(i),state:state(i)} as QueueRow]));
  const of=(list:T[])=>list.map(i=>rows.get(i.key)!),all=of(items);
  const at=all.findIndex(r=>r.id===current),turn=of(g.turn);
  const start=at<0?turn[0]??all.find(r=>r.state!=='done')??null:null;
  const lead=at<0?start:all[at],k=lead?turn.indexOf(lead):-1;
  const up=k<0?turn:[...turn.slice(k+1),...turn.slice(0,k)];
  return {
    progress:words.progress(g.done,g.total),
    on:at<0?{id:'',name:words.title,line:'',state:'turn'}:all[at],
    prev:at>0?all[at-1]:null,next:at>=0?all[at+1]??null:null,
    up:up.slice(0,UP_NEXT),more:up.slice(UP_NEXT),done:of(g.finished),waiting:of(g.waiting),later:of(g.later),
    segs:all.map(r=>({state:r.state,here:r.id===current,name:r.name})),
    toDo:turn.length,turnKey:words.turnKey,people:isPersonRow(items[0]),openDone:g.done===g.total,
    summary:at<0?{text:start?words.summary.open:words.summary.done,start}:undefined,
  };
}

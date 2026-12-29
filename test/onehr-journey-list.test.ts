import { describe, expect, it, vi } from 'vitest';
import { competencyCount, kpiCount, workspaceStatusTx } from '@/packs/performance/onehr/journey-status';
import { initials, listGroups, listLine, listQueue, type ListItem } from '@/packs/performance/onehr/journey-list-model';

const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const item=(over:Partial<ListItem>={}):ListItem=>({key:'k',title:'Aisyah Rahman',view:'mine',module:'tm',stage:'competency',state:'open',locked:false,...over});

describe('what is filled in',()=>{
  const kpis=[{id:id(1),actual:null},{id:id(2),actual:null},{id:id(3),actual:null,hrOwned:true}] as unknown as Parameters<typeof kpiCount>[0];
  it('counts KPI lines with a figure in the draft and those HR owns',()=>{
    expect(kpiCount(kpis,false)).toEqual({answered:1,total:3});
    expect(kpiCount(kpis,false,{kind:'results',lines:[{id:id(1),actual:0,note:''},{id:id(2),actual:null,note:''}],remark:''})).toEqual({answered:2,total:3});
    expect(kpiCount(kpis,true)).toEqual({answered:3,total:3});
  });
  it('counts statements answered in the draft or for good, and not another kind of draft',()=>{
    const rows=[{id:'a',self:'yes'},{id:'b',self:null},{id:'c',self:null}] as unknown as Parameters<typeof competencyCount>[0];
    expect(competencyCount(rows,{kind:'competency_self',answers:{b:{answer:'no',remark:''},c:{answer:null,remark:''}},remark:''})).toEqual({answered:2,total:3});
    expect(competencyCount(rows,{kind:'competency_manager',answers:{b:{answer:'yes',remark:''}},remark:''})).toEqual({answered:1,total:3});
  });
});
describe('the reads',()=>{
  const tx=(results:unknown[][])=>{const select=vi.fn(()=>({from:()=>({where:async()=>results.shift()??[]})}));return {select} as unknown as Parameters<typeof workspaceStatusTx>[0]&{select:typeof select};};
  const ctx={tenantId:id(9),userId:id(8)} as Parameters<typeof workspaceStatusTx>[1];
  it('takes two reads for a hundred people, and none for nobody',async()=>{
    const rows=Array.from({length:100},(_,n)=>({reviewId:id(n),employmentId:id(n+200),self:n===0,planYear:2027}));
    const t=tx([[{employmentId:id(250),year:2027,status:'closed'}],[{reviewId:id(0),kind:'competency_self',payload:{kind:'competency_self',answers:{},remark:''}}]]);
    const status=await workspaceStatusTx(t,ctx,rows);
    expect(t.select).toHaveBeenCalledTimes(2);
    expect(status.plan(id(250),2027)).toBe('closed');expect(status.plan(id(250),2026)).toBeNull();
    expect(status.draft(id(0),'competency_self')?.kind).toBe('competency_self');expect(status.draft(id(0),'results')).toBeUndefined();
    const none=tx([]);await workspaceStatusTx(none,ctx,[]);expect(none.select).not.toHaveBeenCalled();
  });
  it('reads no draft when none of the reviews is the reader\'s own',async()=>{
    const t=tx([]);await workspaceStatusTx(t,ctx,[{reviewId:id(1),employmentId:id(2),self:false,planYear:null}]);expect(t.select).not.toHaveBeenCalled();
  });
});
describe('a row',()=>{
  it('says how far one\'s own card is, then that it is submitted',()=>{
    expect(listLine(item({count:{answered:3,total:5}}))).toEqual({kind:'answered',answered:3,total:5});
    expect(listLine(item({module:'pm',stage:'results',count:{answered:1,total:4}}))).toMatchObject({kind:'filled'});
    expect(listLine(item({state:'done',count:{answered:5,total:5}}))).toEqual({kind:'submitted'});
    expect(listLine(item({view:'team',state:'done'}))).toEqual({kind:'done'});
    expect(listLine(item({locked:true,state:'later'}))).toEqual({kind:'locked'});
  });
  it('says who the person is to the rater, not the other way round',()=>{
    expect(listLine(item({stage:'feedback',relationship:'line_manager'}))).toEqual({kind:'relationship',value:'direct_report'});
    expect(listLine(item({stage:'feedback',relationship:'direct_report'}))).toEqual({kind:'relationship',value:'line_manager'});
    expect(listLine(item({stage:'feedback',relationship:'matrix_manager'}))).toEqual({kind:'relationship',value:'matrix_report'});
    expect(listLine(item({stage:'feedback',relationship:'peer',state:'done'}))).toEqual({kind:'relationship',value:'peer'});
  });
  it('groups by who has the next move',()=>{
    const g=listGroups([item({state:'done'}),item(),item({state:'waiting'})]);
    expect([g.done,g.total,g.turn.length,g.waiting.length]).toEqual([1,3,1,1]);
    expect(initials('Aisyah binti Rahman')).toBe('AR');
  });
});

describe('where the reader is',()=>{
  const words={progress:(d:number,t:number)=>`${d}/${t}`,line:()=>'x',summary:{open:'open',done:'done'},title:'Team'};
  const items=[item({key:'a'}),item({key:'b',state:'waiting'}),item({key:'c'}),item({key:'d',state:'later'}),item({key:'e',state:'done'})];
  const ids=(rows:{id:string}[])=>rows.map(r=>r.id);
  it('lists only the reader\'s turn as up next, wrapping round, with the rest apart',()=>{
    const q=listQueue(items,'c',words)!;
    expect(ids(q.up)).toEqual(['a']);expect(q.toDo).toBe(2);expect(q.progress).toBe('1/5');
    expect([ids(q.waiting),ids(q.later!),ids(q.done)]).toEqual([['b'],['d'],['e']]);
    expect([q.prev?.id,q.next?.id,q.summary]).toEqual(['b','d',undefined]);
  });
  it('starts on the first turn, then on what is still open, then says all done',()=>{
    expect(listQueue(items,undefined,words)!.summary).toMatchObject({text:'open',start:{id:'a'}});
    expect(listQueue([item({key:'b',state:'waiting'})],undefined,words)!.summary).toMatchObject({text:'open',start:{id:'b'}});
    expect(listQueue([item({key:'e',state:'done'})],undefined,words)).toMatchObject({summary:{text:'done',start:null},openDone:true});
    expect(listQueue([],undefined,words)).toBeNull();
  });
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JourneyQueuePanel } from '@/app/performance/journey/journey-queue';
import type { JourneyQueue, QueueRow } from '@/packs/performance/onehr/competency-journey-model';

afterEach(cleanup);
const row=(id:string,name:string,state:QueueRow['state']):QueueRow=>({id,name,line:`line ${id}`,state});
const mine=row('a','Employee One','turn'),late=row('b','Employee Two','waiting'),closed=row('c','Employee Four','done');
const team:JourneyQueue={progress:'1 of 3 done',on:row('summary','Team summary','turn'),prev:null,next:mine,up:[mine],more:[],done:[closed],waiting:[late],
  segs:[mine,late,closed].map(r=>({state:r.state,name:r.name,here:false})),toDo:1,turnKey:'yours',people:true,summary:{text:'Or go one at a time:',start:mine}};

describe('the queue of a team part',()=>{
  it('keeps who has not submitted out of the to do, in a closed Waiting fold above Done',()=>{
    render(<JourneyQueuePanel title="Competency" queue={team} onGo={()=>{}}/>);
    const bar=screen.getByRole('img',{name:'3 in all: 1 yours, 1 waiting, 1 done; Team summary on screen'});
    expect([...bar.children].map(i=>/amber|emerald|muted/.exec(i.className)?.[0])).toEqual(['amber','muted','emerald']);
    const folds=[...document.querySelectorAll('details')];
    expect(folds.map(f=>[f.open,f.querySelector('summary')!.textContent])).toEqual([[false,'Waiting1'],[false,'Done1']]);
    expect(within(folds[0]).getByTitle('Employee Two')).toBeTruthy();
    expect(screen.getAllByTitle('Employee One').map(e=>e.textContent).join()).toContain('EOEmployee Oneline a');
  });
  it('offers one Start on the summary and no Previous or Next',()=>{
    const go=vi.fn();render(<JourneyQueuePanel title="Competency" queue={team} onGo={go}/>);
    expect(screen.queryByText(/Previous|Next/,{selector:'button'})).toBeNull();
    expect(screen.queryByText('On screen')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Start with Employee One'}));
    expect(go).toHaveBeenCalledWith('a');
  });
});

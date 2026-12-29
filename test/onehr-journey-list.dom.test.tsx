// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { JourneyList } from '@/app/performance/journey/journey-list';
import type { ListItem } from '@/packs/performance/onehr/journey-list-model';

afterEach(cleanup);
const item=(key:string,title:string,over:Partial<ListItem>={}):ListItem=>({key,title,view:'team',module:'tm',stage:'competency',state:'open',locked:false,...over});
const show=(items:ListItem[],current?:string)=>render(<JourneyList title="Competency assessment" items={items} current={current} href={i=>`/x?review=${i.key}`} relationships={{direct_report:'Direct report'}}/>);

describe('the left list',()=>{
  it('shows what is left with its status and folds what is done',()=>{
    show([item('a','Aisyah Rahman'),item('b','Badrul Hisham',{state:'done'}),item('c','Chong Wei',{state:'waiting'})],'a');
    expect(screen.getByRole('img',{name:'1 of 3 done'}).children).toHaveLength(3);
    const here=screen.getByRole('link',{name:/Aisyah/});
    expect(here.getAttribute('aria-current')).toBe('page');expect(here.getAttribute('href')).toBe('/x?review=a');
    const folds=[...document.querySelectorAll('details')];
    expect(folds.map(f=>[f.open,f.querySelector('summary')!.textContent])).toEqual([[false,'Waiting 1'],[false,'Done 1']]);
    expect(within(folds[0]).getByText('Chong Wei')).toBeTruthy();expect(within(folds[1]).getByText('Badrul Hisham')).toBeTruthy();
    expect(document.querySelectorAll('a')).toHaveLength(3);
  });
  it('counts only the reader\'s own turn as to do, and what waits on others as waiting',()=>{
    show([item('a','Aisyah Rahman'),item('b','Badrul Hisham',{state:'done'}),item('c','Chong Wei',{state:'waiting'}),item('d','Devi Nair',{state:'later'})]);
    for(const words of ['1 done','1 yours','1 waiting','1 later'])expect(screen.getByText(words)).toBeTruthy();
    expect([...screen.getByRole('img',{name:'1 of 4 done'}).children].filter(i=>i.className.includes('amber'))).toHaveLength(1);
    cleanup();show([item('c','Chong Wei',{state:'waiting'})]);
    expect(screen.getByText('1 waiting')).toBeTruthy();expect(screen.queryByText(/yours$/)).toBeNull();
    expect(document.querySelector('[class*=amber]')).toBeNull();
  });
  it('opens the done list once nothing is left',()=>{
    show([item('b','Badrul Hisham',{state:'done',view:'mine'})]);
    expect(document.querySelector('details')!.open).toBe(true);expect(screen.getByText('Submitted')).toBeTruthy();
  });
  it('names the relationship on a 360 row and draws a long list as two lengths',()=>{
    show(Array.from({length:60},(_,n)=>item(`p${n}`,`Person ${n}`,{view:'mine',stage:'feedback',relationship:'line_manager',state:n<20?'done':'open'})));
    expect(screen.getAllByText('Direct report')).toHaveLength(60);
    expect(screen.getByRole('img',{name:'20 of 60 done'}).children).toHaveLength(2);
    expect(screen.getByText('Pending to assess')).toBeTruthy();
    for(const words of ['20 submitted','40 to assess'])expect(screen.getByText(words)).toBeTruthy();
  });
});

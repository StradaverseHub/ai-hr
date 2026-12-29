// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { JourneyList } from '@/app/performance/journey/journey-list';
import type { ListItem } from '@/packs/performance/onehr/journey-list-model';

afterEach(cleanup);
const item=(key:string,title:string,over:Partial<ListItem>={}):ListItem=>({key,title,view:'team',module:'tm',stage:'competency',state:'open',locked:false,...over});
const show=(items:ListItem[],current?:string)=>render(<JourneyList title="Competency assessment" items={items} current={current} href={i=>`/x?review=${i.key}`} relationships={{direct_report:'Direct report'}}/>);

const folds=()=>[...document.querySelectorAll('details')].map(f=>[f.open,f.querySelector('summary')!.textContent]);
const bar=(name:RegExp)=>[...screen.getByRole('img',{name}).children];

describe('the left list',()=>{
  it('shows the card on screen, what is next and folds what waits and what is done',()=>{
    show([item('a','Aisyah Rahman'),item('e','Elaine Goh'),item('c','Chong Wei',{state:'waiting'}),item('b','Badrul Hisham',{state:'done'})],'a');
    expect(screen.getByText('1 of 4 done')).toBeTruthy();expect(bar(/^4 in all/)).toHaveLength(4);
    expect(screen.getByText('On screen')).toBeTruthy();expect(screen.getByText('Up next')).toBeTruthy();
    expect(screen.getByRole('button',{name:/Previous/}).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('link',{name:'Next: Elaine Goh'}).getAttribute('href')).toBe('/x?review=e');
    expect(screen.getAllByRole('link',{name:/Elaine Goh/}).map(a=>a.getAttribute('href'))).toEqual(['/x?review=e','/x?review=e']);
    expect(folds()).toEqual([[false,'Waiting1'],[false,'Done1']]);
    expect(within(document.querySelectorAll('details')[0]).getByRole('link',{name:/Chong Wei/})).toBeTruthy();
  });
  it('counts only the reader\'s own turn, apart from what waits and what is not open',()=>{
    show([item('a','Aisyah Rahman'),item('b','Badrul Hisham',{state:'done'}),item('c','Chong Wei',{state:'waiting'}),item('d','Devi Nair',{state:'later'})],'c');
    for(const words of ['1 yours','1 waiting','1 later','1 done'])expect(screen.getByText(words)).toBeTruthy();
    expect(folds().map(f=>f[1])).toEqual(['Waiting1','Later1','Done1']);
    expect(screen.getByRole('link',{name:/Chong Wei/}).getAttribute('aria-current')).toBe('page');
    cleanup();show([item('c','Chong Wei',{state:'waiting'})],'c');
    expect(screen.getByText('1 waiting')).toBeTruthy();expect(screen.queryByText(/yours$/)).toBeNull();
    expect(document.querySelector('[class*=amber]')).toBeNull();
  });
  it('offers Start when no card is on screen',()=>{
    show([item('b','Badrul Hisham',{state:'done'}),item('a','Aisyah Rahman')]);
    expect(screen.getByRole('link',{name:'Start with Aisyah Rahman'}).getAttribute('href')).toBe('/x?review=a');
  });
  it('opens the done list once nothing is left',()=>{
    show([item('b','Badrul Hisham',{state:'done',view:'mine'})],'b');
    expect(document.querySelector('details')!.open).toBe(true);expect(screen.getAllByText('Submitted').length).toBeGreaterThan(0);
  });
  it('names the relationship on a 360 row and joins the marks of a long list',()=>{
    show(Array.from({length:60},(_,n)=>item(`p${n}`,`Person ${n}`,{view:'mine',stage:'feedback',relationship:'line_manager',state:n<20?'open':'done'})),'p0');
    expect(screen.getAllByText('Direct report').length).toBeGreaterThan(20);
    expect(bar(/^60 in all/)).toHaveLength(3);
    for(const words of ['40 done','20 to assess'])expect(screen.getByText(words)).toBeTruthy();
    expect(screen.getByText('+16 more')).toBeTruthy();
  });
});

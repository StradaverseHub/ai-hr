import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import messages from '../messages/en.json';
import {EmployeeScopePanel} from '../components/collapsible-employee-panel';
import type {EmployeeChoice,EmployeeChoicePage} from '../lib/employee-choice';
const push=vi.fn();vi.mock('next/navigation',()=>({useRouter:()=>({push})}));
const row=(n:number):EmployeeChoice=>({employmentId:'e'+n,name:'Employee '+n,employeeCode:'CODE'+n,company:'Company A',companyId:'co-a',department:'Operations',departmentId:'dept-a',businessUnit:'HQ',businessUnitId:'bu-a',status:'active'});
function page(offset=0,query=''):EmployeeChoicePage{return{contextId:'native-snapshot',rows:[row(offset+1)],selected:row(99),total:50,offset,limit:25,
 filters:{query,companyId:'',businessUnitId:'',departmentId:'',status:''},labelMode:'names',companyOptions:[{id:'co-a',name:'Company A'}],businessUnitOptions:[{id:'bu-a',name:'HQ'}],departmentOptions:[{id:'dept-a',name:'Operations'}],allDepartmentOptions:[{id:'dept-a',name:'Operations'}]};}
const mount=(initial=page())=>render(<NextIntlClientProvider locale="en" messages={messages}><EmployeeScopePanel remote={{initial}} selectedId="e99" basePath="/attendance/individual" selectParam="emp" preserve={{from:'2026-07-01',to:'2026-07-31'}}/></NextIntlClientProvider>);
beforeEach(()=>{push.mockClear();window.history.replaceState(null,'','/attendance/individual');});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.useRealTimers();});
it('renders native pages and navigates with the existing selection/filter contract without a whole population',async()=>{
 const fetcher=vi.fn().mockResolvedValue({ok:true,json:async()=>page(25)});vi.stubGlobal('fetch',fetcher);mount();
 expect(screen.getByText('Employee 1')).toBeTruthy();expect(fetcher).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Next'}));
 await screen.findByText('Employee 26');expect(fetcher).toHaveBeenCalledOnce();
 const [url,request]=fetcher.mock.calls[0];expect(url).toBe('/api/employee-choices');expect(request.method).toBe('POST');
 expect(JSON.parse(request.body)).toMatchObject({offset:25,selectedId:'e99'});
 fireEvent.click(screen.getByRole('button',{name:/Employee 26/}));
 const destination=new URL(push.mock.calls[0][0],'https://fixture.invalid');expect(destination.searchParams.get('emp')).toBe('e26');expect(destination.searchParams.get('from')).toBe('2026-07-01');
 expect(destination.searchParams.has('query')).toBe(false);expect(destination.searchParams.has('pickerQ')).toBe(false);
});
it('retains an explicitly supplied initial page and private search without a duplicate request',()=>{
 const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);mount(page(25,'needle'));
 expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('needle');
 expect(screen.getByText('Employee 26')).toBeTruthy();expect(fetcher).not.toHaveBeenCalled();
 expect(window.location.search).toBe('');
});
it('debounces search in a POST body, aborts superseded work and ignores late results',async()=>{
 const reads:{resolve:(value:unknown)=>void;signal:AbortSignal;body:string}[]=[];
 vi.stubGlobal('fetch',vi.fn((_url:string,request:RequestInit)=>new Promise(resolve=>reads.push({resolve,signal:request.signal!,body:String(request.body)}))));
 mount();const input=screen.getByRole('searchbox');fireEvent.change(input,{target:{value:'PRIVATE ALPHA'}});
 await waitFor(()=>expect(reads).toHaveLength(1));
 expect(window.location.search).toBe('');expect(JSON.parse(reads[0].body).query).toBe('PRIVATE ALPHA');
 fireEvent.change(input,{target:{value:'PRIVATE BETA'}});await waitFor(()=>expect(reads).toHaveLength(2));expect(reads[0].signal.aborted).toBe(true);
 const second=page(0,'PRIVATE BETA');second.rows=[{...row(2),name:'Fresh result'}];
 await act(async()=>reads[1].resolve({ok:true,json:async()=>second}));await screen.findByText('Fresh result');
 const first=page(0,'PRIVATE ALPHA');first.rows=[{...row(1),name:'Stale result'}];
 await act(async()=>reads[0].resolve({ok:true,json:async()=>first}));expect(screen.queryByText('Stale result')).toBeNull();expect(screen.getByText('Fresh result')).toBeTruthy();
});
it('shows a retryable read failure rather than a false empty list',async()=>{
 const fetcher=vi.fn().mockRejectedValueOnce(Error('PRIVATE_DRIVER_ERROR')).mockResolvedValueOnce({ok:true,json:async()=>page(0,'needle')});vi.stubGlobal('fetch',fetcher);mount();
 fireEvent.change(screen.getByRole('searchbox'),{target:{value:'needle'}});
 expect(await screen.findByRole('alert')).toBeTruthy();expect(screen.queryByText('No employees match your filters.')).toBeNull();expect(document.body.textContent).not.toContain('PRIVATE_DRIVER_ERROR');
 fireEvent.click(screen.getByRole('button',{name:'Retry'}));await screen.findByText('Employee 1');expect(fetcher).toHaveBeenCalledTimes(2);
});

it('uses an explicit module endpoint while preserving default consumers and navigation context',async()=>{
 const fetcher=vi.fn().mockResolvedValue({ok:true,json:async()=>page(25)});vi.stubGlobal('fetch',fetcher);
 window.history.replaceState(null,'','/admin/leave-config/leave-management');
 render(<NextIntlClientProvider locale="en" messages={messages}><EmployeeScopePanel remote={{initial:page(),endpoint:'/api/leave/inquiry/employees'}} selectedId="e99" basePath="/admin/leave-config/leave-management" selectParam="emp" preservePicker allowAll preserve={{type:['annual','pool'],department:['dept-a'],asOf:'2026-07-01'}}/></NextIntlClientProvider>);
 fireEvent.click(screen.getByRole('button',{name:'Next'}));await screen.findByText('Employee 26');
 expect(fetcher.mock.calls[0][0]).toBe('/api/leave/inquiry/employees');expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({offset:25,selectedId:'e99'});
 fireEvent.click(screen.getByRole('button',{name:/Employee 26/}));
 const url=new URL(push.mock.calls[0][0],'https://fixture.invalid');expect(url.pathname).toBe('/admin/leave-config/leave-management');expect(url.searchParams.getAll('type')).toEqual(['annual','pool']);expect(url.searchParams.get('asOf')).toBe('2026-07-01');expect(url.searchParams.get('emp')).toBe('e26');
});

/**
 * 23db5843 — the page around the list is read again whenever something on it opens or closes (View Details): the server sends a
 * new page of names with a new contextId. The list used to empty itself for a moment every time. What was taken away and put
 * back is read from the browser's own record of every change, so a list that empties between two drawings is caught too.
 */
const people=(from:number,to:number,over:Partial<EmployeeChoicePage>={}):EmployeeChoicePage=>({...page(from-1),rows:Array.from({length:to-from+1},(_,i)=>row(from+i)),...over});
const ui=(initial:EmployeeChoicePage)=><NextIntlClientProvider locale="en" messages={messages}><EmployeeScopePanel remote={{initial}} selectedId="e99" basePath="/attendance/individual" selectParam="emp"/></NextIntlClientProvider>;
/** The company follows the name without a space, so the number ends where the next digit would be. */
const nameOf=(n:number)=>screen.getByRole('button',{name:new RegExp(`Employee ${n}(?!\\d)`)});
function changesOf(container:HTMLElement,act:()=>void){
 const seen=new MutationObserver(()=>{});seen.observe(container,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled','class']});
 act();
 const words=(nodes:NodeList)=>[...nodes].map(node=>node.textContent??'');
 const records=seen.takeRecords();seen.disconnect();
 return{added:records.flatMap(r=>words(r.addedNodes)),removed:records.flatMap(r=>words(r.removedNodes)),switched:records.filter(r=>r.type==='attributes').length};
}
it('draws a new server page for the same choice at once: nothing is taken away, nothing is asked for',async()=>{
 const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
 const view=render(ui(people(1,25,{contextId:'before'})));
 const third=nameOf(3),next=screen.getByRole('button',{name:'Next'});
 const changes=changesOf(view.container,()=>view.rerender(ui(people(1,25,{contextId:'after'}))));
 expect(changes).toEqual({added:[],removed:[],switched:0});
 expect(nameOf(3)).toBe(third);expect(screen.getByRole('button',{name:'Next'})).toBe(next);
 // The new page is what is on screen, not the old one kept by mistake.
 view.rerender(ui(people(1,24,{contextId:'later',total:24})));
 expect(screen.queryByRole('button',{name:/Employee 25(?!\d)/})).toBeNull();expect(screen.getByText('1–24 of 24')).toBeTruthy();
 await new Promise(done=>setTimeout(done,250));expect(fetcher).not.toHaveBeenCalled();
});
it('keeps the second page of names, its pager and its buttons until the new answer, then shows the answer',async()=>{
 const reads:((value:unknown)=>void)[]=[];vi.stubGlobal('fetch',vi.fn(()=>new Promise(resolve=>reads.push(resolve))));
 const view=render(ui(people(1,25,{contextId:'before'})));
 fireEvent.click(screen.getByRole('button',{name:'Next'}));await waitFor(()=>expect(reads).toHaveLength(1));
 await act(async()=>reads[0]({ok:true,json:async()=>people(26,50)}));
 const kept=nameOf(26);expect(screen.getByText('26–50 of 50')).toBeTruthy();
 const changes=changesOf(view.container,()=>view.rerender(ui(people(1,25,{contextId:'after'}))));
 expect(changes).toEqual({added:[],removed:[],switched:0});
 expect(nameOf(26)).toBe(kept);expect(kept).toBeEnabled();expect(screen.getByRole('button',{name:'Previous'})).toBeEnabled();
 expect(screen.queryByText(messages.employeePanel.loadingEmployees)).toBeNull();
 // It asks again behind them, and what it is told replaces them.
 await waitFor(()=>expect(reads).toHaveLength(2));expect(nameOf(26)).toBe(kept);
 await act(async()=>reads[1]({ok:true,json:async()=>people(26,49,{total:49})}));
 expect(screen.queryByRole('button',{name:/Employee 50(?!\d)/})).toBeNull();expect(screen.getByText('26–49 of 49')).toBeTruthy();
});
it('says so, with Retry, when the names behind the kept ones cannot be read; a new server page starts afresh',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce({ok:true,json:async()=>people(26,50)}).mockRejectedValueOnce(Error('down')).mockResolvedValue({ok:true,json:async()=>people(26,50)});vi.stubGlobal('fetch',fetcher);
 const view=render(ui(people(1,25,{contextId:'before'})));
 fireEvent.click(screen.getByRole('button',{name:'Next'}));await screen.findByRole('button',{name:/Employee 26(?!\d)/});
 view.rerender(ui(people(1,25,{contextId:'after'})));
 expect(await screen.findByRole('alert')).toHaveTextContent(messages.employeePanel.loadFailed);
 fireEvent.click(screen.getByRole('button',{name:'Retry'}));await waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(3));await screen.findByRole('button',{name:/Employee 26(?!\d)/});
 // Retry was for that page of the server. Its next one answers at once, as if Retry had never been pressed.
 view.rerender(ui({...people(26,50),contextId:'later'}));
 expect(nameOf(26)).toBeTruthy();await new Promise(done=>setTimeout(done,250));expect(fetcher).toHaveBeenCalledTimes(3);
});
it('never carries names over when the companies HR may see have changed',async()=>{
 const reads:((value:unknown)=>void)[]=[];vi.stubGlobal('fetch',vi.fn(()=>new Promise(resolve=>reads.push(resolve))));
 const view=render(ui(people(1,25,{contextId:'before'})));
 fireEvent.click(screen.getByRole('button',{name:'Next'}));await waitFor(()=>expect(reads).toHaveLength(1));
 await act(async()=>reads[0]({ok:true,json:async()=>people(26,50)}));expect(nameOf(26)).toBeTruthy();
 view.rerender(ui(people(1,25,{contextId:'after',companyOptions:[{id:'co-b',name:'Company B'}]})));
 expect(screen.queryByRole('button',{name:/Employee \d+/})).toBeNull();expect(screen.getByRole('status')).toHaveTextContent(messages.employeePanel.loadingEmployees);
});
it('keeps the height of the list and the place of the pager while a change of page or search loads',async()=>{
 vi.spyOn(HTMLElement.prototype,'offsetHeight','get').mockReturnValue(448);
 const reads:((value:unknown)=>void)[]=[];vi.stubGlobal('fetch',vi.fn(()=>new Promise(resolve=>reads.push(resolve))));
 render(ui(people(1,25)));
 const names=nameOf(1).parentElement!;expect(names.style.minHeight).toBe('');
 fireEvent.click(screen.getByRole('button',{name:'Next'}));
 expect(screen.getByRole('status')).toHaveTextContent(messages.employeePanel.loadingEmployees);
 expect(names.style.minHeight).toBe('448px');
 expect(screen.getByText('1–25 of 50')).toBeTruthy();for(const name of ['Previous','Next'])expect(screen.getByRole('button',{name})).toBeDisabled();
 await waitFor(()=>expect(reads).toHaveLength(1));await act(async()=>reads[0]({ok:true,json:async()=>people(26,50)}));
 expect(names.style.minHeight).toBe('');expect(screen.getByText('26–50 of 50')).toBeTruthy();expect(screen.getByRole('button',{name:'Previous'})).toBeEnabled();
 vi.restoreAllMocks();
});

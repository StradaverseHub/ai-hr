/** Board cd72cebb Stage 1 (review, item 12) — the grid that changes a shift's overtime windows until they have an end date
 * (components/shift-ot-window-fields.tsx), rendered with the English wording: every row is posted with its id, both clock times
 * are asked for, the last window has no remove button, and a refused save keeps what was typed. Names are invented. */
import {act,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import {beforeEach,expect,it,vi} from 'vitest';
import en from '../messages/en.json';

const state=vi.hoisted(()=>({posted:[] as string[]}));
vi.mock('next/navigation',()=>({useRouter:()=>({push:vi.fn(),replace:vi.fn(),refresh:vi.fn()}),usePathname:()=>'/admin/attendance/shift-1',useSearchParams:()=>new URLSearchParams()}));
import {ActionNavigateForm} from '../components/action-navigate-form';
import {ShiftOtWindowFields,type OtWindowRow} from '../components/shift-ot-window-fields';

const row=(over:Partial<OtWindowRow>):OtWindowRow=>({label:'',startTime:'18:00',endTime:'23:00',endNextDay:false,minMinutes:'',maxMinutes:'',adjustAfterMinutes:'',adjustDeltaMinutes:'',...over});
const refusing=async(form:FormData)=>{state.posted.push(String(form.get('otWindows')));return {navigate:'/admin/attendance/shift-1?error=refused#overtime-windows'};};
const show=(rows:OtWindowRow[])=>render(<NextIntlClientProvider locale="en" messages={en}>
 <ActionNavigateForm action={refusing}><ShiftOtWindowFields defaultRows={rows}/><button type="submit">Save the grid</button></ActionNavigateForm>
</NextIntlClientProvider>);
const save=()=>act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Save the grid'}));});
const lines=()=>screen.getAllByRole('row').slice(1);
beforeEach(()=>{state.posted.length=0;});

it('posts every row with its id, and keeps what was typed when the save is refused',async()=>{
 show([row({id:'window-1',label:'Before',startTime:'05:00',endTime:'08:00'}),row({id:'window-2',minMinutes:'30'})]);
 const second=within(lines()[1]);
 fireEvent.change(second.getByLabelText('End time'),{target:{value:'02:00'}});
 fireEvent.click(second.getByRole('checkbox'));
 fireEvent.click(screen.getByRole('button',{name:'Add overtime window'}));
 await save();
 await waitFor(()=>expect(state.posted).toHaveLength(1));
 const none={minMinutes:null,maxMinutes:null,adjustAfterMinutes:null,adjustDeltaMinutes:null};
 expect(JSON.parse(state.posted[0])).toEqual([{id:'window-1',label:'Before',startTime:'05:00',endTime:'08:00',endNextDay:false,...none},
  {id:'window-2',label:null,startTime:'18:00',endTime:'02:00',endNextDay:true,...none,minMinutes:30},{label:null,startTime:'17:00',endTime:'23:59',endNextDay:false,...none}]);
 expect(lines()).toHaveLength(3);
 expect(within(lines()[1]).getByLabelText('End time')).toHaveValue('02:00');
 expect(within(lines()[1]).getByRole('checkbox')).toBeChecked();
});

it('asks for both times and never offers to remove the last window',()=>{
 show([row({id:'window-1'}),row({id:'window-2',startTime:'05:00',endTime:'08:00'})]);
 for(const line of lines())for(const label of ['Start time','End time'])expect(within(line).getByLabelText(label)).toBeRequired();
 fireEvent.click(within(lines()[0]).getByRole('button'));
 expect(lines()).toHaveLength(1);
 expect(within(lines()[0]).getByLabelText('Start time')).toHaveValue('05:00');
 expect(within(lines()[0]).queryByRole('button')).toBeNull();
});

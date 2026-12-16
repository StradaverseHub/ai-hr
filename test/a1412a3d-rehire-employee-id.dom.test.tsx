/**
 * Board a1412a3d — the Rehired form's Employee ID choice, rendered. Keep existing Employee ID is the default and
 * shows the previous ID read-only; Use new Employee ID shows the New Employee ID box (empty, placeholder,
 * required). Switching back and forth keeps what HR typed, and a refused Save keeps the choice and the value and
 * shows the refusal under the Employee ID. When the company's numbering forbids manual entry the box is read-only
 * with the next running number. What the server receives is read from the real FormData. Fictional data only.
 */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import type {ReactNode} from 'react';
import messages from '../messages/en.json';

const action=vi.hoisted(()=>({rehireEmploymentAction:vi.fn(async (_state:unknown,_data:FormData):Promise<unknown>=>null)}));
vi.mock('../app/admin/personnel/[employmentId]/rehire-actions',()=>action);
vi.mock('next/navigation',()=>({useRouter:()=>({push:vi.fn(),replace:vi.fn(),refresh:vi.fn()}),useSearchParams:()=>new URLSearchParams('')}));
import {RehireEventForm,type RehireFormProps} from '../app/admin/personnel/[employmentId]/rehire-form';
import type {EmployeeIdRule} from '../lib/employee-id-mode';

afterEach(()=>{cleanup();vi.clearAllMocks();});
const wrap=(ui:ReactNode)=>render(<NextIntlClientProvider locale="en" messages={messages}>{ui}</NextIntlClientProvider>);
const rule=(over:Partial<EmployeeIdRule>):EmployeeIdRule=>({hasConfig:true,scope:'company',prefix:'NTH',suffix:'',numberLength:4,nextNumber:42,sampleCode:'NTH0042',allowManualOverride:true,...over});
const props=(over:Partial<RehireFormProps>={}):RehireFormProps=>({
  employmentId:'fictional-previous',kindCode:'rehire',personName:'Fictional Person',previousEmployeeCode:'FIC0067',
  previousStart:'2020-01-01',previousEnd:'2024-12-31',notOnOrBefore:'2024-12-31',
  defaults:{companyId:'north',departmentId:null,positionId:null,businessUnitId:null,employmentType:'full_time',gradeId:null,basicSalary:'3000.00',currency:'MYR',managerEmploymentId:null},
  companies:[{id:'north',name:'Fictional North'}],
  orgByCompany:{north:{departments:[{id:'dept-a',name:'Accounts'}],positions:[],businessUnits:[]}},
  grades:[],managers:[],employmentTypes:[{value:'full_time',label:'Full time'}],
  employeeIdRules:{north:rule({hasConfig:false,sampleCode:''})},cancelHref:'/fictional-cancel',
  ...over,
});
const section=()=>screen.getByTestId('rehire-employee-id');
const radio=(name:RegExp)=>within(section()).getByRole('radio',{name});
const keepRadio=()=>radio(/Keep existing Employee ID/);
const newRadio=()=>radio(/Use new Employee ID/);
const newBox=()=>within(section()).queryByPlaceholderText('Enter new Employee ID') as HTMLInputElement|null;
const mode=(container:HTMLElement)=>(container.querySelector('input[name="employeeIdMode"]') as HTMLInputElement).value;
const posted=(container:HTMLElement)=>Object.fromEntries([...new FormData(container.querySelector('form')!).entries()].filter(([name])=>name==='employeeIdMode'||name==='employeeCode'));

describe('a1412a3d — Rehired Employee ID: Keep (default) or Use new',()=>{
  it('opens on Keep with the previous ID read-only, no box, and says which ID the new period gets',()=>{
    const {container}=wrap(<RehireEventForm {...props()}/>);
    expect(keepRadio().getAttribute('aria-checked')).toBe('true');
    expect(newRadio().getAttribute('aria-checked')).toBe('false');
    expect(screen.getByTestId('rehire-previous-employee-id').textContent).toBe('FIC0067');
    expect(newBox()).toBeNull();
    expect(container.querySelector('input[name="employeeCode"]')).toBeNull();
    expect(screen.getByTestId('rehire-will-use').textContent).toBe('The new employment period will use FIC0067.');
    expect(posted(container)).toEqual({employeeIdMode:'keep'});
  });

  it('Use new shows the required, empty box; switching back to Keep hides it and remembers the typed ID',()=>{
    const {container}=wrap(<RehireEventForm {...props()}/>);
    fireEvent.click(newRadio());
    expect(newRadio().getAttribute('aria-checked')).toBe('true');
    const box=newBox()!;
    expect(box).not.toBeNull();
    expect(box.value).toBe('');
    expect(box.required).toBe(true);
    expect(box.readOnly).toBe(false);
    expect(screen.queryByTestId('rehire-will-use')).toBeNull(); // nothing typed: no ID to name yet
    fireEvent.change(box,{target:{value:'fic0102'}});
    expect(screen.getByTestId('rehire-will-use').textContent).toBe('The new employment period will use FIC0102.');
    expect(posted(container)).toEqual({employeeIdMode:'manual',employeeCode:'fic0102'});
    fireEvent.click(keepRadio());
    expect(newBox()).toBeNull();
    expect(mode(container)).toBe('keep');
    expect(screen.getByTestId('rehire-will-use').textContent).toBe('The new employment period will use FIC0067.');
    fireEvent.click(newRadio());
    expect(newBox()!.value).toBe('fic0102');
    expect(mode(container)).toBe('manual');
  });

  it('a refused Save keeps the choice and the typed ID and shows the refusal under the Employee ID',async()=>{
    const message='FIC0102 is already used by another employee. Enter a different Employee ID.';
    action.rehireEmploymentAction.mockImplementationOnce(async ()=>({message,field:'employeeCode'}));
    const {container}=wrap(<RehireEventForm {...props()}/>);
    fireEvent.click(newRadio());
    fireEvent.change(newBox()!,{target:{value:'FIC0102'}});
    await act(async()=>{fireEvent.submit(container.querySelector('form')!);});
    await waitFor(()=>expect(within(section()).getByRole('alert').textContent).toBe(message));
    const sent=action.rehireEmploymentAction.mock.calls[0][1] as FormData;
    expect(sent.get('employeeIdMode')).toBe('manual');
    expect(sent.get('employeeCode')).toBe('FIC0102');
    expect(newRadio().getAttribute('aria-checked')).toBe('true');
    expect(newBox()!.value).toBe('FIC0102');
    expect(newBox()!.getAttribute('aria-invalid')).toBe('true');
    // The form-level banner is not used for an Employee ID refusal.
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    // Changing the ID clears the refusal and names the new ID again.
    fireEvent.change(newBox()!,{target:{value:'FIC0103'}});
    expect(within(section()).queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('rehire-will-use').textContent).toBe('The new employment period will use FIC0103.');
  });

  it('a refusal about something else stays at the top and leaves the Employee ID choice alone',async()=>{
    action.rehireEmploymentAction.mockImplementationOnce(async ()=>({message:'Choose a department.',field:null}));
    const {container}=wrap(<RehireEventForm {...props()}/>);
    await act(async()=>{fireEvent.submit(container.querySelector('form')!);});
    await waitFor(()=>expect(screen.getByRole('alert').textContent).toBe('Choose a department.'));
    expect(within(section()).queryByRole('alert')).toBeNull();
    expect(keepRadio().getAttribute('aria-checked')).toBe('true');
    expect((action.rehireEmploymentAction.mock.calls[0][1] as FormData).get('employeeIdMode')).toBe('keep');
  });

  it('when the numbering forbids manual entry, Use new shows the next running number read-only (auto)',()=>{
    const {container}=wrap(<RehireEventForm {...props({employeeIdRules:{north:rule({allowManualOverride:false})}})}/>);
    fireEvent.click(newRadio());
    const box=newBox()!;
    expect(box.readOnly).toBe(true);
    expect(box.value).toBe('NTH0042');
    expect(mode(container)).toBe('auto');
    expect(screen.getByTestId('rehire-will-use').textContent).toBe('The new employment period will use the next running number, NTH0042, issued when you save.');
  });

  it('numbering that allows manual entry still asks HR to type the new ID (manual)',()=>{
    const {container}=wrap(<RehireEventForm {...props({employeeIdRules:{north:rule({allowManualOverride:true})}})}/>);
    fireEvent.click(newRadio());
    expect(newBox()!.readOnly).toBe(false);
    expect(newBox()!.value).toBe('');
    expect(mode(container)).toBe('manual');
  });

  it('without a previous Employee ID, Keep is unavailable and Use new is selected',()=>{
    const {container}=wrap(<RehireEventForm {...props({previousEmployeeCode:null})}/>);
    expect((keepRadio() as HTMLButtonElement).disabled).toBe(true);
    expect(newRadio().getAttribute('aria-checked')).toBe('true');
    expect(newBox()).not.toBeNull();
    expect(mode(container)).toBe('manual');
    expect(within(section()).getByText('The previous period has no Employee ID to keep.')).toBeTruthy();
  });

  it('arrow keys move between the two options, as a radio group does',()=>{
    wrap(<RehireEventForm {...props()}/>);
    fireEvent.keyDown(keepRadio(),{key:'ArrowDown'});
    expect(newRadio().getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(newRadio());
    fireEvent.keyDown(newRadio(),{key:'ArrowUp'});
    expect(keepRadio().getAttribute('aria-checked')).toBe('true');
  });
});

import {afterEach,describe,it,expect,vi} from 'vitest';
import {render,screen,cleanup,fireEvent} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {NextIntlClientProvider} from 'next-intl';
import {MovementActionShell} from '../app/admin/personnel/[employmentId]/movement-action-shell';
import {MovementHistoryActions,type MovementActionLabels} from '../app/admin/personnel/[employmentId]/movement-history-actions';
import {firstDirtyGuard,__resetUnsavedGuards} from '../lib/unsaved-changes';
import messages from '../messages/en.json';
import {InformationCorrectionDeleteCard,type InformationCorrectionDeleteLabels} from '../app/admin/personnel/[employmentId]/information-correction-delete';
import {partitionMovementRows} from '../lib/movement-visibility';
import {movementPageHref} from '../lib/personnel-movement-navigation';
const {push}=vi.hoisted(()=>({push:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({push})}));
const m=messages.people.detail.movement;
const labels:MovementActionLabels={view:m.view,edit:m.edit,delete:m.delete,deleteTitle:m.deleteTitle,deleteDescription:m.deleteDescription,deletePendingDescription:m.deletePendingDescription,keepEvent:m.keepEvent,reason:m.correctionReasonLabel,hireEdit:m.hireCorrection.action,hireDelete:m.hireDelete,hireRequirements:m.hireDeleteRequirements,unavailable:m.correctionUnavailable,unsupported:m.correctionUnsupported,terminal:m.correctionTerminal,viewOnly:m.correctionViewOnly,closedWarning:'Closed',closedAcknowledge:m.form.closedPayrollAcknowledge,processedWarning:'Processed'};
function mount(readOnly=false){return render(<NextIntlClientProvider locale="en" messages={messages}><MovementActionShell readOnly={readOnly}><form><label>Reason<input name="reason"/></label></form><a href="/admin/personnel/person?tab=careerMovement">Back</a></MovementActionShell></NextIntlClientProvider>);}
afterEach(()=>{cleanup();__resetUnsavedGuards();vi.restoreAllMocks();push.mockClear();});
describe('standalone personnel movement navigation',()=>{
 it('keeps draft on cancelled navigation and continues only after discard is confirmed',async()=>{
  const user=userEvent.setup(),confirm=vi.spyOn(window,'confirm').mockReturnValue(false);mount();
  await user.type(screen.getByRole('textbox',{name:'Reason'}),'Preserve my draft');
  expect(firstDirtyGuard()?.isDirty()).toBe(true);
  await user.click(screen.getByRole('link',{name:'Back'}));expect(confirm).toHaveBeenCalled();expect(push).not.toHaveBeenCalled();expect(screen.getByRole('textbox')).toHaveValue('Preserve my draft');
  confirm.mockReturnValue(true);await user.click(screen.getByRole('link',{name:'Back'}));expect(push).toHaveBeenCalledWith(expect.stringContaining('?tab=careerMovement'));expect(firstDirtyGuard()).toBeNull();
 });
 it('guards browser unload while dirty and has no dirty form guard on the read-only View page',()=>{
  mount();fireEvent.input(screen.getByRole('textbox'),{target:{value:'Changed'}});
  const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);expect(event.defaultPrevented).toBe(true);
  cleanup();__resetUnsavedGuards();mount(true);fireEvent.input(screen.getByRole('textbox'),{target:{value:'No edit'}});expect(firstDirtyGuard()).toBeNull();
 });
 it('keeps employee, correction visibility and origin on each dedicated action link',()=>{
  render(<NextIntlClientProvider locale="en" messages={messages}><MovementHistoryActions employmentId="person" row={{id:'hire-event',kind:'hired',status:'applied',canEdit:true,canReverse:false,payrollLocked:false,payrollWarning:false}} eventLabel="Hired" canCorrect labels={labels} reverseAction={async()=>{}} context={{showCorrected:'1',from:'org'}}/></NextIntlClientProvider>);
  expect(screen.getByRole('link',{name:labels.view})).toHaveAttribute('href','/admin/personnel/person/movement/view/hire-event?showCorrected=1&from=org');
  expect(screen.getByRole('link',{name:labels.edit})).toHaveAttribute('href','/admin/personnel/person/movement/edit/hire-event?showCorrected=1&from=org');
  expect(screen.getByRole('link',{name:labels.hireEdit})).toHaveAttribute('href','/admin/personnel/person/movement/correct-hire?showCorrected=1&from=org');
 });
});

// Board f3d30999 — the Delete review of an Information corrected line and the hidden Deleted line.
const review=m.recordChange.deleteReview;
const deleteLabels:InformationCorrectionDeleteLabels={title:review.title,intro:'The correction dated 01-Jan-2026 will stop applying.',saved:'Saved by SAMPLE HR USER on 01-Dec-2026',savedReason:review.savedReason,
 field:review.field,now:review.now,after:review.after,kept:review.kept,restoredTitle:review.restoredTitle,restored:{41:'Business Unit from 13-Nov-2026 comes from the Information corrected event saved on 13-Nov-2026 again.'},
 closedPayroll:'Payroll for 2026-01, 2026-02 is already closed.',reason:review.reason,reasonPlaceholder:review.reasonPlaceholder,confirm:review.confirm,cancel:review.cancel};
const preview={eventId:'fictional-correction',sequence:42,employmentId:'person',employeeCode:'C123',name:'Example Employee',effectiveOn:'2026-01-01',reason:'Fictional correction',savedAt:'2026-12-01T02:00:00.000Z',actor:'SAMPLE HR USER',
 rows:[{field:'businessUnitId',now:'CHCE',after:'CHPG',kept:false},{field:'departmentId',now:'DP0029',after:'DP0029',kept:true}],
 restoredCorrections:[{sequence:41,effectiveOn:'2025-11-13',savedAt:'2025-11-13T02:00:00.000Z',fields:['businessUnitId'],actor:null}],closedPayrollPeriods:['2026-01','2026-02'],chain:[42]};
describe('deleting an Information corrected line (f3d30999)',()=>{
 it('reviews each field now and after the delete, names the earlier correction that applies again and the closed payroll, and asks for a reason',()=>{
  const {container}=render(<InformationCorrectionDeleteCard employmentId="person" preview={preview} error={null} labels={deleteLabels} fieldLabels={{businessUnitId:'Business Unit',departmentId:'Department'}}
   cancelHref="/admin/personnel/person/movement/history" context={{showCorrected:'1'}} action={async()=>{}}/>);
  expect(container.querySelector('[data-delete-field="businessUnitId"]')?.textContent).toBe('Business UnitCHCECHPG');
  expect(container.querySelector('[data-delete-field="departmentId"]')?.getAttribute('data-delete-kept')).toBe('1');
  expect(container.querySelector('[data-delete-restored]')?.textContent).toContain(deleteLabels.restored[41]);
  expect(container.querySelector('[data-delete-closed-payroll]')?.textContent).toBe(deleteLabels.closedPayroll);
  expect(screen.getByRole('textbox',{name:review.reason})).toBeRequired();
  expect(container.querySelector('input[name="informationCorrectionEventId"]')).toHaveValue('fictional-correction');
  expect(container.querySelector('input[name="showCorrected"]')).toHaveValue('1');
  expect(screen.getByRole('button',{name:review.confirm})).toHaveAttribute('type','submit');
  expect(screen.getByRole('link',{name:review.cancel})).toHaveAttribute('href','/admin/personnel/person/movement/history');
 });
 it('shows a refusal instead of the form',()=>{
  render(<InformationCorrectionDeleteCard employmentId="person" preview={null} error="This information correction has already been deleted." labels={deleteLabels} fieldLabels={{}}
   cancelHref="/x" context={{}} action={async()=>{}}/>);
  expect(screen.getByRole('alert')).toHaveTextContent('already been deleted');
  expect(screen.queryByRole('button',{name:review.confirm})).toBeNull();
 });
 it('has its own movement page address and hides the Deleted line until corrected entries are shown',()=>{
  expect(movementPageHref('person','delete-correction','fictional-correction',{showCorrected:'1'})).toBe('/admin/personnel/person/movement/delete-correction/fictional-correction?showCorrected=1');
  const rows=[{status:'applied' as const,reversed:null},{status:'reversed' as const,reversed:{at:new Date('2026-12-02T02:00:00Z'),reason:'Fictional',corrected:false,cancelled:false,by:'SAMPLE HR USER'}}];
  expect(partitionMovementRows(rows,false)).toEqual({visible:[rows[0]],hiddenCount:1});
  expect(partitionMovementRows(rows,true)).toEqual({visible:rows,hiddenCount:0});
 });
});

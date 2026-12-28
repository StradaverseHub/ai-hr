import React from 'react';
import {beforeEach,describe,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within,waitFor} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';import ms from '../messages/ms.json';import zh from '../messages/zh.json';import ta from '../messages/ta.json';import th from '../messages/th.json';import viMessages from '../messages/vi.json';
import type {EssWorkspace} from '../core/profile-edit';
import type {ProfileEditSeed} from '../core/own-profile-edit-seed';
import type {readOwnProfileFacts} from '../core/profile-view';
import {personnelField} from '../lib/personnel-field-registry';
import {__resetUnsavedGuards} from '../lib/unsaved-changes';
const mocks=vi.hoisted(()=>({save:vi.fn(),history:vi.fn(),refresh:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:mocks.refresh})}));
vi.mock('../app/me/profile-edit-actions',()=>({saveMyProfileEditAction:mocks.save,readMyProfileMovementAction:mocks.history}));
import {ProfileEditor} from '../app/me/profile-editor';
const phone='profile.contact_and_permanent_address.phone',preferred='profile.personal_details.preferredname',familyName='family.family_and_dependents.fullname',bankAccount='bank_statutory.bank_information.bankaccountno';
const recordId='00000000-0000-4000-8000-000000000002';
function workspace():EssWorkspace{return {employmentId:'00000000-0000-4000-8000-000000000001',personId:recordId,country:'MY',values:{[phone]:'0110000000',[preferred]:'Recorded name',[bankAccount]:'•••• 1234'},baselines:{[phone]:'phone-proof',[preferred]:'name-proof',[bankAccount]:'bank-proof'},registers:[{kind:'dependent',id:recordId,primary:false,values:{[familyName]:'Recorded child'},baselines:{[familyName]:'child-proof'}}],editable:[phone,preferred,familyName,bankAccount],legacyPrimaryEditable:[],addressReview:false,legacyAddress:{},statutoryAvailable:true};}
const facts:Awaited<ReturnType<typeof readOwnProfileFacts>>={values:{},records:[],choices:{},service:{group:{years:1,months:0,days:0},company:{years:1,months:0,days:0}},header:{name:'Fictional employee',employeeCode:'SYNTH',company:'Fictional company',department:null,position:null,superior:null,status:'active',photo:false,service:{years:1,months:0,days:0}},modules:{payroll:true,leave:true,attendance:true}};
const catalogues={en,ms,zh,ta,th,vi:viMessages};
function mount(locale:keyof typeof catalogues='en',view=workspace(),onError:(error:unknown)=>void=(error:unknown)=>{throw error;}){return render(<NextIntlClientProvider locale={locale} messages={catalogues[locale]} onError={onError}><ProfileEditor workspace={view} facts={facts} extraPanels={{}} history={[]}/></NextIntlClientProvider>);}
function panel(tab:keyof typeof en.people.detail.tabs){fireEvent.click(screen.getByRole('tab',{name:en.people.detail.tabs[tab]}));return screen.getByRole('tabpanel',{name:en.people.detail.tabs[tab]});}
/** Whether the field (or the field of a record, as `kind:record:field`) carries the mark of an unsaved change. */
function changedDot(key:string){
 const box=document.querySelector(`[data-profile-field="${key}"]`)!,dot=box.querySelector('[data-changed-dot]')!,on=dot.getAttribute('data-changed-dot')==='true',control=box.querySelector('input,select');
 // The dot is for the eye. A screen reader hears the same words from the control itself, and never without the dot.
 expect(dot).toHaveAttribute('aria-hidden','true');const spoken=control?.getAttribute('aria-describedby');
 if(control)expect(spoken?document.getElementById(spoken)?.textContent:null).toBe(on?en.essProfile.changed:null);
 return on;
}
beforeEach(()=>{cleanup();__resetUnsavedGuards();vi.clearAllMocks();mocks.save.mockResolvedValue({ok:true,value:{saved:[phone],waiting:[familyName],requestId:recordId}});});
describe('My Profile single cross-tab editor',()=>{
 it.each(Object.keys(catalogues) as (keyof typeof catalogues)[])('renders all eleven canonical tabs and the single edit course in %s',locale=>{
  const errors:unknown[]=[];mount(locale,workspace(),error=>errors.push(error));
  const words=catalogues[locale];expect(screen.getAllByRole('tab')).toHaveLength(11);for(const key of ['profile','family','job','careerMovement','attendance','bankStatutory','payroll','leave','documents','qualification','others'] as const)expect(screen.getByRole('tab',{name:words.people.detail.tabs[key]})).toBeTruthy();
  expect(screen.getByRole('button',{name:words.essProfile.requestEdit})).toBeTruthy();expect(errors).toEqual([]);expect(screen.queryByText(words.people.detail.emergency.remarks)).toBeNull();
 });
 it('submits only touched fields across tabs with the exact captured register ID and baselines',async()=>{
  mount();fireEvent.click(screen.getByRole('button',{name:en.essProfile.requestEdit}));
  fireEvent.change(within(panel('profile')).getByLabelText(en.people.detail.phone),{target:{value:'0120000000'}});
  fireEvent.change(within(panel('family')).getByLabelText(en.people.detail.family.name),{target:{value:'Changed child'}});
  fireEvent.click(screen.getByRole('button',{name:en.essProfile.save}));
  await waitFor(()=>expect(mocks.save).toHaveBeenCalledTimes(1));
  expect(mocks.save.mock.calls[0][0]).toEqual({employmentId:workspace().employmentId,proposal:{v:2,fields:[{fieldId:phone,before:'phone-proof',value:'0120000000'}],registers:[{kind:'dependent',id:recordId,clientId:recordId,fields:[{fieldId:familyName,before:'child-proof',value:'Changed child'}]}]}});
  await waitFor(()=>expect(mocks.refresh).toHaveBeenCalledTimes(1));
 });
 it('cancel and a no-op save call no mutation owner, while a failed save retains entered input',async()=>{
  mount();fireEvent.click(screen.getByRole('button',{name:en.essProfile.requestEdit}));fireEvent.click(screen.getByRole('button',{name:en.essProfile.save}));expect(mocks.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:en.essProfile.requestEdit}));fireEvent.change(within(panel('profile')).getByLabelText(en.people.detail.preferredName),{target:{value:'Unsaved fixture'}});fireEvent.click(screen.getByRole('button',{name:en.essProfile.cancel}));expect(mocks.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:en.essProfile.requestEdit}));const input=within(panel('profile')).getByLabelText(en.people.detail.preferredName);expect(input).toHaveValue('Recorded name');fireEvent.change(input,{target:{value:'Retained fixture'}});
  mocks.save.mockResolvedValueOnce({ok:false,code:'stale',fieldIds:[preferred]});fireEvent.click(screen.getByRole('button',{name:en.essProfile.save}));await waitFor(()=>expect(screen.getByRole('alert')).toBeTruthy());expect(input).toHaveValue('Retained fixture');expect(mocks.refresh).not.toHaveBeenCalled();
 });
 it('does not submit masked values as replacements and blocks repeat clicks during an unresolved save',async()=>{
  mount();fireEvent.click(screen.getByRole('button',{name:en.essProfile.requestEdit}));const input=within(panel('bankStatutory')).getByLabelText(en.people.detail.bankAccount);expect(input).toHaveValue('•••• 1234');
  fireEvent.change(input,{target:{value:'9876543210'}});let finish:(value:unknown)=>void=()=>{};mocks.save.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));const save=screen.getByRole('button',{name:en.essProfile.save});fireEvent.click(save);fireEvent.click(save);expect(mocks.save).toHaveBeenCalledTimes(1);expect(mocks.save.mock.calls[0][0].proposal.fields).toEqual([{fieldId:bankAccount,before:'bank-proof',value:'9876543210'}]);finish({ok:false,code:'stale',fieldIds:[bankAccount]});await waitFor(()=>expect(screen.getByRole('alert')).toBeTruthy());
 });
 it.each(Object.keys(catalogues) as (keyof typeof catalogues)[])('shows disabled blank custom-holder fields without change warnings in read-only or untouched edit mode in %s',locale=>{
  const view=workspace(),words=catalogues[locale];
  for(const [field,flag]of [['customHolderName','enableCustomHolderName'],['customHolderId','enableCustomHolderId']]as const){
   const id=`bank_statutory.bank_information.${field.toLowerCase()}`,flagId=`bank_statutory.bank_information.${flag.toLowerCase()}`;
   view.values[id]=null;view.values[flagId]=false;view.baselines[id]='holder-proof';view.baselines[flagId]='flag-proof';view.editable.push(id,flagId);
  }
  mount(locale,view);fireEvent.click(screen.getByRole('tab',{name:words.people.detail.tabs.bankStatutory}));const tab=screen.getByRole('tabpanel',{name:words.people.detail.tabs.bankStatutory});
  expect(within(tab).getByText(words.people.detail.customHolderName)).toBeTruthy();expect(within(tab).getByText(words.people.detail.customHolderId)).toBeTruthy();
  expect(within(tab).queryAllByText(words.essProfile.bankNotApplicable)).toHaveLength(0);
  fireEvent.click(screen.getByRole('button',{name:words.essProfile.requestEdit}));
  expect(within(tab).getByLabelText(words.people.detail.enableCustomHolderName)).toHaveValue('false');expect(within(tab).getByLabelText(words.people.detail.enableCustomHolderId)).toHaveValue('false');
  expect(within(tab).queryByLabelText(words.people.detail.customHolderName)).toBeNull();expect(within(tab).queryByLabelText(words.people.detail.customHolderId)).toBeNull();
  expect(within(tab).queryAllByText(words.essProfile.bankNotApplicable)).toHaveLength(0);expect(mocks.save).not.toHaveBeenCalled();
 });
 it.each([['customHolderName','enableCustomHolderName'],['customHolderId','enableCustomHolderId']] as const)('makes %s editable only for its effective enabled switch and retains a touched value after disabling',async(field,flag)=>{
  const id=`bank_statutory.bank_information.${field.toLowerCase()}`,flagId=`bank_statutory.bank_information.${flag.toLowerCase()}`,view=workspace();view.values[id]=null;view.values[flagId]=false;view.baselines[id]='holder-proof';view.baselines[flagId]='flag-proof';view.editable.push(id,flagId);
  mount('en',view);fireEvent.click(screen.getByRole('button',{name:en.essProfile.requestEdit}));const tab=panel('bankStatutory');
  expect(within(tab).queryByLabelText(en.people.detail[field])).toBeNull();expect(within(tab).queryAllByText(en.essProfile.bankNotApplicable)).toHaveLength(0);
  const toggle=within(tab).getByLabelText(en.people.detail[flag]);fireEvent.change(toggle,{target:{value:'true'}});fireEvent.change(within(tab).getByLabelText(en.people.detail[field]),{target:{value:'Entered holder'}});
  fireEvent.change(toggle,{target:{value:'false'}});expect(within(tab).queryByLabelText(en.people.detail[field])).toBeNull();expect(within(tab).getByText('Entered holder')).toBeTruthy();expect(within(tab).getAllByText(en.essProfile.bankNotApplicable)).toHaveLength(1);
  mocks.save.mockResolvedValueOnce({ok:false,code:'invalid',fieldIds:[id]});fireEvent.click(screen.getByRole('button',{name:en.essProfile.save}));await waitFor(()=>expect(mocks.save).toHaveBeenCalledTimes(1));
  expect(mocks.save.mock.calls[0][0].proposal.fields).toEqual([{fieldId:id,before:'holder-proof',value:'Entered holder'}]);expect(within(tab).getByText('Entered holder')).toBeTruthy();
  fireEvent.change(toggle,{target:{value:'true'}});expect(within(tab).getByLabelText(en.people.detail[field])).toHaveValue('Entered holder');expect(within(tab).queryAllByText(en.essProfile.bankNotApplicable)).toHaveLength(0);
  // 07c1e459: the text says how to correct it: turn the option on, empty the box, and nothing is left to send.
  fireEvent.change(within(tab).getByLabelText(en.people.detail[field]),{target:{value:''}});fireEvent.change(toggle,{target:{value:'false'}});
  expect(within(tab).queryByText('Entered holder')).toBeNull();expect(within(tab).queryAllByText(en.essProfile.bankNotApplicable)).toHaveLength(0);expect(changedDot(id)).toBe(false);
 });
 it('shows a saved None tax circumstance with an explanation and no numeric category edit',()=>{
  const view=workspace(),id='bank_statutory.income_tax_pcb.taxcategory';view.values[id]=2;view.values['bank_statutory.income_tax_pcb.taxcircumstance']='none';view.editable.push(id);
  mount('en',view);fireEvent.click(screen.getByRole('button',{name:en.essProfile.requestEdit}));const tab=panel('bankStatutory');expect(within(tab).queryByLabelText(en.people.detail.taxCategoryNumeric)).toBeNull();expect(within(tab).getByText(en.essProfile.taxNotApplicable)).toBeTruthy();
 });
 it('takes a changed canonical choice owner from the same shared vocabulary as Personnel',()=>{
  const field=personnelField(preferred)!,before={type:field.type,allowedValuesOwner:field.allowedValuesOwner};
  try{Object.assign(field,{type:'choice',allowedValuesOwner:'person.gender'});mount();fireEvent.click(screen.getByRole('button',{name:en.essProfile.requestEdit}));const select=within(panel('profile')).getByLabelText(en.people.detail.preferredName);const options=within(select).getAllByRole('option').map(option=>(option as HTMLOptionElement).value);expect(options).toContain('male');expect(options).toContain('female');expect(options).toContain('undisclosed');}
  finally{Object.assign(field,before);}
 });
 it('keeps View Only visible with no editable control and consumes changed canonical label/type/required metadata',()=>{
  const field=personnelField(preferred)!;const before={label:field.label,labelKey:field.labelKey,type:field.type,form:field.form};
  try{Object.assign(field,{label:'Canonical changed label',labelKey:'',type:'number',form:{...field.form,required:{record:true}}});mount();fireEvent.click(screen.getByRole('button',{name:en.essProfile.requestEdit}));const input=within(panel('profile')).getByLabelText('Canonical changed label');expect(input).toHaveAttribute('type','number');expect(input).toHaveAttribute('aria-required','true');cleanup();const view=workspace();view.editable=[];mount('en',view);expect(screen.getByRole('button',{name:en.essProfile.requestEdit})).toBeDisabled();expect(screen.queryByLabelText('Canonical changed label')).toBeNull();}
  finally{Object.assign(field,before);}
 });
 it('keeps an automatic qualifying-child count read-only even when the administrator permits the field',()=>{
  const id='bank_statutory.income_tax_pcb.numchildren',view=workspace();view.values[id]=3;view.baselines[id]='stored-count-proof';view.editable.push(id);view.fieldReadOnlyReasons={[id]:'derivedChildCount'};
  mount('en',view);fireEvent.click(screen.getByRole('button',{name:en.essProfile.requestEdit}));const tab=panel('bankStatutory');
  expect(within(tab).queryByLabelText(en.people.detail.childrenPhysical)).toBeNull();expect(within(tab).getByText('3')).toBeTruthy();expect(within(tab).getByText(en.essProfile.childCountDerived)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:en.essProfile.save}));expect(mocks.save).not.toHaveBeenCalled();
 });

});

it('omits explicitly hidden tabs and their supplied panels rather than keeping private markup mounted',()=>{
 const view=workspace();view.visible=[];view.editable=[];view.legacyPrimaryEditable=[];
 render(<NextIntlClientProvider locale="en" messages={en}><ProfileEditor workspace={view} facts={facts} hiddenTabs={['Profile','Payroll']} defaultTab="profile" extraPanels={{profile:<p>PRIVATE PROFILE PANEL</p>,payroll:<p>PRIVATE PAY PANEL</p>}} history={[]}/></NextIntlClientProvider>);
 expect(screen.queryByRole('tab',{name:en.people.detail.tabs.profile})).toBeNull();expect(screen.queryByRole('tab',{name:en.people.detail.tabs.payroll})).toBeNull();
 expect(document.body.textContent).not.toContain('PRIVATE PROFILE PANEL');expect(document.body.textContent).not.toContain('PRIVATE PAY PANEL');expect(screen.getByRole('tab',{name:en.people.detail.tabs.family})).toHaveAttribute('aria-selected','true');
});

describe('Edit from an AI Centre profile card (AI v2 slice 3 follow-up)',()=>{
 const contactName='profile.emergency_contact.fullname';
 const seeded=()=>{const view=workspace();view.editable.push(contactName);return view;};
 const seed:ProfileEditSeed={fields:{[phone]:'0129998888'},registers:[{kind:'dependent' as const,id:recordId,clientId:recordId,values:{[familyName]:'Seeded child'}},
  {kind:'emergency' as const,id:null,clientId:'chat-emergency',values:{[contactName]:'Fictional Aisha'}}],withheld:[bankAccount]};
 const mountSeeded=(value:ProfileEditSeed=seed)=>render(<NextIntlClientProvider locale="en" messages={en}><ProfileEditor workspace={seeded()} facts={facts} extraPanels={{}} history={[]} defaultTab="profile" seed={value}/></NextIntlClientProvider>);
 it('opens editing with the reviewed values filled in and marked, leaves the bank account as recorded and says why, and saves through the owner as usual',async()=>{
  mountSeeded();
  expect(screen.getByRole('button',{name:en.essProfile.save})).toBeTruthy();expect(screen.queryByRole('button',{name:en.essProfile.requestEdit})).toBeNull();
  const note=document.querySelector('[data-profile-seed-withheld]')!;
  expect(note.textContent).toBe('Not filled in for you: Bank account. Bank account and identity numbers are never carried over from AI Centre, so type them here yourself.');
  expect(within(panel('profile')).getByLabelText(en.people.detail.phone)).toHaveValue('0129998888');
  for(const key of [phone,`dependent:${recordId}:${familyName}`,`emergency:chat-emergency:${contactName}`])expect(changedDot(key),key).toBe(true);expect(changedDot(preferred)).toBe(false);
  expect(within(panel('profile')).getByLabelText(en.people.detail.emergency.name)).toHaveValue('Fictional Aisha');
  expect(within(panel('family')).getByLabelText(en.people.detail.family.name)).toHaveValue('Seeded child');
  const account=within(panel('bankStatutory')).getByLabelText(en.people.detail.bankAccount);
  expect(account).toHaveValue('•••• 1234');expect(changedDot(bankAccount)).toBe(false);
  fireEvent.click(screen.getByRole('button',{name:en.essProfile.save}));
  await waitFor(()=>expect(mocks.save).toHaveBeenCalledTimes(1));
  expect(mocks.save.mock.calls[0][0]).toEqual({employmentId:workspace().employmentId,proposal:{v:2,fields:[{fieldId:phone,before:'phone-proof',value:'0129998888'}],registers:[
   {kind:'dependent',id:recordId,clientId:recordId,fields:[{fieldId:familyName,before:'child-proof',value:'Seeded child'}]},
   {kind:'emergency',id:null,clientId:'chat-emergency',fields:[{fieldId:contactName,before:null,value:'Fictional Aisha'}]}]}});
  await waitFor(()=>expect(mocks.refresh).toHaveBeenCalledTimes(1));
  expect(document.querySelector('[data-profile-seed-withheld]')).toBeNull();
 });
 it('every seeded value stays editable, Cancel discards the seed and its note, and no seed is the form as before',()=>{
  mountSeeded();
  const input=within(panel('profile')).getByLabelText(en.people.detail.phone);fireEvent.change(input,{target:{value:'0127776666'}});expect(input).toHaveValue('0127776666');
  fireEvent.click(screen.getByRole('button',{name:en.essProfile.cancel}));
  expect(document.querySelector('[data-profile-seed-withheld]')).toBeNull();expect(mocks.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:en.essProfile.requestEdit}));
  expect(within(panel('profile')).getByLabelText(en.people.detail.phone)).toHaveValue('0110000000');
  expect(within(panel('profile')).queryByLabelText(en.people.detail.emergency.name)).toBeNull();
  cleanup();mountSeeded({...seed,withheld:[]});
  expect(document.querySelector('[data-profile-seed-withheld]')).toBeNull();
 });
});

// Board 07c1e459 (28 Dec 2026): reading and editing look different, a change carries a blue dot instead of a Clear and an Undo
// button, and a hidden number is typed over in its own box. That nothing moves is test/my-profile-view-edit-07c1e459.browser.test.tsx.
describe('viewing, editing and what has changed',()=>{
 const birthday='profile.personal_details.dateofbirth',gender='profile.personal_details.gender',children='bank_statutory.income_tax_pcb.numchildren',holder='bank_statutory.bank_information.enablecustomholdername',code='profile.personal_details.employeecode';
 const wide=()=>{const view=workspace();Object.assign(view.values,{[birthday]:'1994-03-14',[gender]:'female',[children]:2,[holder]:true,[code]:'CH-0142'});for(const id of [birthday,gender,children,holder]){view.baselines[id]=id+'-proof';view.editable.push(id);}return view;};
 const edit=()=>fireEvent.click(screen.getByRole('button',{name:en.essProfile.requestEdit}));
 const box=(key:string)=>document.querySelector(`[data-profile-field="${key}"]`)!;
 it('draws the record as names and values without a single box while viewing, and says View only of a locked field in Edit',()=>{
  const {container}=mount('en',wide());
  expect(container.querySelectorAll('input,select,textarea')).toHaveLength(0);expect(container.querySelector('[data-profile-mode]')).toHaveAttribute('data-profile-mode','view');
  for(const key of [phone,code]){expect(box(key).parentElement!.tagName).toBe('DL');expect([...box(key).children].map(part=>part.tagName)).toEqual(['DT','DD']);}
  expect(box(code).querySelector('dd')).toHaveTextContent('CH-0142');expect(box(code).textContent).not.toContain(en.essProfile.viewOnly);
  edit();expect(container.querySelector('[data-profile-mode]')).toHaveAttribute('data-profile-mode','edit');
  expect(box(code).querySelector('dt')).toHaveTextContent(`${en.people.detail.employeeIdLabel} ${en.essProfile.viewOnly}`);expect(box(code).querySelector('input,select,label,[tabindex]')).toBeNull();
  expect(box(phone).textContent).not.toContain(en.essProfile.viewOnly);expect(box(phone).querySelector('dt label')).toHaveAttribute('for',box(phone).querySelector('input')!.id);
 });
 it('moves to Cancel when Edit is pressed, and back to Edit after Cancel',async()=>{
  mount('en',wide());edit();await waitFor(()=>expect(screen.getByRole('button',{name:en.essProfile.cancel})).toHaveFocus());
  fireEvent.click(screen.getByRole('button',{name:en.essProfile.cancel}));await waitFor(()=>expect(screen.getByRole('button',{name:en.essProfile.requestEdit})).toHaveFocus());
 });
 it.each([[preferred,'Another name','Recorded name'],[birthday,'1994-03-15','1994-03-14'],[gender,'male','female'],[children,'3','2'],[holder,'false','true']])('marks a change of %s, and takes the mark away when what is recorded is put back',(id,next,recorded)=>{
  mount('en',wide());edit();const control=box(id).querySelector('input,select')!;
  expect(document.querySelectorAll('[data-changed-dot="true"]')).toHaveLength(0);
  fireEvent.change(control,{target:{value:next}});expect(changedDot(id)).toBe(true);expect(document.querySelectorAll('[data-changed-dot="true"]')).toHaveLength(1);
  fireEvent.change(control,{target:{value:''}});expect(changedDot(id)).toBe(true);
  fireEvent.change(control,{target:{value:recorded}});expect(changedDot(id)).toBe(false);
  fireEvent.click(screen.getByRole('button',{name:en.essProfile.save}));expect(mocks.save).not.toHaveBeenCalled();
 });
 it('marks each filled box of a new record, and none that is still empty',()=>{
  const view=wide(),relationship='family.family_and_dependents.relationship';view.editable.push(relationship,'family.family_and_dependents.dateofbirth');view.registers=[];
  mount('en',view);edit();const tab=panel('family');fireEvent.click(within(tab).getByRole('button',{name:en.essProfile.addRecord}));
  expect(document.querySelectorAll('[data-changed-dot="true"]')).toHaveLength(0);
  fireEvent.change(within(tab).getByLabelText(en.people.detail.family.name),{target:{value:'New child'}});
  const marked=[...document.querySelectorAll('[data-changed-dot="true"]')].map(dot=>dot.closest('[data-profile-field]')!.getAttribute('data-profile-field'));expect(marked).toHaveLength(1);expect(marked[0]).toMatch(new RegExp(`^dependent:.+:${familyName}$`));
 });
 it('clears every mark after Cancel and after a save, and keeps them when the save is refused',async()=>{
  mount('en',wide());edit();const change=()=>fireEvent.change(box(preferred).querySelector('input')!,{target:{value:'Another name'}});
  change();fireEvent.click(screen.getByRole('button',{name:en.essProfile.cancel}));expect(document.querySelectorAll('[data-changed-dot="true"]')).toHaveLength(0);
  edit();change();mocks.save.mockResolvedValueOnce({ok:false,code:'stale',fieldIds:[preferred]});fireEvent.click(screen.getByRole('button',{name:en.essProfile.save}));await waitFor(()=>expect(screen.getByRole('alert')).toBeTruthy());expect(changedDot(preferred)).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:en.essProfile.save}));await waitFor(()=>expect(screen.getByRole('button',{name:en.essProfile.requestEdit})).toBeTruthy());expect(document.querySelectorAll('[data-changed-dot="true"]')).toHaveLength(0);
 });
 it('has no Clear and no Undo button, and an empty box says Not recorded',()=>{
  const view=wide();view.values[preferred]=null;mount('en',view);edit();
  expect(screen.queryAllByRole('button',{name:/clear|undo/i,hidden:true})).toHaveLength(0);expect(box(preferred).querySelector('input')).toHaveAttribute('placeholder',en.essProfile.notRecorded);
 });
 it('keeps the boxes a relationship may need in their place while it is chosen, and drops them again in View',()=>{
  const relationship='family.family_and_dependents.relationship',school='family.family_and_dependents.schoolname',view=wide();view.registers[0].values[relationship]='sibling';view.registers[0].values[school]=null;view.registers[0].baselines[relationship]='relationship-proof';view.registers[0].baselines[school]='school-proof';view.editable.push(relationship,school);
  mount('en',view);const key=(id:string)=>`dependent:${recordId}:${id}`,order=()=>[...document.querySelectorAll('[role="tabpanel"] [data-profile-field^="dependent:"]')].map(field=>field.getAttribute('data-profile-field'));panel('family');
  expect(document.querySelector(`[data-profile-field="${key(school)}"]`)).toBeNull();
  edit();const before=order();expect(before).toContain(key(school));expect(box(key(school)).querySelector('input,label')).toBeNull();
  const choose=(value:string)=>fireEvent.change(box(key(relationship)).querySelector('select')!,{target:{value}});
  choose('child');expect(order()).toEqual(before);const input=box(key(school)).querySelector('input')!;fireEvent.change(input,{target:{value:'Contoh School'}});
  // Entered, then made inapplicable: it stays to be seen, still marked, and the text below says how to correct it.
  choose('sibling');expect(order()).toEqual(before);expect(box(key(school))).toHaveTextContent('Contoh School');expect(changedDot(key(school))).toBe(true);expect(screen.getAllByText(en.essProfile.notApplicable)).toHaveLength(1);
  choose('child');expect(box(key(school)).querySelector('input')).toHaveValue('Contoh School');expect(screen.queryAllByText(en.essProfile.notApplicable)).toHaveLength(0);
  fireEvent.click(screen.getByRole('button',{name:en.essProfile.cancel}));expect(document.querySelector(`[data-profile-field="${key(school)}"]`)).toBeNull();
 });
});

describe('a hidden number',()=>{
 const start=()=>{mount();fireEvent.click(screen.getByRole('button',{name:en.essProfile.requestEdit}));return within(panel('bankStatutory')).getByLabelText(en.people.detail.bankAccount) as HTMLInputElement;};
 const save=async()=>{fireEvent.click(screen.getByRole('button',{name:en.essProfile.save}));await waitFor(()=>expect(mocks.save).toHaveBeenCalledTimes(1));return mocks.save.mock.calls[0][0].proposal.fields;};
 const type=(input:HTMLInputElement,value:string,inputType='insertText')=>fireEvent.input(input,{target:{value},inputType});
 it('is selected as a whole when the box is entered, and stays as recorded when nothing is typed',async()=>{
  const input=start();input.focus();expect([input.selectionStart,input.selectionEnd]).toEqual([0,'•••• 1234'.length]);
  input.setSelectionRange(3,3);fireEvent.click(input);expect([input.selectionStart,input.selectionEnd]).toEqual([0,'•••• 1234'.length]);
  fireEvent.blur(input);expect(changedDot(bankAccount)).toBe(false);fireEvent.click(screen.getByRole('button',{name:en.essProfile.save}));expect(mocks.save).not.toHaveBeenCalled();
 });
 it('is replaced by what is typed or pasted, whole, even when the new number ends in the same digits',async()=>{
  const input=start();type(input,'556677881234','insertFromPaste');expect(input).toHaveValue('556677881234');expect(changedDot(bankAccount)).toBe(true);
  expect(await save()).toEqual([{fieldId:bankAccount,before:'bank-proof',value:'556677881234'}]);
 });
 it('is emptied, not shortened, by a deletion in the middle of it, and goes on as an ordinary box',async()=>{
  const input=start();type(input,'•••• 123','deleteContentBackward');expect(input).toHaveValue('');expect(changedDot(bankAccount)).toBe(true);
  type(input,'9');type(input,'98');expect(input).toHaveValue('98');expect(await save()).toEqual([{fieldId:bankAccount,before:'bank-proof',value:'98'}]);
 });
 it('sends no bullet when something is typed beside it, and nothing at all when the hidden form comes back',async()=>{
  const input=start();type(input,'•••• 12349');expect(input).toHaveValue('9');type(input,'•••• 1234','historyUndo');expect(input).toHaveValue('•••• 1234');expect(changedDot(bankAccount)).toBe(false);
  type(input,'7•••• 1234');expect(await save()).toEqual([{fieldId:bankAccount,before:'bank-proof',value:'7'}]);expect(JSON.stringify(mocks.save.mock.calls)).not.toContain('•');
 });
});

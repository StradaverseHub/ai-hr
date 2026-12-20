/** Prepared rendered/interaction regressions. Actual role/save/reopen journeys remain required.
 *  9d152a92 — the Relationship field offers five relationships, so under the 5-choice rule it is the searchable
 *  picker: it is driven with the shared pickOption helper, and its value read from what the form posts. A pick
 *  must still switch the panels (the grid follows the posted relationship value). */
import {describe,expect,it,vi} from 'vitest';
import {act,render} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {createTranslator,NextIntlClientProvider} from 'next-intl';
import type {ReactNode} from 'react';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import {WorkforceValueForm} from '../app/admin/personnel/[employmentId]/workforce-value-form';
import type {WorkforceEditor,WorkforceEditorRow} from '../core/workforce-maintenance';
import {WORKFORCE_PROFILE_FIELDS,type WorkforceProfile} from '../lib/workforce-record-fields';
import {workforceMaintenanceFields} from '../lib/workforce-maintenance-fields';
import {typedCatalogues} from './helpers/message-catalogues';
import {personnelFieldChoices} from '../lib/personnel-import-contract';
import {choiceValue,isSearchableChoice,pickOption} from './helpers/choice-select';

vi.mock('../app/admin/personnel/[employmentId]/workforce-record-actions',()=>({saveWorkforceRecordAction:vi.fn()}));
const catalogues=typedCatalogues({en,ms,zh,ta,th,vi:viMessages});
type RuntimeMessages=NonNullable<Parameters<typeof createTranslator>[0]['messages']>;
const id='11111111-1111-4111-8111-111111111111';
const profile=Object.fromEntries(WORKFORCE_PROFILE_FIELDS.map(({key})=>[key,null])) as WorkforceProfile;
const child:WorkforceEditorRow={kind:'dependent',id,version:'1045',values:{relationship:'child',fullName:'Fictional child',schoolName:'Fictional school',childTaxRelief:null,isStudent:null,childReliefPercentage:50,isBeneficiary:false,isDeceased:false}};
function props(locale:keyof typeof catalogues='en',row:WorkforceEditorRow|null=child){
 const messages:RuntimeMessages=catalogues[locale];
 const root=createTranslator({locale,messages,onError:error=>{throw error;}});
 const access=createTranslator({locale,messages,namespace:'accessConfiguration',onError:error=>{throw error;}});
 const editor:WorkforceEditor={profileVersion:'1042',profile,sharedMaintain:true,employmentMaintain:true,registers:row?[row]:[],options:[]};
 return {employmentId:id,kind:'dependent' as const,row:row??undefined,values:row?.values??{isBeneficiary:false,isDeceased:false},editor,root,access};
}
/** 9d152a92 — a list of 5 or more choices is the searchable ChoiceSelect, a client component whose search box reads
 * the shared copy from the app's translation provider (the root layout supplies it); render inside the same. */
function intl(locale:keyof typeof catalogues='en'){
 return {wrapper:({children}:{children:ReactNode})=><NextIntlClientProvider locale={locale} messages={catalogues[locale] as RuntimeMessages} timeZone="Asia/Kuala_Lumpur">{children}</NextIntlClientProvider>};
}
/** The Relationship row's visible label in a locale, as the form words it. */
function relationshipLabel(locale:keyof typeof catalogues,value:string){
 const root=createTranslator({locale,messages:catalogues[locale] as RuntimeMessages,onError:error=>{throw error;}});
 const field=workforceMaintenanceFields('dependent').find(({key})=>key==='relationship')!.field;
 const choice=personnelFieldChoices(field).find(option=>option.value===value)!;
 return root.has(choice.labelKey)?root(choice.labelKey):value;
}
/** A searchable pick (each event already wrapped in act by Testing Library), then the panels' follow-up effects settle. */
async function pickRelationship(form:HTMLFormElement,locale:keyof typeof catalogues,value:string){
 pickOption('relationship',relationshipLabel(locale,value),form); await act(async () => {});
}
describe('bounded Workforce Family relationship forms',()=>{
 it.each(Object.keys(catalogues) as (keyof typeof catalogues)[])('submits only effective relationship values with one value per field in %s',async locale=>{
  const user=userEvent.setup();const view=render(<WorkforceValueForm {...props(locale)}/>,intl(locale));
  const form=view.container.querySelector('form')!;
  expect(isSearchableChoice('relationship',form),'five relationships: the searchable picker').toBe(true);
  const school=form.querySelector<HTMLInputElement>('input[name="schoolName"]')!;
  const spouse=form.querySelector<HTMLSelectElement>('select[name="spouseWorking"]')!;
  expect(school).toBeVisible();expect(spouse).not.toBeVisible();expect(spouse).toBeDisabled();
  expect(new FormData(form).get('childTaxRelief')).toBe('');
  expect(new FormData(form).get('childReliefPercentage')).toBe('50');
  await user.clear(school);await user.type(school,'Unsaved fictional child school');
  await pickRelationship(form,locale,'spouse');
  expect(spouse).toBeVisible();expect(school).not.toBeVisible();expect(school).toBeDisabled();
  const submitted=new FormData(form);
  expect(submitted.get('relationship')).toBe('spouse');expect(submitted.get('schoolName')).toBe('');
  expect(submitted.get('isStudent')).toBe('');expect(submitted.get('childTaxRelief')).toBe('');
  expect(submitted.get('fullName')).toBe('Fictional child');expect(submitted.get('expectedVersion')).toBe('1045');
  for(const {key}of workforceMaintenanceFields('dependent'))expect(submitted.getAll(key),key).toHaveLength(1);
  await pickRelationship(form,locale,'child');expect(school).toBeVisible();expect(school).toHaveValue('Unsaved fictional child school');
  const ids=[...form.querySelectorAll('[id]')].map(element=>element.id);expect(new Set(ids).size).toBe(ids.length);
 });
 it('starts a new member at the relationship choice and keeps an inactive/custom retained type usable',async()=>{
  const fresh=props('en',null);
  const view=render(<WorkforceValueForm {...fresh}/>,intl());let form=view.container.querySelector('form')!;
  expect(choiceValue('relationship',form)).toBe('');expect(form.checkValidity()).toBe(false);
  expect(form.querySelector('input[name="fullName"]')).not.toBeVisible();
  await pickRelationship(form,'en','parent');expect(form.querySelector('input[name="fullName"]')).toBeVisible();
  expect(form.querySelector('input[name="schoolName"]')).not.toBeVisible();expect(form.querySelector('select[name="spouseWorking"]')).not.toBeVisible();
  const retained:WorkforceEditorRow={...child,version:'1046',values:{...child.values,relationship:'Legacy guardian'}};
  view.rerender(<WorkforceValueForm {...props('en',retained)}/>);form=view.container.querySelector('form')!;
  expect(choiceValue('relationship',form)).toBe('Legacy guardian');expect(new FormData(form).get('relationship')).toBe('Legacy guardian');
  expect(form.querySelector('input[name="fullName"]')).toBeVisible();expect(form.querySelector('input[name="schoolName"]')).not.toBeVisible();
 });
 it('resets edited controls and relationship together when the actual row revision refreshes',async()=>{
  const user=userEvent.setup();const view=render(<WorkforceValueForm {...props()}/>,intl());
  const old=view.container.querySelector('form')!;
  await user.clear(old.querySelector<HTMLInputElement>('input[name="fullName"]')!);
  await user.type(old.querySelector<HTMLInputElement>('input[name="fullName"]')!,'Unsubmitted stale name');
  const next:WorkforceEditorRow={...child,version:'1046',values:{...child.values,relationship:'spouse',fullName:'Fresh canonical spouse'}};
  view.rerender(<WorkforceValueForm {...props('en',next)}/>);
  const current=view.container.querySelector('form')!;
  expect(current).not.toBe(old);expect(current.querySelector('[name="expectedVersion"]')).toHaveValue('1046');
  expect(current.querySelector('input[name="fullName"]')).toHaveValue('Fresh canonical spouse');
  expect(current.querySelector('select[name="spouseWorking"]')).toBeVisible();expect(current.querySelector('input[name="schoolName"]')).not.toBeVisible();
 });
 it('resets a completed Add form when the register set changes even if the Person revision did not',async()=>{
  const user=userEvent.setup();const initial=props('en',null);
  const view=render(<WorkforceValueForm {...initial}/>,intl());const old=view.container.querySelector('form')!;
  await pickRelationship(old,'en','child');
  await user.type(old.querySelector<HTMLInputElement>('input[name="fullName"]')!,'Already submitted child');
  view.rerender(<WorkforceValueForm {...initial} editor={{...initial.editor,registers:[child]}}/>);
  const current=view.container.querySelector('form')!;
  expect(current).not.toBe(old);expect(choiceValue('relationship',current)).toBe('');
  expect(new FormData(current).get('fullName')).toBe('');
 });
 it('never pairs an old typed Person value with a newly refreshed Person CAS token',async()=>{
  const user=userEvent.setup();const shared=props();const before={...shared,kind:'person' as const,section:'personal',row:undefined,values:{...profile,fullName:'Initial canonical name'}};
  const view=render(<WorkforceValueForm {...before}/>,intl());const old=view.container.querySelector('form')!;
  await user.clear(old.querySelector<HTMLInputElement>('input[name="fullName"]')!);await user.type(old.querySelector<HTMLInputElement>('input[name="fullName"]')!,'Unsubmitted old draft');
  view.rerender(<WorkforceValueForm {...before} values={{...profile,fullName:'Reopened canonical name'}} editor={{...before.editor,profileVersion:'1047'}}/>);
  const current=view.container.querySelector('form')!;
  expect(current).not.toBe(old);expect(new FormData(current).get('expectedVersion')).toBe('1047');
  expect(new FormData(current).get('fullName')).toBe('Reopened canonical name');
 });
});

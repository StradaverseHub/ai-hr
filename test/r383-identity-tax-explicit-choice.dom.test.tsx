import {afterEach,describe,expect,it} from 'vitest';
import {cleanup,fireEvent,render} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import {IdentityTaxCard} from '../components/identity-tax-card';
import {choiceValue,isSearchableChoice,pickOption} from './helpers/choice-select';
afterEach(cleanup);
/** 9d152a92 — the Active Income Tax Resident list offers seven choices, so it is the searchable picker. Its
 *  posted value is the hidden input under `taxResidency`; `required` is carried by the picker's required proxy
 *  (a hidden input takes no part in constraint validation), so validity is read from that proxy. */
const D=en.people.detail;
const LABEL:Record<string,string>={resident:D.taxResidencyResident,non_resident:D.taxResidencyNonResident,rep:D.taxResidencyRep,knowledge_worker:D.taxResidencyKnowledgeWorker,c_suite:D.taxResidencyCSuite};
function residency(container:HTMLElement){
 const posted=container.querySelector<HTMLInputElement>('input[type="hidden"][name="taxResidency"]')!;
 const root=posted.closest<HTMLElement>('[data-enter-owner="combobox"]')!;
 return {
  posted,
  value:()=>choiceValue('taxResidency',container),
  shown:()=>root.querySelector('button[aria-haspopup="listbox"]')!.textContent,
  required:()=>root.querySelector<HTMLInputElement>('input[data-combobox-required]')!,
  pick:(scheme:string)=>pickOption('taxResidency',LABEL[scheme],container),
 };
}
function view(scheme:string,confirmationRequired:boolean,companyId='synthetic-company',version=1){
 return <NextIntlClientProvider locale="en" messages={en}><IdentityTaxCard embedded action={()=>{}} employmentId="synthetic-employment" personId="synthetic-person" taxSelection={{companyId,companyName:'Synthetic employer',version,confirmationRequired}} defaults={{taxNumber:null,taxCategory:1,taxResidency:scheme,numChildren:0,childReliefMode:'manual',employerBearsTax:false,disabledIndividual:false,disabledSpouse:false,childReliefTable:null}}/></NextIntlClientProvider>;
}
function card(scheme:string,confirmationRequired:boolean){
 const rendered=render(view(scheme,confirmationRequired));
 expect(isSearchableChoice('taxResidency',rendered.container)).toBe(true);
 return {...rendered,select:residency(rendered.container),form:rendered.container.querySelector<HTMLFormElement>('form')!};
}
describe('Personnel requires an explicit category for unresolved employer contexts',()=>{
 it.each(['resident','non_resident','rep','knowledge_worker','c_suite','unsupported',''])('unresolved %s starts empty and invalid until HR makes one category choice',scheme=>{
  const {select,form}=card(scheme,true);
  expect(select.value()).toBe('');expect(select.required().required).toBe(true);expect(select.required().checkValidity()).toBe(false);
  expect(select.shown()).toBe(en.people.detail.taxSelectionChoose);
  expect(String(new FormData(form).get('taxResidency')??'')).toBe('');
  select.pick('knowledge_worker');
  expect(select.required().checkValidity()).toBe(true);expect(new FormData(form).get('taxResidency')).toBe('knowledge_worker');
 });
 it.each(['resident','non_resident','rep','knowledge_worker','c_suite'])('resolved %s retains its authoritative category',scheme=>{
  const {select,form}=card(scheme,false);
  expect(select.value()).toBe(scheme);expect(select.required().checkValidity()).toBe(true);expect(new FormData(form).get('taxResidency')).toBe(scheme);
 });
 it.each(['company','version','confirmation'] as const)('changed %s context resets a prior incentive draft alongside hidden scope',change=>{
  const {rerender,container,select,form}=card('rep',false);
  select.pick('c_suite');
  fireEvent.change(container.querySelector<HTMLInputElement>('input[name="taxNumber"]')!,{target:{value:'Keep unrelated draft'}});
  // A refresh of the SAME owner must preserve an unsaved selection and unrelated field edits.
  rerender(view('rep',false));
  expect(container.querySelector('input[type="hidden"][name="taxResidency"]')).toBe(select.posted);
  expect(select.value()).toBe('c_suite');
  expect(new FormData(form).get('taxNumber')).toBe('Keep unrelated draft');
  const companyId=change==='company'?'new-company':'synthetic-company';
  const version=change==='version'?2:1;
  const confirmation=change==='confirmation';
  rerender(view('rep',confirmation,companyId,version));
  const next=residency(container);
  expect(next.posted).not.toBe(select.posted);expect(next.value()).toBe(confirmation?'':'rep');expect(next.required().checkValidity()).toBe(!confirmation);
  const payload=new FormData(form);
  expect(payload.get('expectedTaxCompanyId')).toBe(companyId);expect(payload.get('expectedTaxSelectionVersion')).toBe(String(version));
  expect(String(payload.get('taxResidency')??'')).toBe(confirmation?'':'rep');
  next.pick('non_resident');
  expect(next.required().checkValidity()).toBe(true);expect(new FormData(form).get('taxResidency')).toBe('non_resident');
 });
 it('a new resolved revision resets the draft to its authoritative selection',()=>{
  const {rerender,container,select}=card('rep',false);select.pick('c_suite');
  rerender(view('knowledge_worker',false,'synthetic-company',2));
  const next=residency(container);
  expect(next.posted).not.toBe(select.posted);expect(next.value()).toBe('knowledge_worker');expect(next.required().checkValidity()).toBe(true);
 });
 it.each(['unsupported',''])('invalid resolved default %s also requires a real category choice',scheme=>{
  const {select}=card(scheme,false);expect(select.value()).toBe('');expect(select.required().checkValidity()).toBe(false);
 });
});

// @vitest-environment jsdom
import {describe,expect,it} from 'vitest';
import {render,screen,cleanup} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import {TaxCategoryField} from '../components/tax-category-field';
import {IdentityTaxCard} from '../components/identity-tax-card';
import {afterEach} from 'vitest';
import {choiceValue,isSearchableChoice,pickOption} from './helpers/choice-select';
afterEach(cleanup);
/** 9d152a92 — Tax Category offers five circumstances and Income Tax Resident seven, so under the 5-choice rule
 *  both are the searchable picker: picked by visible label, read from the value the form posts. */
const D=en.people.detail;
const residencyTrigger=()=>document.getElementById('income-tax-resident') as HTMLButtonElement;
const residencyRequired=()=>residencyTrigger().closest('[data-enter-owner="combobox"]')!.querySelector<HTMLInputElement>('input[data-combobox-required]');
const wrapper=(children:React.ReactNode)=><NextIntlClientProvider locale="en" messages={en}>{children}</NextIntlClientProvider>;
describe('r385 saved circumstance controls',()=>{
 it('widow reload selects its own token and posts existing Category3 separately',()=>{
  const {container}=render(wrapper(<form><TaxCategoryField mode="form" defaultValue={3} circumstance="widow_divorced"/></form>));
  expect(isSearchableChoice(screen.getByRole('button',{name:'Tax Category'}))).toBe(true);
  expect(choiceValue('taxCircumstance',container)).toBe('widow_divorced');const data=new FormData(container.querySelector('form')!);
  expect(data.get('taxCategory')).toBe('3');expect(data.get('taxCircumstance')).toBe('widow_divorced');
  pickOption('taxCircumstance',D.taxCategoryMarriedSpouseWorking,container);expect(new FormData(container.querySelector('form')!).get('taxCircumstance')).toBe('spouse_working');
  expect(new FormData(container.querySelector('form')!).getAll('taxCategory')).toEqual(['3']);
 });
 it('None disables residency but submits intentional None; returning taxable makes the existing field available without resurrecting REP',()=>{
  const {container}=render(wrapper(<IdentityTaxCard action={async()=>{}} employmentId="synthetic" personId="synthetic-person" taxSelection={{companyId:'synthetic-company',companyName:'Synthetic',version:1,confirmationRequired:false}} defaults={{taxNumber:null,taxCategory:3,taxCircumstance:'widow_divorced',taxResidency:'rep',numChildren:0,childReliefMode:'manual',employerBearsTax:false,disabledIndividual:false,disabledSpouse:false,childReliefTable:null}}/>));
  const form=container.querySelector('form')!;
  pickOption('taxCircumstance',D.taxCategoryNone,form);
  const resident=residencyTrigger();expect(isSearchableChoice(resident)).toBe(true);
  expect(resident.disabled).toBe(true);expect(choiceValue(resident)).toBe('none');expect(new FormData(form).getAll('taxResidency')).toEqual(['none']);
  pickOption('taxCircumstance',D.taxCategoryMarriedSpouseWorking,form);expect(residencyTrigger()).toBe(resident);expect(resident.disabled).toBe(false);expect(choiceValue(resident)).toBe('');
  expect(residencyRequired()?.required).toBe(true);expect(residencyRequired()?.checkValidity()).toBe(false);
 });
});

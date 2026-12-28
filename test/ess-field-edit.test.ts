/** Board 07c1e459 — what counts as a change on My Profile, and what is sent when a hidden number is typed over. */
import {describe,expect,it} from 'vitest';
import {maskedEdit,sameEssValue} from '../lib/ess-field-edit';

const text={type:'text'},number={type:'number'},currency={type:'currency'},date={type:'date'},yesNo={type:'boolean'};
describe('sameEssValue',()=>{
 it('reads nothing recorded, no value and an emptied box as the same',()=>{
  for(const a of [null,undefined,''])for(const b of [null,undefined,''])expect(sameEssValue(text,a,b)).toBe(true);
  for(const empty of [null,undefined,'']){expect(sameEssValue(text,empty,'a')).toBe(false);expect(sameEssValue(number,empty,0)).toBe(false);expect(sameEssValue(yesNo,empty,false)).toBe(false);}
 });
 it('compares numbers and money as numbers, and nothing else as numbers',()=>{
  expect(sameEssValue(number,'3',3)).toBe(true);expect(sameEssValue(currency,'4200.00',4200)).toBe(true);expect(sameEssValue(currency,4200,4200.5)).toBe(false);
  // A phone number, an account number or a code is text: a leading zero is a difference.
  expect(sameEssValue(text,'0123','123')).toBe(false);expect(sameEssValue(text,'4200.00','4200')).toBe(false);
 });
 it('compares dates, lists and yes or no by what they say',()=>{
  expect(sameEssValue(date,'2026-01-02','2026-01-02')).toBe(true);expect(sameEssValue(date,'2026-01-02','2026-01-03')).toBe(false);
  expect(sameEssValue(yesNo,true,true)).toBe(true);expect(sameEssValue(yesNo,true,false)).toBe(false);
  expect(sameEssValue(text,'Aisyah','Aisyah ')).toBe(false);
 });
});

describe('maskedEdit',()=>{
 const mask='•••• 5521',first={untouched:true},later={untouched:false};
 it('leaves the stored number alone while the hidden form is unchanged or brought back',()=>{
  expect(maskedEdit(mask,mask,first)).toEqual({changed:false});expect(maskedEdit(mask,mask,later)).toEqual({changed:false});
 });
 it('takes a number typed or pasted over the selected box as it was entered',()=>{
  expect(maskedEdit(mask,'9876543210',first)).toEqual({changed:true,value:'9876543210'});
  expect(maskedEdit(mask,'  9876543210 ',first)).toEqual({changed:true,value:'9876543210'});
  // Spaces and dashes inside belong to the person's answer; the server judges the format.
  expect(maskedEdit(mask,'940314-10-5521',first)).toEqual({changed:true,value:'940314-10-5521'});
 });
 it('keeps every digit of a new number that ends, or begins, like the hidden one',()=>{
  expect(maskedEdit(mask,'512233445521',first)).toEqual({changed:true,value:'512233445521'});
  expect(maskedEdit(mask,'5521',first)).toEqual({changed:true,value:'5521'});
  // The first key of a new number that is also the last digit shown.
  expect(maskedEdit(mask,'1',first)).toEqual({changed:true,value:'1'});
 });
 it('never takes the digits left over from the hidden form for a number: taking something away empties the box',()=>{
  for(const next of ['•••• 552','•••• 5','••• 5521','5521',' 5521','••••',''])expect(maskedEdit(mask,next,{untouched:true,deleted:true})).toEqual({changed:true,value:null});
 });
 it('counts only what was entered beside bullets that are still there',()=>{
  expect(maskedEdit(mask,'•••• 55219',first)).toEqual({changed:true,value:'9'});
  expect(maskedEdit(mask,'9•••• 5521',first)).toEqual({changed:true,value:'9'});
  expect(maskedEdit(mask,'•••• 123455521',first)).toEqual({changed:true,value:'12345'});
  expect(maskedEdit(mask,'•••• 9876',first)).toEqual({changed:true,value:'9876'});
 });
 it('goes on as an ordinary box once something was entered',()=>{
  expect(maskedEdit(mask,'98',later)).toEqual({changed:true,value:'98'});expect(maskedEdit(mask,'9',{untouched:false,deleted:true})).toEqual({changed:true,value:'9'});
  expect(maskedEdit(mask,'5521',later)).toEqual({changed:true,value:'5521'});expect(maskedEdit(mask,'',{untouched:false,deleted:true})).toEqual({changed:true,value:null});
 });
 it('never lets a bullet through, whatever is typed, pasted or taken away',()=>{
  const pieces=['•','••••','•••• ','5521','9','•••• 5521','∙·●','940314105521',''];
  for(const a of pieces)for(const b of pieces)for(const untouched of [true,false])for(const deleted of [true,false]){
   const result=maskedEdit(mask,a+b,{untouched,deleted});
   if(result.changed)expect(result.value??'',JSON.stringify([a+b,untouched,deleted])).not.toMatch(/[•●∙·]/);
   else expect(a+b).toBe(mask);
  }
 });
});

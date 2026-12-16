'use client';

import {useEffect,useRef,useState,type ReactNode} from 'react';
import {dependentFieldApplies} from '@/lib/dependent-vocabulary';
import {personnelCarry} from '@/lib/personnel-form-contract';

export type WorkforceFieldSlot={name:string;fieldId:string;emptyValue:string;content:ReactNode};

/** Only relationship state crosses this boundary. Labels, options and controls stay server-owned.
 * Disabled hidden fields never submit stale values; finite blank placeholders retain the action's
 * exact field contract. The canonical normalizer still decides what can be stored.
 *
 * 9d152a92 — the Relationship field is a server-rendered ChoiceSelect. Below 5 choices it is a native <select>
 * and its `change` event bubbles to the grid as before. From 5 choices it is the searchable picker, which fires
 * no DOM change event; what it will post is its hidden `relationship` input, so the grid watches that input's
 * value instead. Either way the panels follow the value the form will submit. */
export function WorkforceRelationshipFields({initialRelationship,fields}:{initialRelationship:string;fields:WorkforceFieldSlot[]}){
 const [relationship,setRelationship]=useState(initialRelationship);
 const grid=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  const posted=grid.current?.querySelector<HTMLInputElement>('input[type="hidden"][name="relationship"]');
  if(!posted)return;
  const observer=new MutationObserver(()=>setRelationship(posted.value));
  observer.observe(posted,{attributes:true,attributeFilter:['value']});
  return()=>observer.disconnect();
 },[]);
 return <div ref={grid} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" onChange={event=>{
  if(event.target instanceof HTMLSelectElement&&event.target.name==='relationship')setRelationship(event.target.value);
 }}>
  {fields.map(field=>{
   const applicable=field.name==='relationship'||Boolean(relationship)&&dependentFieldApplies(relationship,field.name);
   return <div key={field.name} hidden={!applicable} className="min-w-0">
    {!applicable&&<input {...personnelCarry(field.fieldId)} value={field.emptyValue}/>}
    <fieldset disabled={!applicable} className="min-w-0">{field.content}</fieldset>
   </div>;
  })}
 </div>;
}

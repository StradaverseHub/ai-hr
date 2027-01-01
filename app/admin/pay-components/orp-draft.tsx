'use client';
/**
 * db45b286 — the pay item as it stands on the form, shared by its two islands: the ORP tick boxes (orp-config.tsx) and
 * the calculation (pay-rule-editor.tsx). What an ORP total counts depends on both, for example "ticked for overtime" and
 * "worked out from the Overtime ORP" together leave the item out. The list always comes from planOrpTotals, the same
 * function payroll uses, over the saved pay items with this one replaced by the form's values.
 */
import {createContext,useCallback,useContext,useMemo,useState,type ReactNode} from 'react';
import {planOrpTotals,ORP_TOTAL_REFS,type OrpTotalRef,type PayRule} from '@/packs/payroll/client';
import type {OrpTotalItemLists} from '@/components/orp-total-items';

/** A saved pay item with what decides its place in the totals. */
export type OrpCatalogueItem={code:string;name:string;kind:string;rule:PayRule|null;nonPayable:boolean;orpUnpaidLeave:boolean;orpOvertime:boolean};
export type OrpDraft={code:string;kind:string;rule:PayRule|null;orpUnpaidLeave:boolean;orpOvertime:boolean};
type OrpDraftValue={
 update(patch:Partial<OrpDraft>):void;
 lists:OrpTotalItemLists;
 /** The totals this item is ticked for and cannot be part of, because its own amount is worked out from them. */
 ownLeftOut:readonly OrpTotalRef[];
};

const OrpDraftContext=createContext<OrpDraftValue|null>(null);
/** Null outside Pay Items: the assistant's form has no saved items to list. */
export const useOrpDraft=()=>useContext(OrpDraftContext);
/** A new item has no code until it is typed. No saved code can equal this. */
const UNNAMED='(this item)';

export function OrpDraftProvider({items,initial,children}:{items:readonly OrpCatalogueItem[];initial:OrpDraft;children:ReactNode}){
 const [draft,setDraft]=useState(initial);
 // The calculation hands over a new rule object whenever it draws. Rules are compared by what they say: an equal one is no
 // change, or the form would draw, hand over and draw again without end.
 const update=useCallback((patch:Partial<OrpDraft>)=>setDraft(now=>(Object.keys(patch) as (keyof OrpDraft)[]).every(key=>key==='rule'?JSON.stringify(now.rule)===JSON.stringify(patch.rule??null):Object.is(now[key],patch[key]))?now:{...now,...patch}),[]);
 const {lists,ownLeftOut}=useMemo(()=>{
  const own=draft.code.trim().toUpperCase()||UNNAMED,names=new Map(items.map(item=>[item.code.trim().toUpperCase(),item.name]));
  const plan=planOrpTotals([...items.filter(item=>item.code.trim().toUpperCase()!==own),{...draft,code:own,nonPayable:draft.kind==='non_payable'}]);
  const named=(codes:ReadonlySet<string>)=>[...codes].filter(code=>code!==UNNAMED).sort().map(code=>({code,name:names.get(code)??code}));
  return {lists:Object.fromEntries(ORP_TOTAL_REFS.map(ref=>[ref,{counted:named(plan.members[ref]),leftOut:named(plan.leftOut[ref])}])) as OrpTotalItemLists,
   ownLeftOut:ORP_TOTAL_REFS.filter(ref=>plan.leftOut[ref].has(own))};
 },[draft,items]);
 const value=useMemo(()=>({update,lists,ownLeftOut}),[update,lists,ownLeftOut]);
 return <OrpDraftContext.Provider value={value}>{children}</OrpDraftContext.Provider>;
}

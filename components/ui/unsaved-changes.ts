'use client';
/** Warn before leaving a page with unsaved grid edits: the browser's own prompt on reload/close, and a confirmation
 * on in-app links (captured before Next.js handles the click). Shared by the Rewards editable grids (PAT Inputs
 * board 2103041d, Role permissions board db14e49c). `allow` lets downloads and exports through without a prompt. */
import {useEffect,useRef} from 'react';

export function useUnsavedChangesGuard(dirty:boolean,message:string,allow?:(link:HTMLAnchorElement)=>boolean){
 useEffect(()=>{
  if(!dirty)return;
  const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};
  const leave=(event:MouseEvent)=>{
   const link=(event.target as Element|null)?.closest?.('a[href]') as HTMLAnchorElement|null;
   if(!link||link.hasAttribute('download')||allow?.(link))return;
   if(!window.confirm(message)){event.preventDefault();event.stopPropagation();}
  };
  window.addEventListener('beforeunload',warn);document.addEventListener('click',leave,true);
  return()=>{window.removeEventListener('beforeunload',warn);document.removeEventListener('click',leave,true);};
 },[dirty,message,allow]);
}

/** The browser's own Back button, which neither the prompt on reload nor the one on links can see: an App Router Back is
 * a move inside the page, with nothing to cancel. Once the page has edits, one extra history entry at the same address is
 * added, so the first Back lands on it and the reader is asked. Staying adds the entry again; leaving goes one step further
 * back. With nothing unsaved any more, Back simply goes on. The same approach as components/tab-save-scope.tsx.
 *
 * Returns whether the extra entry is there: a page that saves and moves on should then replace it, not add to it. */
export function useUnsavedBackGuard(dirty:boolean,message:string){
 const current=useRef({dirty,message}),armed=useRef(false);
 useEffect(()=>{current.current={dirty,message};},[dirty,message]);
 useEffect(()=>{
  if(!dirty||armed.current)return;
  sameAddressEntry();armed.current=true;
 },[dirty]);
 useEffect(()=>{
  let leaving=false;
  const back=(event:PopStateEvent)=>{
   if(!armed.current||leaving)return;
   event.stopImmediatePropagation();
   if(current.current.dirty&&!window.confirm(current.current.message)){sameAddressEntry();return;}
   leaving=true;window.history.back();
  };
  // Capture, so it runs before the router's own listener.
  window.addEventListener('popstate',back,true);
  return()=>window.removeEventListener('popstate',back,true);
 },[]);
 return armed;
}

/** The router's own state is kept on the entry, so the router reads it as the page it already shows. */
const sameAddressEntry=()=>window.history.pushState({...window.history.state,unsavedChanges:true},'',window.location.href);

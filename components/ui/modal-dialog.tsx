'use client';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {cn} from '@/lib/utils';

/** 274894d1 — a native modal <dialog>: the page behind it keeps its place, the browser holds the focus inside, and the focus goes back to
 *  what opened it. Escape asks the caller; nothing closes by itself: where the browser closes it all the same (Chrome, when Escape is pressed
 *  again and again), the caller is asked as well, and where the caller keeps it open it is shown again. A caller that has closed it is not
 *  asked once more. The focus starts on `data-first-focus`, or else on the first control.
 *  `children` are drawn by the caller only while it is open. */
export function ModalDialog({open,opener,onCancel,labelledBy,className,children,...data}:{open:boolean;/** Where the focus goes back to. */opener:Element|null;onCancel:()=>void;labelledBy:string;className?:string;children:ReactNode}&{[key:`data-${string}`]:string|boolean|undefined}){
 const dialog=useRef<HTMLDialogElement>(null),back=useRef<Element|null>(null),[shut,setShut]=useState(0);
 useEffect(()=>{
  const element=dialog.current;if(!element)return;
  if(open){
   back.current=opener;
   if(!element.open){if(typeof element.showModal==='function')element.showModal();else element.setAttribute('open','');element.querySelector<HTMLElement>('[data-first-focus]')?.focus({preventScroll:true});}
  }else if(element.open){
   if(typeof element.close==='function')element.close();else element.removeAttribute('open');
   // A button that was waiting (disabled) when the dialog opened had lost the focus by then, so the browser cannot give it back itself.
   const {activeElement}=document;
   if((!activeElement||activeElement===document.body||element.contains(activeElement))&&back.current instanceof HTMLElement)back.current.focus({preventScroll:true});
  }
 },[open,opener,shut]);
 return <dialog ref={dialog} aria-labelledby={labelledBy} {...data} onCancel={event=>{event.preventDefault();onCancel();}} onClose={()=>{if(open&&!dialog.current?.open){onCancel();setShut(was=>was+1);}}}
  className={cn('m-auto w-[calc(100vw-1.5rem)] overflow-hidden rounded-lg border border-border bg-card p-0 text-foreground shadow-xl backdrop:bg-black/40',className)}>{children}</dialog>;
}

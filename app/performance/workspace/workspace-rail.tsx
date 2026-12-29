'use client';

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import * as Dialog from '@radix-ui/react-dialog';
import { useTranslations } from 'next-intl';

export const TODO_SLOT='journey-todo';
const still=()=>()=>{};

/** The journey's narrow rail becomes a modal left drawer on phones. */
export function WorkspaceRail({children,label,fill,count,beside,foot}:{children:ReactNode;label:string;/** Kept at the bottom, under the scrolling list. */foot?:ReactNode;/** What waits for the reader, on the phone button. */count?:number;/** Put the phone button in the page's place for it. */beside?:boolean;/** As tall as the panel beside it. */fill?:boolean}) {
 const [open,setOpen]=useState(false);
 const t=useTranslations('components.drawer');
 // The phone button sits beside Mine and Team, where the page leaves a place for it.
 const slot=useSyncExternalStore(still,()=>beside?document.getElementById(TODO_SLOT):null,()=>null);
 useEffect(()=>{
  const desktop=window.matchMedia('(min-width: 1024px)');
  const closeOnDesktop=()=>{if(desktop.matches)setOpen(false);};
  desktop.addEventListener('change',closeOnDesktop);
  return ()=>desktop.removeEventListener('change',closeOnDesktop);
 },[]);
 const trigger=<Dialog.Trigger className="flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-[9px] border border-border bg-card px-3 text-sm font-semibold text-primary lg:hidden"><span aria-hidden="true">☰</span>{label}{!!count&&<span className="min-w-5 rounded-full bg-primary px-1.5 text-center text-[max(10px,0.6875rem)] tabular-nums leading-5 text-primary-foreground">{count}</span>}</Dialog.Trigger>;
 return <>
  <aside className={`${fill?'h-full min-h-0':'sticky top-4 h-[max(420px,calc(100dvh-16.75rem))]'} hidden min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card lg:flex`}><div className="min-h-0 flex-1 overflow-y-auto">{children}</div>{foot&&<div className="border-t border-border p-3">{foot}</div>}</aside>
  <Dialog.Root open={open} onOpenChange={setOpen}>
   {slot?createPortal(trigger,slot):trigger}
   <Dialog.Portal>
    <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40"/>
    <Dialog.Content aria-describedby={undefined} className="fixed inset-y-0 left-0 z-50 w-[min(20rem,85vw)] overflow-y-auto border-r border-border bg-card shadow-xl outline-none">
     <header className="flex min-h-14 items-center justify-between border-b border-border px-4"><Dialog.Title className="text-sm font-semibold">{label}</Dialog.Title><Dialog.Close className="flex size-11 items-center justify-center rounded-md hover:bg-muted" aria-label={t('close')}><span aria-hidden="true">×</span></Dialog.Close></header>
     <div onClick={event=>{if(event.target instanceof Element&&event.target.closest('a'))setOpen(false);}}>{children}{foot&&<div className="border-t border-border p-3">{foot}</div>}</div>
    </Dialog.Content>
   </Dialog.Portal>
  </Dialog.Root>
 </>;
}

'use client';
import Link from 'next/link';
import {useEffect,useRef,type ReactNode} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {X} from 'lucide-react';

/** Board 606b13aa: the v42 sheet (request, mid-year set, raise). It opens in place from the page's URL (?request=,
 * ?set=, ?new=, ?edit=), takes focus, and closes with Escape, the backdrop or the close button back to the list. */
export function OffcycleSheet({closeHref,label,head,foot,children}:{closeHref:string;label:string;head:ReactNode;foot?:ReactNode;children:ReactNode}){
 const t=useTranslations('rewardDeskOffcycle'),router=useRouter(),ref=useRef<HTMLElement>(null);
 useEffect(()=>{
  const previous=document.activeElement as HTMLElement|null;ref.current?.focus();
  const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();router.push(closeHref,{scroll:false});}};
  document.addEventListener('keydown',key);document.body.style.overflow='hidden';
  return()=>{document.removeEventListener('keydown',key);document.body.style.overflow='';previous?.focus?.();};
 },[closeHref,router]);
 return <div className="fixed inset-0 z-50 flex items-end justify-center">
  <Link href={closeHref} scroll={false} aria-hidden="true" tabIndex={-1} className="absolute inset-0 bg-black/40"/>
  <section ref={ref} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} data-testid="offcycle-sheet"
   className="relative flex max-h-[92dvh] w-full max-w-[52rem] flex-col rounded-t-2xl bg-background shadow-xl outline-none sm:max-h-[88dvh]">
   <span aria-hidden="true" className="mx-auto mt-2 h-1 w-10 rounded-full bg-muted-foreground/30"/>
   <header className="flex items-start gap-3 border-b border-border p-4 sm:p-5">
    <div className="min-w-0 flex-1">{head}</div>
    <Link href={closeHref} scroll={false} aria-label={t('close')} className="inline-flex size-9 items-center justify-center rounded-md hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><X className="size-4" aria-hidden="true"/></Link>
   </header>
   <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">{children}</div>
   {foot&&<footer className="border-t border-border bg-muted/40 p-4 sm:p-5">{foot}</footer>}
  </section>
 </div>;
}

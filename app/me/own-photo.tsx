'use client';
import {useEffect,useRef,useState,type FormEvent,type RefObject} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {useTranslations} from 'next-intl';
import {Camera} from 'lucide-react';
import {Avatar,Button} from '@/components/ui';
import {PHOTO_MAX_BYTES} from '@/lib/profile-photo-limits';
import {saveOwnPhotoAction} from './own-photo-action';

const PHOTO_TYPES=['image/png','image/jpeg'];
type Chosen={file:File;url:string|null};
function release(preview:RefObject<string|null>){if(preview.current)URL.revokeObjectURL(preview.current);preview.current=null;}

/** Board 07c1e459 — the photo at the top of My Profile. Where a new one may be sent it is a button: press it, choose a file, look
 * at it and send it to HR. The change is its own request, so it works while viewing and while editing, and it never waits for
 * Save changes. Everywhere else (not allowed, or one is already waiting for HR) it is the plain picture.
 *
 * The type and size are looked at here first, so that a wrong file is refused before it is sent; the server looks at the bytes
 * themselves and decides (core/person-photo.ts). */
export function OwnPhoto({employmentId,name,src,canChange}:{employmentId:string;name:string;src:string|null;canChange:boolean}){
 const t=useTranslations('essProfile');
 const [chosen,setChosen]=useState<Chosen|null>(null),[error,setError]=useState<string|null>(null),[busy,setBusy]=useState(false),[sent,setSent]=useState(false);
 const picker=useRef<HTMLInputElement>(null),button=useRef<HTMLButtonElement>(null),frame=useRef<HTMLDivElement>(null),sending=useRef(false),preview=useRef<string|null>(null);
 useEffect(()=>()=>release(preview),[]);
 // Once HR has a photo to look at, the button is gone. The reader was on it, so they stay in its place.
 useEffect(()=>{if(sent&&!canChange)frame.current?.focus();},[sent,canChange]);
 function choose(file:File|undefined){
  if(!file)return;
  release(preview);setSent(false);
  const refusal=!PHOTO_TYPES.includes(file.type)?t('photoWrongType'):file.size>PHOTO_MAX_BYTES?t('photoTooLarge'):null;
  if(!refusal)preview.current=URL.createObjectURL(file);
  setError(refusal);setChosen({file,url:preview.current});
 }
 function close(){if(sending.current)return;release(preview);setChosen(null);setError(null);}
 async function send(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!chosen?.url||sending.current)return;
  sending.current=true;setBusy(true);setError(null);
  try{
   const data=new FormData();data.append('employmentId',employmentId);data.append('photo',chosen.file);
   const result=await saveOwnPhotoAction(data);
   if(!result.ok){setError(result.message);return;}
   release(preview);setChosen(null);setSent(true);
  }catch{setError(t('photoSaveFailed'));}finally{sending.current=false;setBusy(false);}
 }
 return <div ref={frame} tabIndex={sent&&!canChange?-1:undefined} className="shrink-0 rounded-full">
  {canChange?<button ref={button} type="button" aria-label={t('changePhoto')} onClick={()=>picker.current?.click()} className="group/photo relative block size-20 cursor-pointer rounded-full!">
   <Avatar name={name} src={src} className="size-20"/>
   <span aria-hidden="true" data-photo-camera className="absolute -bottom-0.5 -right-0.5 grid size-7 place-items-center rounded-full border border-border bg-card text-foreground opacity-0 shadow-sm transition-opacity duration-150 group-hover/photo:opacity-100 group-focus-visible/photo:opacity-100 pointer-coarse:opacity-100 [@media(hover:none)]:opacity-100 motion-reduce:transition-none"><Camera className="size-4"/></span>
  </button>:<Avatar name={name} src={src} className="size-20"/>}
  <span role="status" className="sr-only">{sent?t('pendingPhoto'):null}</span>
  {/* Emptied after every choice, so that the same file can be chosen again. */}
  {canChange&&<input ref={picker} type="file" accept={PHOTO_TYPES.join(',')} hidden data-photo-file onChange={event=>{const file=event.target.files?.[0];event.target.value='';choose(file);}}/>}
  <Dialog.Root open={chosen!==null} onOpenChange={open=>{if(!open)close();}}>
   <Dialog.Portal>
    <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50"/>
    {/* Held by its top edge, with the reason below the buttons: a refusal moves nothing. */}
    <Dialog.Content onCloseAutoFocus={event=>{event.preventDefault();button.current?.focus();}} className="fixed left-1/2 top-[12dvh] z-50 max-h-[calc(88dvh-1rem)] w-[min(28rem,calc(100%-2rem))] -translate-x-1/2 overflow-y-auto rounded-lg border border-border bg-card p-4 shadow-lg sm:p-5">
     <Dialog.Title className="text-base font-semibold">{t('ownPhoto')}</Dialog.Title>
     <form onSubmit={send} className="mt-4 space-y-4">
      <div className="flex items-center gap-4">
       {/* eslint-disable-next-line @next/next/no-img-element -- an object URL of the file just chosen, never a static asset */}
       {chosen?.url?<img src={chosen.url} alt={t('proposedPhoto')} className="size-20 shrink-0 rounded-full object-cover ring-1 ring-border"/>:<Avatar name={name} src={src} className="size-20"/>}
       <div className="min-w-0"><p className="text-sm [overflow-wrap:anywhere]">{chosen?.file.name}</p><Dialog.Description className="mt-1 text-xs text-muted-foreground">{t('photoFormats')}</Dialog.Description></div>
      </div>
      <div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="outline" disabled={busy} onClick={close}>{t('cancel')}</Button><Button type="submit" aria-busy={busy} disabled={busy||!chosen?.url} className="relative px-8 [&>.action-spinner]:absolute [&>.action-spinner]:left-2.5 [&>.action-spinner]:me-0">{t('submitPhoto')}</Button></div>
      {error&&<p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-200">{error}</p>}
     </form>
    </Dialog.Content>
   </Dialog.Portal>
  </Dialog.Root>
 </div>;
}

'use server';
import {ProfileRoutingError} from '@/core/profile-routing';
import {EssProfileError} from '@/lib/personnel-ess-model';
import {getSession} from '@/lib/session';
import {setOwnPersonPhoto,PHOTO_MAX_BYTES} from '@/core/person-photo';
import {revalidatePath} from 'next/cache';
import {getTranslations} from 'next-intl/server';
/** Sends an own photo to HR for approval. A refusal is an answer, not a redirect, so that the window the photo was chosen in can
 * say why and the page behind it stays as it is (board 07c1e459). */
export async function saveOwnPhotoAction(data:FormData):Promise<{ok:true}|{ok:false;message:string}>{
 const s=await getSession(),t=await getTranslations('essProfile');
 const employmentId=String(data.get('employmentId')??'');
 try{
  const file=data.get('photo');if(!(file instanceof File)||file.size<1||file.size>PHOTO_MAX_BYTES)throw new Error('invalid');
  await setOwnPersonPhoto(s,{employmentId,content:Buffer.from(await file.arrayBuffer()),fileName:file.name});
 }catch(error){const key=error instanceof ProfileRoutingError||error instanceof EssProfileError&&error.code==='unavailable'?'photoRouteUnavailable':error instanceof EssProfileError&&error.code==='stale'?'photoAlreadyPending':'photoSaveFailed';return {ok:false,message:t(key)};}
 // Draws /me again with the photo waiting for HR; the person stays where they are.
 revalidatePath('/me');return {ok:true};
}

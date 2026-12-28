/** Board 07c1e459 — what sending an own photo answers. It used to redirect; now every outcome is an answer the window can show, with
 * the same three reasons as before, and the page is drawn again only when a photo was really handed in. */
import {beforeEach,describe,expect,it,vi} from 'vitest';
import en from '../messages/en.json';
const mocks=vi.hoisted(()=>({photo:vi.fn(),revalidate:vi.fn(),redirect:vi.fn(),session:{tenantId:'fixture'}}));
vi.mock('next/cache',()=>({revalidatePath:mocks.revalidate}));
vi.mock('next/navigation',()=>({redirect:mocks.redirect}));
vi.mock('next-intl/server',()=>({getTranslations:async()=>(key:string)=>(en.essProfile as unknown as Record<string,string>)[key]}));
vi.mock('../lib/session',()=>({getSession:async()=>mocks.session}));
vi.mock('../core/person-photo',async()=>({setOwnPersonPhoto:mocks.photo,PHOTO_MAX_BYTES:(await import('../lib/profile-photo-limits')).PHOTO_MAX_BYTES}));
vi.mock('../core/profile-routing',()=>({ProfileRoutingError:class ProfileRoutingError extends Error{}}));
import {saveOwnPhotoAction} from '../app/me/own-photo-action';
import {ProfileRoutingError} from '../core/profile-routing';
import {EssProfileError} from '../lib/personnel-ess-model';
import {PHOTO_MAX_BYTES} from '../lib/profile-photo-limits';
const form=(photo:unknown=new File([new Uint8Array([1,2,3])],'me.png',{type:'image/png'}))=>{const data=new FormData();data.set('employmentId','employment-1');if(photo!==undefined&&photo!==null)data.set('photo',photo as File);return data;};
beforeEach(()=>{vi.clearAllMocks();mocks.photo.mockResolvedValue(undefined);});
describe('saveOwnPhotoAction',()=>{
 it('hands the bytes, the name and the employment to the photo owner as the caller, and draws the page again',async()=>{
  expect(await saveOwnPhotoAction(form())).toEqual({ok:true});
  expect(mocks.photo).toHaveBeenCalledTimes(1);expect(mocks.photo).toHaveBeenCalledWith(mocks.session,{employmentId:'employment-1',content:Buffer.from([1,2,3]),fileName:'me.png'});
  expect(mocks.revalidate).toHaveBeenCalledTimes(1);expect(mocks.revalidate).toHaveBeenCalledWith('/me');expect(mocks.redirect).not.toHaveBeenCalled();
 });
 it.each([
  ['no reviewer can be found',()=>new ProfileRoutingError('missing'),en.essProfile.photoRouteUnavailable],
  ['sending photos is switched off',()=>new EssProfileError('unavailable'),en.essProfile.photoRouteUnavailable],
  ['another photo is waiting',()=>new EssProfileError('stale'),en.essProfile.photoAlreadyPending],
  ['the bytes are not a picture',()=>new Error('signature'),en.essProfile.photoSaveFailed],
 ])('answers with the reason when %s, and draws nothing again',async(_name,error,message)=>{
  mocks.photo.mockRejectedValueOnce(error());expect(await saveOwnPhotoAction(form())).toEqual({ok:false,message});expect(mocks.revalidate).not.toHaveBeenCalled();expect(mocks.redirect).not.toHaveBeenCalled();
 });
 it('checks file and size itself, whatever the browser let through',async()=>{
  for(const photo of [null,'text',new File([],'empty.png',{type:'image/png'}),new File([new Uint8Array(PHOTO_MAX_BYTES+1)],'large.png',{type:'image/png'})])expect(await saveOwnPhotoAction(form(photo))).toEqual({ok:false,message:en.essProfile.photoSaveFailed});
  expect(mocks.photo).not.toHaveBeenCalled();
 });
});

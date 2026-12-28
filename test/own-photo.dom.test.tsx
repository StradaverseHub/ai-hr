/** Board 07c1e459 — the photo at the top of My Profile: when it is a button, what is refused before it is sent, what a refusal and
 * a success leave on the screen, and the question about unsaved edits. The server's own rules are test/ess-photo-approval.test.ts
 * and test/ess-profile-routes-and-photo.test.ts; how it looks is test/my-profile-view-edit-07c1e459.browser.test.tsx. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import {PHOTO_MAX_BYTES} from '../lib/profile-photo-limits';
import {profileFacts,profileWorkspace} from './helpers/my-profile-fixture';
import {__resetUnsavedGuards} from '../lib/unsaved-changes';
const mocks=vi.hoisted(()=>({send:vi.fn(),save:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:vi.fn()})}));
vi.mock('../app/me/own-photo-action',()=>({saveOwnPhotoAction:mocks.send}));
vi.mock('../app/me/profile-edit-actions',()=>({saveMyProfileEditAction:mocks.save,readMyProfileMovementAction:vi.fn()}));
import {OwnPhoto} from '../app/me/own-photo';
import {ProfileEditor} from '../app/me/profile-editor';
const words=en.essProfile,EMPLOYMENT='00000000-0000-4000-8000-0000000007c1';
const picture=(name='me.png',type='image/png',size=64)=>new File([new Uint8Array(size)],name,{type});
const tree=(canChange=true,editor=false)=><NextIntlClientProvider locale="en" messages={en} onError={error=>{throw error;}}><OwnPhoto employmentId={EMPLOYMENT} name="Aisyah Contoh" src={null} canChange={canChange}/>{editor&&<ProfileEditor workspace={profileWorkspace()} facts={profileFacts()} extraPanels={{}} history={[]}/>}</NextIntlClientProvider>;
const button=()=>screen.getByRole('button',{name:words.changePhoto});
const picker=()=>document.querySelector<HTMLInputElement>('input[data-photo-file]')!;
const choose=(file:File)=>fireEvent.change(picker(),{target:{files:[file]}});
const submit=()=>within(screen.getByRole('dialog')).getByRole('button',{name:words.submitPhoto});
const created=vi.fn((_file:Blob)=>`blob:fixture-${created.mock.calls.length}`),revoked=vi.fn();
beforeEach(()=>{vi.clearAllMocks();__resetUnsavedGuards();mocks.send.mockResolvedValue({ok:true});Object.assign(URL,{createObjectURL:created,revokeObjectURL:revoked});});
afterEach(()=>{cleanup();vi.restoreAllMocks();});

describe('the photo on My Profile',()=>{
 it('is the plain picture where a new one may not be sent',()=>{
  render(tree(false));expect(screen.queryByRole('button')).toBeNull();expect(picker()).toBeNull();expect(document.body.textContent).toContain('AC');
 });
 it('opens the file chooser from a real button, and takes PNG and JPEG only',()=>{
  render(tree());const opened=vi.spyOn(picker(),'click').mockImplementation(()=>{});
  button().focus();expect(button()).toHaveFocus();fireEvent.click(button());expect(opened).toHaveBeenCalledTimes(1);
  expect(picker()).toHaveAttribute('accept','image/png,image/jpeg');expect(screen.queryByRole('dialog')).toBeNull();
 });
 it('shows the chosen picture and its name, sends the file with the employment, and closes',async()=>{
  const {rerender}=render(tree());const file=picture();choose(file);
  const dialog=screen.getByRole('dialog',{name:words.ownPhoto});expect(within(dialog).getByRole('img',{name:words.proposedPhoto})).toHaveAttribute('src','blob:fixture-1');
  expect(dialog).toHaveTextContent('me.png');expect(dialog).toHaveTextContent(words.photoFormats);expect(picker().value).toBe('');
  fireEvent.click(submit());await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
  expect(mocks.send).toHaveBeenCalledTimes(1);const data=mocks.send.mock.calls[0][0] as FormData;expect(data.get('employmentId')).toBe(EMPLOYMENT);expect((data.get('photo') as File).name).toBe('me.png');expect([...data.keys()]).toEqual(['employmentId','photo']);
  expect(revoked).toHaveBeenCalledWith('blob:fixture-1');expect(screen.getByRole('status')).toHaveTextContent(words.pendingPhoto);
  // The page comes back with the photo waiting for HR: the button is gone, and the reader is still where it was.
  rerender(tree(false));expect(screen.queryByRole('button')).toBeNull();expect(document.activeElement).not.toBe(document.body);expect(document.activeElement).toHaveTextContent('AC');
 });
 it.each([['a wrong type',()=>picture('me.gif','image/gif'),words.photoWrongType],['a file that is too large',()=>picture('me.png','image/png',PHOTO_MAX_BYTES+1),words.photoTooLarge]])('refuses %s in the window, before anything is sent',(_name,file,message)=>{
  render(tree());choose(file());expect(screen.getByRole('alert')).toHaveTextContent(message);expect(submit()).toBeDisabled();fireEvent.submit(submit().closest('form')!);
  expect(mocks.send).not.toHaveBeenCalled();expect(created).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:words.cancel}));expect(screen.queryByRole('dialog')).toBeNull();
  // The same chooser takes a right file straight after.
  choose(picture());expect(screen.queryByRole('alert')).toBeNull();expect(submit()).toBeEnabled();
 });
 it('takes a file of exactly the size limit',()=>{render(tree());choose(picture('me.jpg','image/jpeg',PHOTO_MAX_BYTES));expect(screen.queryByRole('alert')).toBeNull();expect(submit()).toBeEnabled();});
 it('keeps the window, the picture and the reason when the server refuses, and lets the person try again',async()=>{
  mocks.send.mockResolvedValueOnce({ok:false,message:words.photoAlreadyPending}).mockRejectedValueOnce(new Error('connection'));
  render(tree());choose(picture());fireEvent.click(submit());await waitFor(()=>expect(screen.getByRole('alert')).toHaveTextContent(words.photoAlreadyPending));
  expect(screen.getByRole('img',{name:words.proposedPhoto})).toHaveAttribute('src','blob:fixture-1');expect(revoked).not.toHaveBeenCalled();expect(submit()).toBeEnabled();
  fireEvent.click(submit());await waitFor(()=>expect(screen.getByRole('alert')).toHaveTextContent(words.photoSaveFailed));
  fireEvent.click(submit());await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());expect(mocks.send).toHaveBeenCalledTimes(3);
 });
 it('is busy while it is sent: it cannot be pressed twice or closed underneath',async()=>{
  let finish:(value:unknown)=>void=()=>{};mocks.send.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  render(tree());choose(picture());const form=submit().closest('form')!;fireEvent.submit(form);fireEvent.submit(form);
  expect(mocks.send).toHaveBeenCalledTimes(1);expect(submit()).toBeDisabled();expect(submit()).toHaveAttribute('aria-busy','true');expect(within(screen.getByRole('dialog')).getByRole('button',{name:words.cancel})).toBeDisabled();
  fireEvent.keyDown(screen.getByRole('dialog'),{key:'Escape'});expect(screen.getByRole('dialog')).toBeTruthy();
  await act(async()=>{finish({ok:true});});expect(screen.queryByRole('dialog')).toBeNull();
 });
});

describe('a photo while the profile has unsaved edits',()=>{
 const phone='profile.contact_and_permanent_address.phone';
 const edited=()=>{render(tree(true,true));fireEvent.click(screen.getByRole('button',{name:words.requestEdit}));fireEvent.change(document.querySelector(`[data-profile-field="${phone}"] input`)!,{target:{value:'+60 12-000 9999'}});choose(picture());};
 it('asks first, sends nothing when the answer is no, and keeps window and edits',()=>{
  const ask=vi.spyOn(window,'confirm').mockReturnValue(false);edited();fireEvent.submit(submit().closest('form')!);
  expect(ask).toHaveBeenCalledTimes(1);expect(ask).toHaveBeenCalledWith(words.leaveUnsaved);expect(mocks.send).not.toHaveBeenCalled();expect(screen.getByRole('dialog')).toBeTruthy();
  expect(document.querySelector(`[data-profile-field="${phone}"] input`)).toHaveValue('+60 12-000 9999');
 });
 it('sends it when the answer is yes, and the edits are still there',async()=>{
  vi.spyOn(window,'confirm').mockReturnValue(true);edited();fireEvent.submit(submit().closest('form')!);await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
  expect(mocks.send).toHaveBeenCalledTimes(1);expect(document.querySelector(`[data-profile-field="${phone}"] input`)).toHaveValue('+60 12-000 9999');expect(mocks.save).not.toHaveBeenCalled();
 });
 it('does not ask when nothing was changed',async()=>{
  const ask=vi.spyOn(window,'confirm');render(tree(true,true));fireEvent.click(screen.getByRole('button',{name:words.requestEdit}));choose(picture());fireEvent.submit(submit().closest('form')!);
  await waitFor(()=>expect(mocks.send).toHaveBeenCalledTimes(1));expect(ask).not.toHaveBeenCalled();
 });
});

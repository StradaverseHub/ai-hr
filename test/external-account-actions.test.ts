/** Board 15c75a96 — the Edit sign-in details, Delete account and Pending Activation email server actions with a
 * synthetic session and owner ports. They use the server's own session and the exact posted target, ignore forged
 * actor/tenant fields, turn an owner refusal into a translated error without leaking its text, never call the owner
 * for an anonymous caller, and keep the app frame (a client submission gets an address back; a plain form redirects).
 * All values are invented. */
import {beforeEach,describe,expect,it,vi} from 'vitest';
const ports=vi.hoisted(()=>({session:vi.fn(),details:vi.fn(),remove:vi.fn(),pending:vi.fn(),redirect:vi.fn((href:string)=>{throw new Error(`NEXT_REDIRECT ${href}`);})}));
vi.mock('next/navigation',()=>({redirect:ports.redirect}));
vi.mock('next-intl/server',()=>({getTranslations:async(namespace:string)=>(key:string)=>`${namespace}.${key}`}));
vi.mock('../lib/session',()=>({getSession:ports.session}));
vi.mock('../core/account-management',async importOriginal=>{
 const real=await importOriginal<typeof import('../core/account-management')>();
 return {ExternalAccountError:real.ExternalAccountError,changeExternalAccountDetails:ports.details,deleteExternalAccount:ports.remove};
});
vi.mock('../core/auth',async importOriginal=>{
 const real=await importOriginal<typeof import('../core/auth')>();
 return {PendingEmailChangeError:real.PendingEmailChangeError,changePendingActivationEmail:ports.pending};
});
import {changeExternalAccountDetailsAction,deleteExternalAccountAction} from '../app/admin/users/[userId]/account/external-actions';
import {changePendingActivationEmailAction} from '../app/admin/users/activation/[personId]/actions';
import {ExternalAccountError} from '../core/account-management';
import {PendingEmailChangeError} from '../core/auth';
import {ACTION_NAVIGATION_FIELD} from '../lib/action-navigation';

const actor={tenantId:'fictional-tenant',userId:'verified-actor',roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]};
const ID='33333333-3333-4333-8333-333333333333';
const form=(values:Record<string,string>,client=true)=>{const data=new FormData();if(client)data.set(ACTION_NAVIGATION_FIELD,'client');
 for(const [k,v] of Object.entries({actorId:'forged-actor',tenantId:'forged-tenant',...values}))data.set(k,v);return data;};
beforeEach(()=>{vi.clearAllMocks();ports.session.mockResolvedValue(actor);ports.details.mockResolvedValue({});ports.remove.mockResolvedValue({});ports.pending.mockResolvedValue({invitationReplaced:false});});

describe('External User account actions',()=>{
 it('edits through the verified session and the exact target only',async()=>{
  expect(await changeExternalAccountDetailsAction(form({userId:ID,username:'fictional.new',email:'new@example.test',reason:'Fictional typo fix'})))
   .toEqual({navigate:`/admin/users/${ID}/account?toast=${encodeURIComponent('accountManagement.external.saved')}`});
  expect(ports.details).toHaveBeenCalledExactlyOnceWith(actor,ID,{username:'fictional.new',email:'new@example.test',reason:'Fictional typo fix'});
 });
 it('deletes with the typed confirmation and returns to the Users list',async()=>{
  expect(await deleteExternalAccountAction(form({userId:ID,reason:'Fictional contract ended',confirmation:'fictional.user'})))
   .toEqual({navigate:`/admin/users?toast=${encodeURIComponent('accountManagement.external.deleted')}`});
  expect(ports.remove).toHaveBeenCalledExactlyOnceWith(actor,ID,{reason:'Fictional contract ended',confirmation:'fictional.user'});
 });
 it('turns refusals into a translated code and never leaks the owner text',async()=>{
  ports.remove.mockRejectedValue(new ExternalAccountError('confirmation'));
  expect(await deleteExternalAccountAction(form({userId:ID,reason:'Fictional reason',confirmation:'wrong'})))
   .toEqual({navigate:`/admin/users/${ID}/account?error=${encodeURIComponent('accountManagement.external.error.confirmation')}`});
  ports.details.mockRejectedValue(new Error('PRIVATE credential or database detail'));
  const result=await changeExternalAccountDetailsAction(form({userId:ID,username:'x',reason:'Fictional reason'}));
  expect(result.navigate).toContain(encodeURIComponent('accountManagement.external.error.failed'));expect(result.navigate).not.toContain('PRIVATE');
  // A target that is not an id goes back to the Users list.
  ports.details.mockRejectedValue(new ExternalAccountError('forbidden'));
  expect((await changeExternalAccountDetailsAction(form({userId:'../../etc',reason:'Fictional reason'}))).navigate).toMatch(/^\/admin\/users\?error=/);
 });
 it('never calls an owner for an anonymous caller',async()=>{
  ports.session.mockRejectedValue(new Error('no session'));
  await changeExternalAccountDetailsAction(form({userId:ID,username:'fictional.new',reason:'Fictional reason'}));
  await deleteExternalAccountAction(form({userId:ID,reason:'Fictional reason',confirmation:'fictional.user'}));
  await changePendingActivationEmailAction(form({personId:ID,email:'new@example.test',reason:'Fictional reason'}));
  expect(ports.details).not.toHaveBeenCalled();expect(ports.remove).not.toHaveBeenCalled();expect(ports.pending).not.toHaveBeenCalled();
 });
 it('redirects a plain form instead of returning an address',async()=>{
  await expect(deleteExternalAccountAction(form({userId:ID,reason:'Fictional reason',confirmation:'fictional.user'},false))).rejects.toThrow('NEXT_REDIRECT /admin/users?toast=');
 });
 it('reports a replaced invitation and its failed email honestly on the Pending Activation form',async()=>{
  ports.pending.mockResolvedValue({invitationReplaced:true,outcome:'sent'});
  expect((await changePendingActivationEmailAction(form({personId:ID,email:'new@example.test',reason:'Fictional reason'}))).navigate)
   .toBe(`/admin/users/activation/${ID}?toast=${encodeURIComponent('admin.users.activation.emailEdit.savedResent')}`);
  expect(ports.pending).toHaveBeenCalledWith(actor,{personId:ID,email:'new@example.test',reason:'Fictional reason'});
  ports.pending.mockResolvedValue({invitationReplaced:true,outcome:'failed'});
  expect((await changePendingActivationEmailAction(form({personId:ID,email:'new@example.test',reason:'Fictional reason'}))).navigate)
   .toBe(`/admin/users/activation/${ID}?error=${encodeURIComponent('admin.users.activation.emailEdit.savedResendFailed')}`);
  ports.pending.mockRejectedValue(new PendingEmailChangeError('email-taken'));
  expect((await changePendingActivationEmailAction(form({personId:ID,email:'held@example.test',reason:'Fictional reason'}))).navigate)
   .toBe(`/admin/users/activation/${ID}?error=${encodeURIComponent('admin.users.activation.emailEdit.error.email-taken')}`);
 });
});

/** Board 15c75a96 — the External User's Edit sign-in details form and Danger zone (external-account-panel.tsx) and the
 * Pending Activation email form, rendered with the real components and the real catalogues; the server actions are
 * synthetic ports. It proves: the confirmation names the account and shows the reporter's warning; Cancel calls
 * nothing; Delete stays unavailable until the typed username matches and then posts only the target, reason and
 * confirmation; the Danger zone is a separate, destructive section away from the normal Save; a master of merged
 * logins sees why Delete is unavailable; every new key exists in all six locales. All names are invented. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';

const ports=vi.hoisted(()=>({details:vi.fn(),remove:vi.fn(),pending:vi.fn(),push:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({push:ports.push,replace:vi.fn(),refresh:vi.fn()})}));
vi.mock('../app/admin/users/[userId]/account/external-actions',()=>({changeExternalAccountDetailsAction:ports.details,deleteExternalAccountAction:ports.remove}));
vi.mock('../app/admin/users/[userId]/account/actions',()=>({accountAction:vi.fn(),generatePasswordAction:vi.fn(),accountHistoryAction:vi.fn()}));
vi.mock('../app/admin/users/activation/[personId]/actions',()=>({changePendingActivationEmailAction:ports.pending}));
import {ExternalAccountPanel} from '../app/admin/users/[userId]/account/external-account-panel';
import {PendingEmailForm} from '../app/admin/users/activation/[personId]/pending-email-form';

const x=en.accountManagement.external;
const ID='22222222-2222-4222-8222-222222222222';
function show(deleteBlocked:'merge-master'|null=null){
 return render(<NextIntlClientProvider locale="en" messages={en} onError={error=>{throw error;}}>
  <ExternalAccountPanel userId={ID} name="Fictional Nadia Contractor" username="nadia.contract" email="nadia@example.test" deleteBlocked={deleteBlocked}/></NextIntlClientProvider>);
}
const section=(name:string)=>screen.getByRole('heading',{level:2,name}).closest('section') as HTMLElement;
const dialog=()=>screen.getByRole('dialog');
beforeEach(()=>{vi.clearAllMocks();ports.details.mockResolvedValue({navigate:`/admin/users/${ID}/account?toast=saved`});ports.remove.mockResolvedValue({navigate:'/admin/users?toast=deleted'});
 ports.pending.mockResolvedValue({navigate:'/admin/users/activation/p?toast=saved'});});
afterEach(cleanup);

describe('External User sign-in details and Danger zone',()=>{
 it('keeps Edit and Delete in separate sections, the delete control destructive and outside the edit form',()=>{
  show();
  const edit=section(x.detailsTitle),danger=section(x.dangerTitle);
  expect(edit).not.toBe(danger);expect(edit.contains(danger)).toBe(false);
  expect(within(edit).getByRole('textbox',{name:new RegExp(x.username)})).toHaveValue('nadia.contract');
  expect(edit.querySelector('input[name="email"]')).toHaveValue('nadia@example.test');
  expect(edit.querySelector('textarea[name="reason"]')).toBeRequired();
  expect(within(edit).getByRole('button',{name:x.save})).toBeTruthy();
  expect(within(edit).queryByRole('button',{name:x.delete})).toBeNull();
  const trigger=within(danger).getByRole('button',{name:x.delete});
  expect(trigger.className).toContain('bg-destructive');expect(trigger.closest('form')).toBeNull();
  expect(danger.querySelector('.border-destructive\\/60')).toBeTruthy();
  expect(within(edit).getByText(x.signOutNote)).toBeTruthy();
 });
 it('posts the edited details for this account only',async()=>{
  show();const form=section(x.detailsTitle).querySelector('form')!;
  fireEvent.change(form.querySelector('input[name="username"]')!,{target:{value:'nadia.contractor'}});
  fireEvent.change(form.querySelector('textarea[name="reason"]')!,{target:{value:'Fictional typo at creation'}});
  await act(async()=>{fireEvent.submit(form);});
  await waitFor(()=>expect(ports.details).toHaveBeenCalledTimes(1));
  const data=ports.details.mock.calls[0][0] as FormData;
  expect(Object.fromEntries([...data.entries()].filter(([key])=>!key.startsWith('__')))).toEqual({userId:ID,username:'nadia.contractor',email:'nadia@example.test',reason:'Fictional typo at creation'});
  expect(ports.push).toHaveBeenCalledWith(`/admin/users/${ID}/account`);
  expect(ports.remove).not.toHaveBeenCalled();
 });
 it('names the account in the confirmation, shows the warning, and Cancel changes nothing',async()=>{
  show();
  fireEvent.click(within(section(x.dangerTitle)).getByRole('button',{name:x.delete}));
  const box=dialog();
  expect(within(box).getByRole('heading',{name:x.deleteTitle})).toBeTruthy();
  expect(within(box).getByRole('alert')).toHaveTextContent('Are you sure you want to permanently delete this External User account? This action will permanently remove the user login account and its associated account access. This action cannot be undone.');
  for(const text of ['Fictional Nadia Contractor','nadia.contract','nadia@example.test'])expect(within(box).getByText(text)).toBeTruthy();
  expect(box.querySelector('textarea[name="reason"]')).toBeRequired();
  fireEvent.change(box.querySelector('input[name="confirmation"]')!,{target:{value:'nadia.contract'}});
  fireEvent.click(within(box).getByRole('button',{name:x.cancel}));
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
  expect(ports.remove).not.toHaveBeenCalled();expect(ports.details).not.toHaveBeenCalled();
  // Reopening starts empty: Cancel discarded what was typed.
  fireEvent.click(within(section(x.dangerTitle)).getByRole('button',{name:x.delete}));
  expect(dialog().querySelector('input[name="confirmation"]')).toHaveValue('');
 });
 it('keeps Delete unavailable until the typed username matches, then posts target, reason and confirmation',async()=>{
  show();
  fireEvent.click(within(section(x.dangerTitle)).getByRole('button',{name:x.delete}));
  const box=dialog(),confirm=within(box).getByRole('button',{name:x.confirmDelete});
  expect(confirm).toBeDisabled();
  const typed=box.querySelector('input[name="confirmation"]')!;
  fireEvent.change(typed,{target:{value:'nadia.contrac'}});expect(confirm).toBeDisabled();
  fireEvent.change(typed,{target:{value:'NADIA.contract'}});expect(confirm).not.toBeDisabled();
  fireEvent.change(box.querySelector('textarea[name="reason"]')!,{target:{value:'Fictional contract ended'}});
  await act(async()=>{fireEvent.submit(confirm.closest('form')!);});
  await waitFor(()=>expect(ports.remove).toHaveBeenCalledTimes(1));
  const data=ports.remove.mock.calls[0][0] as FormData;
  expect(Object.fromEntries([...data.entries()].filter(([key])=>!key.startsWith('__')))).toEqual({userId:ID,reason:'Fictional contract ended',confirmation:'NADIA.contract'});
  expect(ports.push).toHaveBeenCalledWith('/admin/users');
 });
 it('explains why a master of merged logins cannot be deleted yet',()=>{
  show('merge-master');
  const danger=section(x.dangerTitle);
  expect(within(danger).queryByRole('button',{name:x.delete})).toBeNull();
  expect(within(danger).getByText(x.blocked['merge-master'])).toBeTruthy();
 });
 it('corrects a Pending Activation email through its own form',async()=>{
  render(<NextIntlClientProvider locale="en" messages={en} onError={error=>{throw error;}}><PendingEmailForm personId="p" email="typo@example.test" invited/></NextIntlClientProvider>);
  const e=en.admin.users.activation.emailEdit;
  expect(screen.getByText(e.helpInvited)).toBeTruthy();
  const form=document.querySelector('form')!;
  expect(form.querySelector('input[name="email"]')).toHaveValue('typo@example.test');
  fireEvent.change(form.querySelector('input[name="email"]')!,{target:{value:'fixed@example.test'}});
  fireEvent.change(form.querySelector('textarea[name="reason"]')!,{target:{value:'Fictional invited address typo'}});
  await act(async()=>{fireEvent.submit(form);});
  await waitFor(()=>expect(ports.pending).toHaveBeenCalledTimes(1));
  const data=ports.pending.mock.calls[0][0] as FormData;
  expect(Object.fromEntries([...data.entries()].filter(([key])=>!key.startsWith('__')))).toEqual({personId:'p',email:'fixed@example.test',reason:'Fictional invited address typo'});
 });
});

describe('External User copy in every locale',()=>{
 const locales={en,ms,ta,th,vi:viMessages,zh};
 const keys=(value:unknown,prefix=''):string[]=>value&&typeof value==='object'?Object.entries(value as Record<string,unknown>).flatMap(([k,v])=>keys(v,prefix?`${prefix}.${k}`:k)):[prefix];
 const english={external:keys(en.accountManagement.external).sort(),emailEdit:keys(en.admin.users.activation.emailEdit).sort()};
 it.each(Object.keys(locales) as (keyof typeof locales)[])('%s has every key, translated',locale=>{
  const messages=locales[locale];
  expect(keys(messages.accountManagement.external).sort()).toEqual(english.external);
  expect(keys(messages.admin.users.activation.emailEdit).sort()).toEqual(english.emailEdit);
  expect(messages.accountManagement.historyEvent.detailsChanged).toBeTruthy();expect(messages.accountManagement.historyEvent.deleted).toBeTruthy();
  if(locale!=='en'){
   expect(messages.accountManagement.external.warning).not.toBe(en.accountManagement.external.warning);
   expect(messages.accountManagement.external.delete).not.toBe(en.accountManagement.external.delete);
   expect(messages.admin.users.activation.emailEdit.title).not.toBe(en.admin.users.activation.emailEdit.title);
  }
  // Each locale renders the panel without a missing message.
  render(<NextIntlClientProvider locale={locale} messages={messages} onError={error=>{throw error;}}>
   <ExternalAccountPanel userId={ID} name="Fictional Nadia Contractor" username="nadia.contract" email="nadia@example.test" deleteBlocked={null}/></NextIntlClientProvider>);
  fireEvent.click(screen.getByRole('button',{name:messages.accountManagement.external.delete}));
  expect(within(dialog()).getByText(messages.accountManagement.external.warning)).toBeTruthy();
  cleanup();
 });
});

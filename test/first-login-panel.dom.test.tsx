/** Board 179689a3 — the First-time login section (app/admin/users/first-login-panel.tsx) with a synthetic action port.
 * Set Temporary Password stays disabled until the username is valid, both passwords match and meet the Password Policy
 * (and, for a new login, the confirmation is ticked); Generate fills both from the policy in the browser; after saving,
 * the organisation code, username and password are shown once for copying and cleared when the section is closed; the
 * action never receives or returns more than the form. Six locales render every label. Names are invented. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import viMessages from '../messages/vi.json';
import th from '../messages/th.json';
import ta from '../messages/ta.json';
import {NEW_PASSWORD_REQUIREMENTS,passwordMeetsRequirements} from '../lib/password-policy';
const ports=vi.hoisted(()=>({action:vi.fn(),replace:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({replace:ports.replace,refresh:vi.fn()})}));
vi.mock('next/link',()=>({default:({children,...props}:any)=><a {...props}>{children}</a>}));
vi.mock('../app/admin/users/first-login-actions',()=>({firstLoginPasswordAction:ports.action}));
import {FirstLoginPanel,type FirstLoginPanelProps} from '../app/admin/users/first-login-panel';

const f=en.admin.users.firstLogin,PERSON='22222222-2222-4222-8222-222222222222';
const requirements={...NEW_PASSWORD_REQUIREMENTS,minLength:10,maxLength:20,uppercase:true,numbers:true};
const GOOD='Fictional Pass 4821',locales={en,ms,zh,vi:viMessages,th,ta};
const base:FirstLoginPanelProps={mode:'create',targetId:PERSON,setupId:'44444444-4444-4444-8444-444444444444',name:'Fictional Nur Example',organization:'example',
 email:'nur@example.test',requirements,defaultUsername:'emp-1042',employeeCode:'EMP-1042',invitationOpen:true,
 roles:[{value:'employee',label:'Employee'},{value:'manager',label:'Manager'}],companies:[{id:'acme',name:'Fictional Acme'}],defaultRole:'employee',defaultCompanyId:null};
function show(props:Partial<FirstLoginPanelProps>={},locale:keyof typeof locales='en'){
 return render(<NextIntlClientProvider locale={locale} messages={locales[locale]} onError={error=>{throw error;}}><FirstLoginPanel {...base} {...props}/></NextIntlClientProvider>);
}
const submit=()=>screen.getByRole('button',{name:f.submit});
const fill=(label:string,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
const writeText=vi.fn();
beforeEach(()=>{vi.clearAllMocks();ports.action.mockResolvedValue({status:'saved',username:'emp-1042',organization:'example',expiresAt:Date.UTC(2026,11,4,7,15)});
 Object.defineProperty(navigator,'clipboard',{value:{writeText},configurable:true});writeText.mockResolvedValue(undefined);});
afterEach(cleanup);

describe('First-time login panel',()=>{
 it('keeps Set Temporary Password disabled until the passwords match, meet the policy and the confirmation is ticked',()=>{
  show();
  expect(screen.getByLabelText(f.username)).toHaveValue('emp-1042');expect(submit()).toBeDisabled();
  expect(screen.getByText(f.invitationNote)).toBeTruthy();
  fill(f.password,'short');expect(screen.getByText(f.policy)).toBeTruthy();
  fill(f.password,GOOD);fill(f.confirmPassword,GOOD+'x');expect(screen.getByText(f.mismatch)).toBeTruthy();expect(submit()).toBeDisabled();
  fill(f.confirmPassword,GOOD);expect(screen.getByText(f.matches)).toBeTruthy();expect(submit()).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox',{name:f.attestation}));expect(submit()).toBeEnabled();
  fill(f.username,'Bad Name');expect(submit()).toBeDisabled();expect(screen.getByText(f.usernameInvalid)).toBeTruthy();
  expect(screen.getByRole('button',{name:f.hours.h72})).toHaveAttribute('aria-pressed','true');
 });
 it('starts empty and says why when the Employee ID cannot be a username',()=>{
  show({defaultUsername:null,employeeCode:'E 10/42'});
  expect(screen.getByLabelText(f.username)).toHaveValue('');
  expect(screen.getByText(f.usernameFromEmployeeIdInvalid.replace('{code}','E 10/42'))).toBeTruthy();
 });
 it('generates a policy-conforming password into both boxes without calling the server',()=>{
  show();fireEvent.click(screen.getByRole('button',{name:f.generate}));
  const value=(screen.getByLabelText(f.password) as HTMLInputElement).value;
  expect(passwordMeetsRequirements(value,requirements,'emp-1042','nur@example.test')).toBe(true);
  expect(screen.getByLabelText(f.confirmPassword)).toHaveValue(value);expect(ports.action).not.toHaveBeenCalled();
 });
 it('posts only the form, shows the details once for copying, and clears the password when closed',async()=>{
  show();fill(f.password,GOOD);fill(f.confirmPassword,GOOD);fireEvent.click(screen.getByRole('button',{name:f.hours.h168}));
  fireEvent.click(screen.getByRole('checkbox',{name:f.attestation}));
  await act(async()=>{fireEvent.click(submit());});
  const data=ports.action.mock.calls[0][1] as FormData;
  expect(Object.fromEntries(data.entries())).toEqual({mode:'create',targetId:PERSON,id:base.setupId,hours:'168',username:'emp-1042',password:GOOD,confirmPassword:GOOD,
   role:'employee',companyId:'',attested:'true'});
  const saved=await screen.findByTestId('first-login-saved');
  for(const text of ['example','emp-1042',GOOD])expect(saved.textContent).toContain(text);
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:f.copyPassword}));});
  expect(writeText).toHaveBeenCalledWith(GOOD);expect(screen.getByRole('button',{name:f.copied})).toBeTruthy();
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:f.copyUsername}));});expect(writeText).toHaveBeenLastCalledWith('emp-1042');
  // A new login cannot be created twice from the same panel.
  expect(submit()).toBeDisabled();
  fireEvent.click(screen.getByRole('button',{name:f.done}));
  await waitFor(()=>expect(screen.queryByTestId('first-login-saved')).toBeNull());
  expect(document.body.innerHTML).not.toContain(GOOD);
  expect(screen.getByRole('link',{name:f.backToUsers})).toHaveAttribute('href','/admin/users');
  // The activation page is not redrawn (the person now has a login).
  expect(ports.replace).not.toHaveBeenCalled();
 });
 it('shows a refusal by its code and keeps the typed values',async()=>{
  ports.action.mockResolvedValue({status:'failed',code:'username-taken'});
  show();fill(f.password,GOOD);fill(f.confirmPassword,GOOD);fireEvent.click(screen.getByRole('checkbox',{name:f.attestation}));
  await act(async()=>{fireEvent.click(submit());});
  expect(await screen.findByText(f.error['username-taken'])).toBeTruthy();expect(screen.queryByTestId('first-login-saved')).toBeNull();
 });
 it('replaces without a confirmation box or role, and says when the current password was used or expired',()=>{
  show({mode:'replace',targetId:'33333333-3333-4333-8333-333333333333',defaultUsername:'nur.example',currentExpiresAt:Date.now()+3600_000,currentUsed:true,roles:undefined,companies:undefined,invitationOpen:false});
  expect(screen.queryByRole('checkbox')).toBeNull();expect(screen.queryByLabelText(f.role)).toBeNull();
  expect(screen.getByText(f.currentUsed)).toBeTruthy();expect(screen.queryByText(f.invitationNote)).toBeNull();
  fill(f.password,GOOD);fill(f.confirmPassword,GOOD);expect(submit()).toBeEnabled();
 });
 it('after a replacement, closing clears the password and redraws the page below the app frame',async()=>{
  ports.action.mockResolvedValue({status:'saved',username:'nur.example',organization:'example',expiresAt:Date.now()+86_400_000});
  show({mode:'replace',targetId:'33333333-3333-4333-8333-333333333333',defaultUsername:'nur.example',currentExpiresAt:Date.now()+3600_000,roles:undefined,companies:undefined});
  fill(f.password,GOOD);fill(f.confirmPassword,GOOD);
  await act(async()=>{fireEvent.click(submit());});
  expect((await screen.findByTestId('first-login-saved')).textContent).toContain(GOOD);expect(ports.replace).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:f.done}));
  await waitFor(()=>expect(screen.queryByTestId('first-login-saved')).toBeNull());
  expect(document.body.innerHTML).not.toContain(GOOD);
  expect(ports.replace).toHaveBeenCalledExactlyOnceWith(`${window.location.pathname}${window.location.search}${window.location.hash}`,{scroll:false});
 });
 it.each(Object.keys(locales) as (keyof typeof locales)[])('renders every label in %s',locale=>{
  show({},locale);expect(screen.getByTestId('first-login-panel')).toBeTruthy();
 });
});

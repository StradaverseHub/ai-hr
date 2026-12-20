/** Board 0735d1b7 — the account page opened by View/Edit (app/admin/users/[userId]/account/page.tsx): Account information,
 * Account actions filtered by the account's status, Edit account information (everything the old in-list panel held)
 * and Security history. Real page and components; fictional read owners (their own DB tests cover them). It proves:
 *  - only the actions that fit the status are shown (active, suspended, expired, archived, left, merged away, setup);
 *  - Unlock Password Account appears only while the password is locked, says when, and only for a group administrator;
 *  - User Type, AI assistant access and Archive are group-administrator controls;
 *  - a login whose credential the administrator may not manage still shows its summary and roles with the reason;
 *  - board b390f05c: that reason is the actual one (no HR sign-in account, with Create sign-in account when one can be
 *    created; outside the companies you manage, naming them; the previous sign-in provider; a load failure);
 *  - the role, assistant and archive forms post back to this page (returnTo), never to another account;
 *  - passwordLockedAt applies the Password Policy's automatic unlock window exactly as sign-in admission does. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cleanup,render,screen,within} from '@testing-library/react';
import {createTranslator,NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
const m=vi.hoisted(()=>({group:true,internal:true,overview:vi.fn(),account:vi.fn(),history:vi.fn(),merge:vi.fn(),settings:vi.fn(),reasons:vi.fn(),
 ctx:{tenantId:'fictional',userId:'admin'} as Record<string,unknown>}));
vi.mock('next/link',()=>({default:({children,...props}:any)=><a {...props}>{children}</a>}));
vi.mock('next/navigation',()=>({notFound:()=>{throw new Error('NEXT_NOT_FOUND');},redirect:(p:string)=>{throw new Error('REDIRECT '+p);},useRouter:()=>({replace:vi.fn(),refresh:vi.fn()})}));
vi.mock('next-intl/server',()=>({getLocale:async()=>'en',getTranslations:async(namespace?:string)=>createTranslator({locale:'en',messages:en,namespace:namespace as never})}));
vi.mock('../lib/authz',()=>({requireAdmin:async()=>m.ctx,isGroupAdmin:()=>m.group}));
vi.mock('../lib/internal-auth/config',async importOriginal=>({...await importOriginal<typeof import('../lib/internal-auth/config')>(),internalSelected:()=>m.internal}));
vi.mock('../core/account-management',async importOriginal=>({...await importOriginal<typeof import('../core/account-management')>(),
 readAccountOverview:m.overview,readManagedAccount:m.account,readManagedAccountHistory:m.history,readAccountAccessReasons:m.reasons}));
vi.mock('../core/last-sign-in',()=>({readLastSignIns:async()=>({'11111111-1111-4111-8111-111111111111':'2026-11-10T01:30:00.000Z'})}));
vi.mock('../core/login-merge',()=>({readLoginMergeState:m.merge}));
vi.mock('../core/read',()=>({listCompanies:async()=>[{id:'acme',name:'Fictional Acme'}],adminCompanies:async()=>[{id:'acme',name:'Fictional Acme'}]}));
vi.mock('../app/admin/users/security-page',()=>({SecurityPageHeader:({title}:{title:string})=><h1>{title}</h1>}));
vi.mock('../app/admin/users/[userId]/account/merge-panel',()=>({LoginMergePanel:({state}:{state:unknown})=><div data-testid="merge-panel" data-state={JSON.stringify(state??null)}/>}));
vi.mock('../app/admin/actions',()=>({archiveUserAction:vi.fn(),assignRoleAction:vi.fn(),revokeRoleAction:vi.fn(),setAssistantGrantAction:vi.fn()}));
vi.mock('../app/admin/users/password-unlock-actions',()=>({unlockPasswordAccountAction:vi.fn()}));
vi.mock('../app/admin/users/[userId]/account/actions',()=>({accountAction:vi.fn(async()=>({status:'saved'})),generatePasswordAction:vi.fn(),accountHistoryAction:vi.fn(async()=>({status:'ok',entries:[]}))}));
vi.mock('../app/admin/users/data',()=>({ROLES:['employee','hr_admin']}));
// Board 15c75a96: the External User panel's saves are synthetic ports here (test/external-account-panel.dom.test.tsx).
vi.mock('../app/admin/users/[userId]/account/external-actions',()=>({changeExternalAccountDetailsAction:vi.fn(),deleteExternalAccountAction:vi.fn()}));
// Board 179689a3: the First-time login save is a synthetic port here (test/first-login-panel.dom.test.tsx).
vi.mock('../app/admin/users/first-login-actions',()=>({firstLoginPasswordAction:vi.fn()}));
vi.mock('../core/first-login-password',()=>({readFirstLoginSettings:m.settings}));
import AccountPage from '../app/admin/users/[userId]/account/page';
import {passwordLockedAt} from '../core/account-management';

const ID='11111111-1111-4111-8111-111111111111';
const overview=(change:Record<string,unknown>={})=>({id:ID,personId:'p',name:'Fictional Aina',email:'aina@example.test',loginSuffix:null,archivedAt:null,leftEmployment:false,
 hasEmployment:true,employeeCode:'E0012',profileEmploymentId:'emp-1',roles:[{id:'r1',role:'employee',companyId:null,company:null},{id:'r2',role:'hr_admin',companyId:'acme',company:'Fictional Acme'}],assistantGranted:false,...change});
const account=(change:Record<string,unknown>={})=>({name:'Fictional Aina',username:'aina.r',email:'aina@example.test',status:'active',activeUntil:null,mustChange:false,temporaryPasswordExpiresAt:null,exemptionUntil:null,lockedAt:null,...change});
const a=en.accountManagement,u=en.admin.users,d=en.admin.users.directory;
async function show(){return render(<NextIntlClientProvider locale="en" messages={en} onError={error=>{throw error;}}>{await AccountPage({params:Promise.resolve({userId:ID})})}</NextIntlClientProvider>);}
const section=(name:string)=>screen.getByRole('heading',{level:2,name}).closest('section') as HTMLElement;
const buttons=(el:HTMLElement)=>within(el).queryAllByRole('button').map(b=>b.textContent);
beforeEach(()=>{vi.clearAllMocks();m.group=true;m.internal=true;m.ctx={tenantId:'fictional',userId:'admin'};m.settings.mockResolvedValue({organization:'example',requirements:null});m.overview.mockResolvedValue(overview());m.account.mockResolvedValue(account());m.history.mockResolvedValue([]);m.merge.mockResolvedValue({mergedInto:null,mergedLogins:[],history:[]});m.reasons.mockResolvedValue({});});
afterEach(cleanup);

describe('account page sections and status-filtered actions (board 0735d1b7)',()=>{
 it('active, locked, group administrator: every active action, Unlock with its time, and the full Edit section',async()=>{
  m.account.mockResolvedValue(account({lockedAt:Date.UTC(2026,10,20,2,15)}));
  await show();
  const info=section(a.section.information);
  for(const text of ['E0012','aina.r','aina@example.test',d.userTypeValue.internal,d.tier.active,'10-Nov-2026 09:30'])expect(within(info).getByText(text)).toBeTruthy();
  expect(within(info).getByRole('link',{name:a.openPersonnelProfile})).toHaveAttribute('href','/admin/personnel/emp-1');
  const actions=section(a.section.actions);
  expect(buttons(actions)).toEqual([a.resetPassword.open,a.authenticator.open,a['reset-email'],en.passwordPolicy.full.unlockAction]);
  expect(within(actions).getByText('The password has been locked since 20-Nov-2026 10:15 after too many failed sign-in attempts.')).toBeTruthy();
  expect([...actions.querySelectorAll<HTMLInputElement>('input[name="userId"]')].every(i=>i.value===ID)).toBe(true);
  const edit=section(a.section.edit);
  expect(buttons(edit)).toEqual([`${d.remove}`,`${d.remove}`,u.addRole,a.suspend,a.expiry,u.assistantGrant,u.archive]);
  // Every form on this page posts back to this account only.
  const returnTos=[...edit.querySelectorAll<HTMLInputElement>('input[name="returnTo"]')].map(i=>i.value);
  expect(returnTos.length).toBe(5);expect(new Set(returnTos)).toEqual(new Set([`/admin/users/${ID}/account`]));
  expect([...edit.querySelectorAll<HTMLInputElement>('input[name="appUserId"]')].every(i=>i.value===ID)).toBe(true);
  expect(screen.getByTestId('merge-panel')).toBeTruthy();
 });
 it('shows Unlock only while the password is locked, and never to a company-level administrator',async()=>{
  await show();expect(screen.queryByRole('button',{name:en.passwordPolicy.full.unlockAction})).toBeNull();cleanup();
  m.group=false;m.merge.mockClear();m.account.mockResolvedValue(account({lockedAt:Date.now()-60_000}));await show();
  expect(screen.queryByRole('button',{name:en.passwordPolicy.full.unlockAction})).toBeNull();
  // Company-level administrators: no User Type, no assistant or archive, no merge facts read; scoped roles stay.
  expect(screen.queryByText(d.userTypeColumn)).toBeNull();
  expect(screen.queryByRole('button',{name:u.archive})).toBeNull();expect(screen.queryByRole('button',{name:u.assistantGrant})).toBeNull();
  expect(m.merge).not.toHaveBeenCalled();
  expect(screen.getByRole('button',{name:d.removeRole.replace('{role}','hr admin').replace('{scope}','Fictional Acme')})).toBeTruthy();
  expect(screen.queryByRole('button',{name:d.removeRole.replace('{role}','employee').replace('{scope}',u.groupWide)})).toBeNull();
 });
 it('suspended: Reactivate and the active-until date only',async()=>{
  m.account.mockResolvedValue(account({status:'suspended'}));await show();
  expect(within(section(a.section.information)).getByText(a.statusDetail.suspended)).toBeTruthy();
  expect(buttons(section(a.section.actions))).toEqual([a.reactivate]);
  expect(buttons(section(a.section.edit))).toEqual([a.expiry,u.assistantGrant,u.archive]);
 });
 it('expired: explains and offers only the active-until date',async()=>{
  m.account.mockResolvedValue(account({status:'expired'}));await show();
  expect(within(section(a.section.actions)).getByText(a.expiredHelp)).toBeTruthy();expect(buttons(section(a.section.actions))).toEqual([]);
  expect(buttons(section(a.section.edit))).toEqual([a.expiry,u.assistantGrant,u.archive]);
 });
 it('archived by an administrator: Restore; merged away: no Restore (Undo merge lives in the merge section)',async()=>{
  m.overview.mockResolvedValue(overview({archivedAt:'2026-11-01T00:00:00.000Z'}));await show();
  expect(buttons(section(a.section.actions))).toEqual([u.restore]);
  expect(section(a.section.actions).querySelector<HTMLInputElement>('input[name="archived"]')?.value).toBe('false');
  expect(buttons(section(a.section.edit))).toEqual([u.assistantGrant]);cleanup();
  m.merge.mockResolvedValue({mergedInto:{id:'merge-1',masterId:'master'},mergedLogins:[],history:[]});await show();
  expect(buttons(section(a.section.actions))).toEqual([]);expect(within(section(a.section.actions)).getByText(a.mergedHelp)).toBeTruthy();
  expect(buttons(section(a.section.edit))).toEqual([]);
  expect(JSON.parse(screen.getByTestId('merge-panel').dataset.state!)).toMatchObject({mergedInto:{id:'merge-1'}});
 });
 it('a leaver explains why the login is closed and offers no restore',async()=>{
  m.overview.mockResolvedValue(overview({leftEmployment:true}));await show();
  const actions=section(a.section.actions);
  expect(within(actions).getByText(`${u.archivedCauseLeft} ${a.leftHelp}`)).toBeTruthy();expect(buttons(actions)).toEqual([]);
  expect(within(section(a.section.information)).getByText(a.statusDetail.left)).toBeTruthy();
 });
 it('setup pending: Resume setup only',async()=>{
  m.account.mockResolvedValue(account({status:'preparing'}));await show();
  const actions=section(a.section.actions);
  expect(within(actions).getByRole('link',{name:u.resumeActivation})).toHaveAttribute('href','/admin/users/create');expect(buttons(actions)).toEqual([]);
  expect(buttons(section(a.section.edit))).toEqual([]);
 });
 it('pending first sign-in (board 179689a3): the First-time login section for a higher-ranked group administrator only',async()=>{
  m.ctx={tenantId:'fictional',userId:'admin',grants:[{role:'hr_admin',companyId:null}]};
  m.overview.mockResolvedValue(overview({roles:[{id:'r1',role:'employee',companyId:null,company:null}]}));
  m.account.mockResolvedValue(account({status:'pending',mustChange:true,temporaryPasswordExpiresAt:Date.now()+3600_000,temporaryPasswordUsed:false}));
  await show();
  expect(within(section(a.section.information)).getByText(d.tier.pending)).toBeTruthy();
  const actions=section(a.section.actions);
  expect(within(actions).getByTestId('first-login-panel')).toBeTruthy();
  expect(within(actions).getByLabelText(u.firstLogin.username)).toHaveValue('aina.r');
  expect(within(actions).queryByRole('button',{name:a.resetPassword.open})).toBeNull();
  expect(buttons(section(a.section.edit))).not.toContain(a.suspend);
  expect(m.settings).toHaveBeenCalledTimes(1);cleanup();
  // A target ranked the same as the actor, or a company-level administrator, gets the explanation only.
  m.overview.mockResolvedValue(overview({roles:[{id:'r2',role:'hr_admin',companyId:null,company:null}]}));await show();
  expect(within(section(a.section.actions)).queryByTestId('first-login-panel')).toBeNull();
  expect(within(section(a.section.actions)).getByText(a.pendingHelp)).toBeTruthy();cleanup();
  m.group=false;m.overview.mockResolvedValue(overview({roles:[{id:'r1',role:'employee',companyId:null,company:null}]}));await show();
  expect(within(section(a.section.actions)).queryByTestId('first-login-panel')).toBeNull();
 });
 const reason=(change:Record<string,unknown>)=>m.reasons.mockResolvedValue({[ID]:{reason:'no_login',personId:'p',canCreate:true,companies:[],...change}});
 const actionsText=()=>within(section(a.section.actions)).getByRole('status').textContent;
 it('a login outside the administrator’s credential scope still shows its summary and roles with the reason (board b390f05c)',async()=>{
  m.account.mockRejectedValue(new Error('forbidden'));m.history.mockRejectedValue(new Error('forbidden'));
  reason({reason:'out_of_scope',companies:['Fictional Beta Sdn Bhd','Fictional Gamma Ltd']});await show();
  expect(actionsText()).toBe(d.signIn.outOfScope.replace('{companies}','Fictional Beta Sdn Bhd, Fictional Gamma Ltd'));
  expect(m.reasons).toHaveBeenCalledWith(m.ctx,[ID]);
  expect(screen.queryByRole('button',{name:a.resetPassword.open})).toBeNull();
  expect(screen.queryByRole('link',{name:d.signIn.createLogin})).toBeNull();
  expect(within(section(a.section.edit)).getAllByText('Fictional Acme').length).toBeGreaterThan(0);
  expect(screen.queryByRole('heading',{name:a.history})).toBeNull();cleanup();
  // Out of scope with no company to name: only a group-wide administrator manages it.
  reason({reason:'out_of_scope',companies:[]});await show();expect(actionsText()).toBe(d.signIn.groupOnly);cleanup();
  reason({reason:'other_provider'});await show();expect(actionsText()).toBe(d.signIn.otherProvider);cleanup();
  m.internal=false;await show();expect(within(section(a.section.actions)).getByText(d.unavailableProvider)).toBeTruthy();
  expect(m.reasons).toHaveBeenCalledTimes(3);
 });
 it('no HR sign-in account: says so and links Create sign-in account with the person chosen, only when one can be created',async()=>{
  m.account.mockRejectedValue(new Error('forbidden'));reason({personId:'p 1/x'});await show();
  expect(actionsText()).toBe(d.signIn.noLogin);
  expect(screen.getByRole('link',{name:d.signIn.createLogin})).toHaveAttribute('href','/admin/users/create?activate=p%201%2Fx');
  const info=section(a.section.information);
  expect(within(info).getByText(d.tier.pending)).toBeTruthy();expect(within(info).getByText(u.status.noLogin)).toBeTruthy();
  expect(screen.queryByRole('button',{name:a.resetPassword.open})).toBeNull();cleanup();
  // Not creatable here (ended employment, blocked login, more than one login): explained, no link.
  reason({canCreate:false});await show();
  expect(actionsText()).toBe(d.signIn.noLoginBlocked);expect(screen.queryByRole('link',{name:d.signIn.createLogin})).toBeNull();cleanup();
  // A company-level administrator never gets the link: creating a login is a group-wide action.
  m.group=false;reason({canCreate:false});await show();
  expect(actionsText()).toBe(d.signIn.noLoginGroupOnly);expect(screen.queryByRole('link',{name:d.signIn.createLogin})).toBeNull();cleanup();
  // A person-less login cannot be created from the Create page either.
  m.group=true;reason({personId:null});await show();expect(screen.queryByRole('link',{name:d.signIn.createLogin})).toBeNull();
 });
 it('a failed read is a load failure, never a restriction message',async()=>{
  m.account.mockRejectedValue(new Error('connection reset'));await show();
  expect(actionsText()).toBe(d.signIn.loadFailed);expect(m.reasons).not.toHaveBeenCalled();cleanup();
  m.account.mockRejectedValue(new Error('forbidden'));m.reasons.mockRejectedValue(new Error('connection reset'));await show();
  expect(actionsText()).toBe(d.signIn.loadFailed);cleanup();
  // The reasons read says the login is manageable, but the credential read refused (a race): retry, not a restriction.
  m.reasons.mockReset();reason({reason:'ok'});await show();expect(actionsText()).toBe(d.signIn.loadFailed);
 });
 it('an External User and a login the administrator cannot see',async()=>{
  m.overview.mockResolvedValue(overview({hasEmployment:false,profileEmploymentId:null,employeeCode:null}));await show();
  expect(within(section(a.section.information)).getByText(d.userTypeValue.external)).toBeTruthy();
  expect(screen.queryByRole('link',{name:a.openPersonnelProfile})).toBeNull();cleanup();
  m.overview.mockResolvedValue(null);await expect(AccountPage({params:Promise.resolve({userId:ID})})).rejects.toThrow('NEXT_NOT_FOUND');
 });
});

describe('passwordLockedAt',()=>{
 const on={lockoutEnabled:true,autoUnlock:false,unlockMinutes:15};
 it('follows the Password Policy and the automatic unlock window',()=>{
  const at=Date.UTC(2026,10,20,2,0);
  expect(passwordLockedAt(null,on,at)).toBeNull();
  expect(passwordLockedAt({attempts:2,lockedAt:null},on,at)).toBeNull();
  expect(passwordLockedAt({attempts:5,lockedAt:at},on,at+86_400_000)).toBe(at);
  expect(passwordLockedAt({attempts:5,lockedAt:at},{...on,lockoutEnabled:false},at)).toBeNull();
  expect(passwordLockedAt({attempts:5,lockedAt:at},undefined,at)).toBeNull();
  expect(passwordLockedAt({attempts:5,lockedAt:at},{...on,autoUnlock:true},at+14*60_000)).toBe(at);
  expect(passwordLockedAt({attempts:5,lockedAt:at},{...on,autoUnlock:true},at+15*60_000)).toBeNull();
 });
});

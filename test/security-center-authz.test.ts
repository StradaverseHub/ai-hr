import {beforeEach,describe,it,expect,vi} from 'vitest';
const m=vi.hoisted(()=>({session:vi.fn(),admin:vi.fn(),isAdmin:vi.fn(),group:vi.fn(),configure:vi.fn(),internal:vi.fn()}));
vi.mock('../lib/internal-auth/config',()=>({internalSelected:m.internal}));
vi.mock('../lib/session',()=>({getSession:m.session}));
vi.mock('../lib/authz',()=>({requireAdmin:m.admin,isAdmin:m.isAdmin,isGroupAdmin:m.group}));
vi.mock('../core/access-configuration-editor',()=>({canConfigureAccess:m.configure}));
vi.mock('next/navigation',()=>({redirect:(href:string)=>{throw new Error('REDIRECT '+href);}}));
import {requireSecurityCenter,requireGroupAdministration} from '../lib/security-center-authz';
const principal={tenantId:'tenant',userId:'current-server-user'};
beforeEach(()=>{vi.resetAllMocks();m.session.mockResolvedValue(principal);m.admin.mockResolvedValue(principal);m.isAdmin.mockReturnValue(false);m.group.mockReturnValue(false);m.configure.mockResolvedValue(false);m.internal.mockReturnValue(false);});
describe('Security Center keeps page authority with its current owner',()=>{
 it('admits a configure-only user without requiring role administration',async()=>{
  m.configure.mockResolvedValue(true);expect(await requireSecurityCenter()).toEqual({session:principal,access:{admin:false,configure:true,provision:false,passwordPolicy:false,errors:false}});expect(m.admin).not.toHaveBeenCalled();expect(m.configure).toHaveBeenCalledWith(principal);
 });
 it('admits HR admins and withholds provisioning from company-scoped admins',async()=>{
  m.isAdmin.mockReturnValue(true);expect((await requireSecurityCenter()).access).toEqual({admin:true,configure:false,provision:false,passwordPolicy:false,errors:false});await expect(requireGroupAdministration()).rejects.toThrow(/^REDIRECT \/admin\/users$/);
  m.group.mockReturnValue(true);expect(await requireGroupAdministration()).toBe(principal);
 });
 it.each([false,true])('offers password policy only to an internal-auth group administrator (internal=%s)',async internal=>{
  m.isAdmin.mockReturnValue(true);m.group.mockReturnValue(true);m.internal.mockReturnValue(internal);
  expect((await requireSecurityCenter()).access).toEqual({admin:true,configure:false,provision:true,passwordPolicy:internal,errors:true});
  expect(await requireGroupAdministration()).toBe(principal);
  m.group.mockReturnValue(false);
  expect((await requireSecurityCenter()).access).toEqual({admin:true,configure:false,provision:false,passwordPolicy:false,errors:false});
  await expect(requireGroupAdministration()).rejects.toThrow(/^REDIRECT \/admin\/users$/);
 });
 it('refuses denied or stale authority and propagates authentication failures',async()=>{
  await expect(requireSecurityCenter()).rejects.toThrow('REDIRECT /');m.configure.mockResolvedValueOnce(true);await requireSecurityCenter();await expect(requireSecurityCenter()).rejects.toThrow('REDIRECT /');
  m.session.mockRejectedValue(new Error('authentication'));await expect(requireSecurityCenter()).rejects.toThrow('authentication');
  m.admin.mockRejectedValue(new Error('denied'));await expect(requireGroupAdministration()).rejects.toThrow('denied');
 });
 // Board 7288d2cc — a refused non-group administrator lands on their first Security Center page in menu order, never on
 // the removed overview and never on a page that needs group administration (Create a Login, Invite a User).
 it.each([
  [false,'/admin/users'],
  [true,'/admin/users/access'],
 ] as const)('sends a non-group administrator (configure=%s) to %s',async(configure,expected)=>{
  m.isAdmin.mockReturnValue(true);m.configure.mockResolvedValue(configure);m.internal.mockReturnValue(true);
  await expect(requireGroupAdministration()).rejects.toMatchObject({message:`REDIRECT ${expected}`});
  expect(m.configure).toHaveBeenCalledWith(principal);
 });
 it('does not read configure authority for a group administrator it admits',async()=>{
  m.isAdmin.mockReturnValue(true);m.group.mockReturnValue(true);
  expect(await requireGroupAdministration()).toBe(principal);expect(m.configure).not.toHaveBeenCalled();
 });
});

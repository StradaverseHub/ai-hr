/** Board 179689a3 — the First-time login server action (app/admin/users/first-login-actions.ts) with a synthetic session,
 * owner and revalidation ports: it uses the verified session and the exact target, returns no password, never
 * redirects (so no value reaches a URL), refreshes only fixed routes and redacts every failure to a fixed code. */
import {beforeEach,describe,expect,it,vi} from 'vitest';
const ports=vi.hoisted(()=>({session:vi.fn(),set:vi.fn(),replace:vi.fn(),revalidate:vi.fn(),redirect:vi.fn()}));
vi.mock('../lib/session',()=>({getSession:ports.session}));
vi.mock('next/cache',()=>({revalidatePath:ports.revalidate}));
vi.mock('next/navigation',()=>({redirect:ports.redirect}));
vi.mock('../core/first-login-password',async()=>{
 class FirstLoginPasswordError extends Error{constructor(readonly code:string){super(code);}}
 return {FirstLoginPasswordError,setFirstLoginPasswordForPerson:ports.set,replaceFirstLoginPassword:ports.replace};
});
import {firstLoginPasswordAction} from '../app/admin/users/first-login-actions';
import {FirstLoginPasswordError} from '../core/first-login-password';

const PERSON='22222222-2222-4222-8222-222222222222',LOGIN='33333333-3333-4333-8333-333333333333',SETUP='44444444-4444-4444-8444-444444444444';
const SECRET='Fictional temporary secret 846!';
const actor={tenantId:'fictional-tenant',userId:'verified-actor',roles:['hr_admin']};
const initial={status:'idle' as const};
function form(values:Record<string,string>){const data=new FormData();for(const [k,v] of Object.entries(values))data.set(k,v);return data;}
const create=()=>form({mode:'create',targetId:PERSON,id:SETUP,username:'emp-1042',password:SECRET,confirmPassword:SECRET,hours:'72',role:'employee',companyId:'',attested:'true',tenantId:'forged',actorId:'forged'});
beforeEach(()=>{
 vi.clearAllMocks();ports.session.mockResolvedValue(actor);
 ports.set.mockResolvedValue({username:'emp-1042',organization:'example',expiresAt:1796000000000});
 ports.replace.mockResolvedValue({username:'nur.example',organization:'example',expiresAt:1796000000000});
});

describe('First-time login action',()=>{
 it('creates with the verified session and exact person, and returns no password',async()=>{
  const result=await firstLoginPasswordAction(initial,create());
  expect(result).toEqual({status:'saved',username:'emp-1042',organization:'example',expiresAt:1796000000000});
  expect(JSON.stringify(result)).not.toContain(SECRET);
  expect(ports.set).toHaveBeenCalledExactlyOnceWith(actor,{id:SETUP,personId:PERSON,username:'emp-1042',password:SECRET,confirmPassword:SECRET,hours:'72',role:'employee',companyId:null,attested:true});
  // The activation page is not refreshed (the panel stays to copy once); the Users list is.
  expect(ports.revalidate.mock.calls).toEqual([['/admin/users']]);
  expect(ports.redirect).not.toHaveBeenCalled();
 });
 it('replaces on the exact login and refreshes only its page and the list',async()=>{
  const result=await firstLoginPasswordAction(initial,form({mode:'replace',targetId:LOGIN,username:'nur.example',password:SECRET,confirmPassword:SECRET,hours:'24'}));
  expect(result).toMatchObject({status:'saved',username:'nur.example'});expect(JSON.stringify(result)).not.toContain(SECRET);
  expect(ports.replace).toHaveBeenCalledExactlyOnceWith(actor,LOGIN,{password:SECRET,confirmPassword:SECRET,hours:'24',username:'nur.example'});
  expect(ports.revalidate.mock.calls).toEqual([['/admin/users'],[`/admin/users/${LOGIN}/account`]]);
 });
 it('refuses unknown modes and malformed targets before the owner',async()=>{
  for(const values of [{mode:'delete',targetId:PERSON},{mode:'create',targetId:'../admin'},{mode:'replace',targetId:''}]){
   expect(await firstLoginPasswordAction(initial,form(values))).toEqual({status:'failed',code:'invalid'});
  }
  expect(ports.set).not.toHaveBeenCalled();expect(ports.replace).not.toHaveBeenCalled();expect(ports.session).not.toHaveBeenCalled();
 });
 it('reports owner refusals as their code and redacts everything else, without refreshing',async()=>{
  ports.set.mockRejectedValue(new FirstLoginPasswordError('username-taken'));
  expect(await firstLoginPasswordAction(initial,create())).toEqual({status:'failed',code:'username-taken'});
  ports.set.mockRejectedValue(Error(`PRIVATE database detail ${SECRET}`));
  const failed=await firstLoginPasswordAction(initial,create());
  expect(failed).toEqual({status:'failed',code:'failed'});expect(JSON.stringify(failed)).not.toContain(SECRET);
  ports.session.mockRejectedValue(Error('private auth failure'));
  expect(await firstLoginPasswordAction(initial,create())).toEqual({status:'failed',code:'failed'});
  expect(ports.revalidate).not.toHaveBeenCalled();
 });
});

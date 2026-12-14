import {describe,it,expect} from 'vitest';
import {SECURITY_CENTER,SECURITY_PAGES,SECURITY_MENU_PAGES,firstSecurityPage,securityDestinationAllowed,legacySecurityDestination} from '../lib/security-center-navigation';
import {GROUPS,isCollapsible} from '../lib/navigation/shell-inventory';
import {navigationPlacement,navigationRouteOwner} from '../lib/navigation-workspaces';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import vi from '../messages/vi.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
const person='11111111-2222-3333-4444-555555555555';
describe('closed Security Center navigation',()=>{
 it('uses the explicit password-policy availability independently of other administration links',()=>{
  expect(securityDestinationAllowed('/admin/security-center/password-policy',{admin:true,configure:true,provision:true,passwordPolicy:false})).toBe(false);
  expect(securityDestinationAllowed('/admin/security-center/password-policy',{admin:true,configure:true,provision:true,passwordPolicy:true})).toBe(true);
 });
 it('publishes Search Error ID only with its own availability (board a8305c22)',()=>{
  expect(securityDestinationAllowed('/admin/security-center/errors',{admin:true,configure:true,provision:true})).toBe(false);
  expect(securityDestinationAllowed('/admin/security-center/errors',{admin:true,configure:true,provision:true,errors:false})).toBe(false);
  expect(securityDestinationAllowed('/admin/security-center/errors',{admin:false,configure:false,provision:false,errors:true})).toBe(true);
 });
 it.each([
  [{admin:true,configure:true,provision:true},7],
  [{admin:true,configure:false,provision:false},3],
  [{admin:false,configure:true,provision:false},3],
  [{admin:false,configure:false,provision:false},0],
 ] as const)('publishes only permitted destinations %j', (access,count)=>{
  expect([SECURITY_CENTER,...SECURITY_PAGES.map(p=>p.href)].filter(href=>securityDestinationAllowed(href,access))).toHaveLength(count);
  expect(securityDestinationAllowed('https://foreign.test',access)).toBe(false);
 });
 it('preserves fragment intent and selected person, dropping all unrecognized input',()=>{
  const query=new URLSearchParams({activate:person,returnTo:'https://foreign.test',manualSuccess:'created'});
  expect(legacySecurityDestination('#invite-user',query)).toBe(`/admin/users/invite?activate=${person}`);
  expect(legacySecurityDestination('#manual-account-setup',query)).toBe(`/admin/users/create?activate=${person}`);
  expect(legacySecurityDestination('#anything',query)).toBeNull();
  expect(legacySecurityDestination('#invite-user',new URLSearchParams({activate:'javascript:alert(1)'}))).toBe('/admin/users/invite');
 });
 it('lists every Security Center page exactly once in the menu, in the reporter order, without the overview (board 8fa0a31d revision 2)',()=>{
  // Revision 2: Security & Permissions, Password Policy, Users, Function Access, Create a Login Manually, Invite a User.
  // Board a9cfdca9 adds Role / User Groups directly below Security & Permissions. Board a8305c22 adds Search Error ID last.
  expect(SECURITY_MENU_PAGES.map(page=>page.href)).toEqual(['/admin/users/access','/admin/security-center/roles','/admin/security-center/password-policy','/admin/users','/admin/users/function-access','/admin/users/create','/admin/users/invite','/admin/security-center/errors']);
  expect(SECURITY_MENU_PAGES.map(page=>en.nav[page.navKey])).toEqual(['Security & Permissions','Role / User Groups','Password Policy','Users','Function Access','Create a Login Manually','Invite a User','Search Error ID']);
  expect([...SECURITY_MENU_PAGES].sort((a,b)=>a.key.localeCompare(b.key))).toEqual([...SECURITY_PAGES].sort((a,b)=>a.key.localeCompare(b.key)));
  const rows=GROUPS.flatMap(group=>group.items.flatMap(row=>isCollapsible(row)?row.children:[row])).map(row=>row.href);
  expect(rows).not.toContain(SECURITY_CENTER);
  expect(rows.filter(href=>SECURITY_PAGES.some(page=>page.href===href))).toEqual(SECURITY_MENU_PAGES.map(page=>page.href));
  // The page registry keeps its established order (the menu order above is SECURITY_MENU_ORDER's).
  expect(SECURITY_PAGES.map(page=>page.key)).toEqual(['permissions','roles','functions','create','invite','users','passwordPolicy','errors']);
 });
 // Board 7288d2cc — the removed overview's address and a refused group-only page open the first page in menu order.
 it.each([
  ['group admin with internal sign-in',{admin:true,configure:true,provision:true,passwordPolicy:true},'/admin/users/access'],
  ['configure-only',{admin:false,configure:true,provision:false,passwordPolicy:false},'/admin/users/access'],
  ['group admin, internal sign-in, no configure',{admin:true,configure:false,provision:true,passwordPolicy:true},'/admin/security-center/password-policy'],
  ['group admin, external sign-in, no configure',{admin:true,configure:false,provision:true,passwordPolicy:false},'/admin/users'],
  ['company-scoped admin',{admin:true,configure:false,provision:false,passwordPolicy:false},'/admin/users'],
  ['provision without the admin boundary',{admin:false,configure:false,provision:true,passwordPolicy:false},'/admin/users/create'],
  ['nobody',{admin:false,configure:false,provision:false,passwordPolicy:false},'/'],
 ] as const)('firstSecurityPage: %s → %s',(_label,access,expected)=>{
  expect(firstSecurityPage(access)).toBe(expected);
  // Independent check: the first menu page the same rule admits, never the overview itself.
  const allowed=SECURITY_MENU_PAGES.map(page=>page.href).filter(href=>securityDestinationAllowed(href,access));
  expect(firstSecurityPage(access)).toBe(allowed[0]??'/');expect(firstSecurityPage(access)).not.toBe(SECURITY_CENTER);
 });
 it('never sends a non-provisioning viewer to Create a Login Manually or Invite a User',()=>{
  for(const admin of [false,true])for(const configure of [false,true])for(const passwordPolicy of [false,true])
   expect(['/admin/users/create','/admin/users/invite']).not.toContain(firstSecurityPage({admin,configure,provision:false,passwordPolicy}));
 });
 it('places every page in System Configuration and chooses only the specific owner',()=>{
  const rows=[{href:SECURITY_CENTER,exactHref:true},...SECURITY_PAGES.map(p=>({...p,exactHref:true}))];
  for(const row of rows){expect(navigationPlacement(row.href)).toEqual({area:'system'});expect(navigationRouteOwner(row.href,'',rows)?.destination.href).toBe(row.href);}
 });
 it('provides all overview, navigation and scope-note copy in all six locales',()=>{
  const keys=(object:object,prefix=''):string[]=>Object.entries(object).flatMap(([key,value])=>typeof value==='object'?keys(value,`${prefix}${key}.`):[`${prefix}${key}`]);
  for(const messages of [en,ms,zh,vi,ta,th]){
   expect(keys(messages.securityCenter).sort()).toEqual(keys(en.securityCenter).sort());
   for(const page of SECURITY_PAGES)expect(messages.nav[page.navKey].trim()).not.toBe('');
   for(const key of ['securityCenter','createLogin','inviteUser'] as const)expect(messages.admin.users.scope[key].trim()).not.toBe('');
  }
 });
});

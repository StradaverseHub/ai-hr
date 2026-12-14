/** Destinations are closed constants; no account command accepts a caller-supplied return URL. */
export const SECURITY_CENTER = '/admin/security-center';
export const SECURITY_PAGES = [
 {href:'/admin/users/access',key:'permissions',navKey:'securityPermissions'},
 // Board a9cfdca9: the Role / User Groups listing and its role screens (same current SQL access.configure gate).
 {href:'/admin/security-center/roles',key:'roles',navKey:'rolesUserGroups'},
 {href:'/admin/users/function-access',key:'functions',navKey:'functionAccess'},
 {href:'/admin/users/create',key:'create',navKey:'createLogin'},
 {href:'/admin/users/invite',key:'invite',navKey:'inviteUser'},
 {href:'/admin/users',key:'users',navKey:'users'},
 {href:'/admin/security-center/password-policy',key:'passwordPolicy',navKey:'passwordPolicy'},
 // Board a8305c22: Search Error ID, for group administrators (the same people who manage Password Policy).
 {href:'/admin/security-center/errors',key:'errors',navKey:'searchErrorId'},
] as const;
/**
 * Board 8fa0a31d (revision 2) — the main menu's Security Center module lists its pages in its fly-out in the reporter's
 * order. Every page appears here exactly once (test/security-center-navigation.test.ts), so a new page must be placed
 * deliberately. Board 7288d2cc — there is no Security Center overview page any more: SECURITY_CENTER only forwards to
 * firstSecurityPage, the module's breadcrumb name is plain text and its pages carry no Back link to it.
 */
export const SECURITY_MENU_ORDER = ['permissions','roles','passwordPolicy','users','functions','create','invite','errors'] as const satisfies readonly (typeof SECURITY_PAGES)[number]['key'][];
export const SECURITY_MENU_PAGES = SECURITY_MENU_ORDER.map(key=>SECURITY_PAGES.find(page=>page.key===key)!);
export type SecurityAvailability = {admin:boolean;configure:boolean;provision:boolean;passwordPolicy?:boolean;errors?:boolean};
export function securityDestinationAllowed(href:string, access:SecurityAvailability):boolean {
 if(href==='/admin/security-center/password-policy')return access.passwordPolicy===true;
 if(href==='/admin/security-center/errors')return access.errors===true;
 if(href===SECURITY_CENTER)return access.admin||access.configure;
 if(href==='/admin/users/access'||href==='/admin/security-center/roles')return access.configure;
 if(href==='/admin/users/create'||href==='/admin/users/invite')return access.provision;
 return (href==='/admin/users'||href==='/admin/users/function-access')&&access.admin;
}
/**
 * Board 7288d2cc — the first Security Center page this viewer may open, in menu order, or the home page when there is
 * none. Where the old overview address and a refused Create a Login Manually / Invite a User land. Never SECURITY_CENTER
 * itself, so a forward cannot loop.
 */
export function firstSecurityPage(access:SecurityAvailability):string {
 return SECURITY_MENU_PAGES.find(page=>securityDestinationAllowed(page.href,access))?.href??'/';
}
export function isSecurityDestination(href:string):boolean {
 return href===SECURITY_CENTER||SECURITY_PAGES.some(page=>page.href===href);
}
/** Fragments never reach a server page. Only these two historical targets can hand off. */
export function legacySecurityDestination(hash:string, query:URLSearchParams):string|null {
 const path=hash==='#manual-account-setup'?'/admin/users/create':hash==='#invite-user'?'/admin/users/invite':null;
 if(!path)return null;
 const person=query.get('activate');
 return path+(person&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(person)?`?activate=${encodeURIComponent(person)}`:'');
}

/** @vitest-environment jsdom */
/** AI v2 W11 — the protected case route in the rail (ADR-0173), per role: nobody has a row for their own cases since
 * 28 Dec 2026 (07c1e459); "Private cases" (the handlers' queue) appears only for a login that handles private cases, which
 * app/layout.tsx decides with core/private-cases.ts handlesPrivateCases (a current handler grant, or a case it may
 * handle). Placement comes from the shared placement owner (lib/navigation-workspaces.ts). Presentation only: both
 * pages decide for themselves, and /cases shows each login only what row security returns. */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {cleanup,render} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import {enWithAiCentre as messages} from './helpers/ai-centre-messages';

vi.mock('next/navigation',()=>({usePathname:()=>'/me/cases/new',useSearchParams:()=>new URLSearchParams(),useRouter:()=>({refresh:vi.fn(),push:vi.fn()}),redirect:vi.fn()}));
vi.mock('../lib/session',()=>({getSession:vi.fn()}));
vi.mock('../core/entitlements',()=>({isModuleEnabled:vi.fn()}));
vi.mock('../app/delegations/actions',()=>({loadDelegationContextAction:vi.fn()}));
vi.mock('../components/delegation-manager',()=>({DelegationManager:()=>null}));

import {Sidebar} from '../components/sidebar';
import {navigationPlacement,navigationRouteOwner} from '../lib/navigation-workspaces';

const rail=(role:{isAdmin:boolean;privateCaseHandler?:boolean})=>render(<NextIntlClientProvider locale="en" messages={messages}>
 <Sidebar isAdmin={role.isAdmin} canAdministerAi={role.isAdmin} enabledModules={['employees','leave']} privateCaseHandler={role.privateCaseHandler} defaultCollapsed={false}/>
</NextIntlClientProvider>);
const links=(href:string)=>[...document.querySelectorAll<HTMLAnchorElement>(`a[href="${href}"]`)];
afterEach(cleanup);

describe('private case rows in the rail',()=>{
 it.each([
  ['an employee',{isAdmin:false},false],
  ['a designated handler without an administrator role',{isAdmin:false,privateCaseHandler:true},true],
  ['an HR administrator who handles no case',{isAdmin:true,privateCaseHandler:false},false],
  ['a group administrator who handles a fallback case',{isAdmin:true,privateCaseHandler:true},true],
 ] as const)('%s: no "My private cases" row, "Private cases" only for a handler',(_who,role,handler)=>{
  rail(role);
  expect(links('/me/cases')).toHaveLength(0);expect(document.body.textContent).not.toContain(messages.nav.myPrivateCases);
  const queue=links('/cases');
  if(handler){expect(queue.length).toBeGreaterThan(0);expect(queue[0].textContent).toContain(messages.nav.privateCases);}
  else expect(queue).toHaveLength(0);
  // Discriminating, not blank: My workspace still renders beside them.
  expect(links('/me').length).toBeGreaterThan(0);
 });
 it('keeps both pages in the shared area; a page opened by address or from a notice sits under My Profile',()=>{
  expect(navigationPlacement('/me/cases')).toEqual({area:'shared'});expect(navigationPlacement('/cases')).toEqual({area:'shared'});
  const rows=[{href:'/'},{href:'/me'},{href:'/cases'}];
  expect(navigationRouteOwner('/me/cases','',rows)?.destination.href).toBe('/me');
  expect(navigationRouteOwner('/me/cases/new','',rows)?.destination.href).toBe('/me');
  expect(navigationRouteOwner('/me/cases/00000000-0000-4000-8000-0000000ca5e1','',rows)?.destination.href).toBe('/me');
  expect(navigationRouteOwner('/cases/00000000-0000-4000-8000-0000000ca5e1','',rows)?.destination.href).toBe('/cases');
  expect(navigationRouteOwner('/me','',rows)?.destination.href).toBe('/me');
 });
 it('labels the handlers\' row in every shipped locale, and keeps the other label for the way back (ADR-0173)',()=>{
  for(const locale of ['en','ms','zh','vi','ta','th']){
   const nav=JSON.parse(readFileSync(`messages/${locale}.json`,'utf8')).nav as Record<string,string>;
   expect(nav.myPrivateCases?.trim(),locale).toBeTruthy();expect(nav.privateCases?.trim(),locale).toBeTruthy();
  }
 });
});

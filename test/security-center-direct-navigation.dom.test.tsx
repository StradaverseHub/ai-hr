/** Board 7288d2cc — Security Center navigates like Payroll: the real rail, the real Atelier breadcrumb and the real page
 * header together, with fictional current authority. No overview page, no "Back to Security Center", a plain-text module
 * crumb, and "← Users" only on one person's account page. No authenticated server journey. */
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import type {ReactNode} from 'react';
import {createTranslator,NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import {withAiCentre} from './helpers/ai-centre-messages';
import {captureAiReviewScreenshots,aiReviewDomHtml} from './helpers/ai-review-screenshots';
const messages=withAiCentre('en',en);
const route=vi.hoisted(()=>({path:'/admin/users'}));
vi.mock('next/navigation',()=>({usePathname:()=>route.path,useSearchParams:()=>new URLSearchParams(),useRouter:()=>({push:vi.fn(),refresh:vi.fn(),replace:vi.fn()}),redirect:vi.fn()}));
vi.mock('next-intl/server',()=>({getTranslations:async(namespace:any)=>createTranslator({locale:'en',messages:en,namespace})}));
vi.mock('../lib/session',()=>({getSession:vi.fn()}));
vi.mock('../core/entitlements',()=>({isModuleEnabled:vi.fn()}));
vi.mock('../app/delegations/actions',()=>({loadDelegationContextAction:vi.fn()}));
vi.mock('../components/delegation-manager',()=>({DelegationManager:()=>null}));
vi.mock('../components/company-switcher',()=>({companyScopeLabel:()=>''}));
import {Sidebar} from '../components/sidebar';
import {NavIndexProvider} from '../components/nav-index-context';
import {ShellRoutePath} from '../components/shell-top-line';
import {SecurityPageHeader} from '../app/admin/users/security-page';
import {SECURITY_CENTER} from '../lib/security-center-navigation';
const person='11111111-2222-3333-4444-555555555555';
beforeEach(()=>{document.documentElement.setAttribute('data-ui-theme','atelier');});
afterEach(()=>{cleanup();document.documentElement.removeAttribute('data-ui-theme');});
function shell(header:ReactNode){
 return render(<NextIntlClientProvider locale="en" messages={messages} onError={error=>{throw error;}}><NavIndexProvider>
  <div className="flex h-[760px] items-start">
   <Sidebar isAdmin canAdministerSecurity canConfigureAccess canProvisionUsers canConfigureLoginPresentation canConfigurePasswordPolicy defaultCollapsed={false}/>
   <div className="min-w-0 flex-1 p-4"><header className="atelier-top mb-4"><ShellRoutePath/></header>
    <div data-app-content><main>{header}<p className="mt-4 text-sm text-muted-foreground">Fictional page body</p></main></div></div>
  </div></NavIndexProvider></NextIntlClientProvider>);
}
const backLinks=()=>Array.from(document.querySelectorAll('a')).filter(link=>link.textContent?.trim().startsWith('←'));
describe('Security Center direct navigation (Atelier, rendered)',()=>{
 it('opens Users directly: plain-text Security Center crumb, no Back link, the fly-out switches pages',async()=>{
  route.path='/admin/users';shell(await SecurityPageHeader({title:en.securityCenter.users.title}));
  const crumb=await screen.findByRole('navigation',{name:en.topbar.breadcrumb});
  expect(crumb.textContent).toContain(en.nav.securityCenter);
  expect(crumb.querySelectorAll('a')).toHaveLength(0);
  expect(within(crumb).getByText(en.nav.users)).toHaveAttribute('aria-current','page');
  expect(backLinks()).toEqual([]);expect(document.querySelector(`a[href="${SECURITY_CENTER}"]`)).toBeNull();
  await captureAiReviewScreenshots(aiReviewDomHtml(document.body),'en','security-flyout-direct-users','real sidebar, breadcrumb and page header; fictional current authority; no authenticated server journey','atelier');
  // Switching pages is the Security Center fly-out, exactly as in Payroll.
  const trigger=screen.getByRole('button',{name:en.nav.securityCenter});if(trigger.getAttribute('aria-expanded')!=='true')fireEvent.click(trigger);
  const panel=screen.getByRole('navigation',{name:en.nav.securityCenter});
  expect(within(panel).getAllByRole('link').map(link=>link.getAttribute('href'))).toEqual(['/admin/users/access','/admin/security-center/roles','/admin/security-center/password-policy','/admin/users','/admin/users/function-access','/admin/users/create','/admin/users/invite','/admin/security-center/errors']);
  expect(panel.querySelector('[aria-current="page"]')?.getAttribute('href')).toBe('/admin/users');
  await captureAiReviewScreenshots(aiReviewDomHtml(document.body),'en','security-flyout-direct-switch','real sidebar, breadcrumb and page header; fictional current authority; no authenticated server journey','atelier');
 },30_000);
 it('goes back to Users from one person\'s account page, never to a Security Center overview',async()=>{
  route.path=`/admin/users/${person}/account`;shell(await SecurityPageHeader({title:'Account: Fictional Person',back:'users'}));
  const back=screen.getByRole('link',{name:`← ${en.securityCenter.users.title}`});
  expect(back).toHaveAttribute('href','/admin/users');expect(backLinks()).toEqual([back]);
  expect(document.querySelector(`a[href="${SECURITY_CENTER}"]`)).toBeNull();
  await captureAiReviewScreenshots(aiReviewDomHtml(document.body),'en','security-flyout-direct-account','real sidebar, breadcrumb and page header; fictional person; no authenticated server journey','atelier');
 },30_000);
});

import {afterEach,describe,expect,it,vi} from 'vitest';
import {page} from 'vitest/browser';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import '../app/globals.css';
vi.mock('next/navigation',()=>({usePathname:()=>'/lifecycle/v9',useSearchParams:()=>new URLSearchParams()}));
vi.mock('../components/intent-link',async()=>{
 const React=await import('react');
 function BrowserLink({prefetch,...props}:any){return React.createElement('a',{...props,onClick:(event:any)=>{event.preventDefault();props.onClick?.(event);}},props.children);}
 return {default:BrowserLink,IntentLink:BrowserLink};
});
const {Sidebar}=await import('../components/sidebar');
afterEach(async()=>{cleanup();document.documentElement.removeAttribute('data-ui-theme');document.documentElement.classList.remove('dark');document.body.style.margin='';await page.viewport(1280,720);});
// The shared HR Automation area owns the three builders and native-authorized On/Off Boarding settings. Since board
// 4c00b112 it is On/Off Boarding › Configuration, after Module Access; legacy builder URLs remain compatible.
const configurationDestinations=['/automation/workflows','/automation/templates','/automation/groups','/lifecycle/v9?view=settings'];
const expectedDestinations=[
 '/lifecycle/v9','/lifecycle/v9?view=onbChecklists','/lifecycle/v9?view=leavers',
 '/lifecycle/v9?view=offChecklists','/lifecycle/v9?view=access',...configurationDestinations,
];
function mount(){
 document.documentElement.setAttribute('data-ui-theme','classic');document.body.style.margin='0';
 render(<NextIntlClientProvider locale="en" messages={en}><div className="flex h-dvh">
  <Sidebar isAdmin={false} defaultCollapsed={false} onboardingV9Access onboardingV9Navigation={{onboarding:true,offboarding:true,administration:true}} enabledModules={['lifecycle']}/>
  <main className="min-w-0 flex-1">Working page</main>
 </div></NextIntlClientProvider>);
}
describe('Classic V9 flyout is reachable within the real phone viewport',()=>{
 it.each([false,true].flatMap(dark=>[{width:320,height:560},{width:390,height:844},{width:639,height:844},{width:640,height:844},{width:1280,height:844}].map(size=>({dark,...size}))))('keeps every destination reachable at $width × $height (dark=$dark)',async({dark,width,height})=>{
  await page.viewport(width,height);document.documentElement.classList.toggle('dark',dark);mount();
  if(width<640)fireEvent.click(document.querySelector<HTMLButtonElement>('[data-mobile-navigation-toggle]')!);
  const trigger=screen.getByRole('button',{name:en.nav.moduleOnboarding});
  fireEvent.click(trigger);
  const nav=screen.getByRole('navigation',{name:en.nav.moduleOnboarding});
  const panel=nav.parentElement!;
  const links=within(nav).getAllByRole('link');
  expect(links.map(link=>link.getAttribute('href'))).toEqual(expectedDestinations);
  expect(within(nav).getAllByRole('link',{name:en.nav.v9Settings})).toHaveLength(1);
  await waitFor(()=>expect(document.activeElement).toBe(links[0]));
  const bounds=panel.getBoundingClientRect();
  expect(bounds.left).toBeGreaterThanOrEqual(0);
  expect(bounds.right).toBeLessThanOrEqual(width+.5);
  expect(bounds.top).toBeGreaterThanOrEqual(0);
  expect(bounds.bottom).toBeLessThanOrEqual(height+.5);
  for(const link of links){
   link.scrollIntoView({block:'nearest'});
   const r=link.getBoundingClientRect(), n=nav.getBoundingClientRect();
   expect(r.width).toBeGreaterThan(100);
   expect(r.left).toBeGreaterThanOrEqual(bounds.left);
   expect(r.right).toBeLessThanOrEqual(bounds.right);
   expect(r.top).toBeGreaterThanOrEqual(n.top-.5);
   expect(r.bottom).toBeLessThanOrEqual(n.bottom+.5);
   expect(link.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))).toBe(true);
  }
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  if(width<640){
   const close=within(panel).getByRole('button',{name:en.common.close});
   expect(close.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
   expect(close.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
   fireEvent.click(close);
  }else{
   expect(bounds.width).toBeCloseTo(256,0);
   expect(bounds.left).toBeGreaterThanOrEqual(document.querySelector('[data-app-sidebar]')!.getBoundingClientRect().right);
   expect(within(panel).queryByRole('button',{name:en.common.close})).toBeNull();
   fireEvent.keyDown(document,{key:'Escape'});
  }
  await waitFor(()=>expect(document.activeElement).toBe(trigger));
  expect(screen.queryByRole('navigation',{name:en.nav.moduleOnboarding})).toBeNull();
  fireEvent.click(trigger);
  fireEvent.keyDown(document,{key:'Escape'});
  await waitFor(()=>expect(document.activeElement).toBe(trigger));
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('link',{name:en.nav.newJoiners}));
  expect(screen.queryByRole('navigation',{name:en.nav.moduleOnboarding})).toBeNull();
  // The same native administration fixture gets one settings link in the shared area (On/Off Boarding › Configuration ›
  // HR Automation), with no alias builders and no HR Automation module of its own.
  if(width<640){const mobileToggle=document.querySelector<HTMLButtonElement>('[data-mobile-navigation-toggle]')!;if(mobileToggle.getAttribute('aria-expanded')!=='true')fireEvent.click(mobileToggle);}
  expect(screen.queryByRole('button',{name:en.nav.moduleHrAutomation})).toBeNull();
  const onboardingTrigger=screen.getByRole('button',{name:en.nav.moduleOnboarding});
  onboardingTrigger.scrollIntoView({block:'nearest'});
  fireEvent.click(onboardingTrigger);
  const configurationTrigger=within(screen.getByRole('navigation',{name:en.nav.moduleOnboarding})).getByRole('button',{name:en.nav.sectionConfiguration});
  const automation=document.getElementById(configurationTrigger.getAttribute('aria-controls')!)!;
  expect(within(automation).getByText(en.nav.moduleHrAutomation)).toBeTruthy();
  expect(within(automation).getAllByRole('link').map(link=>link.getAttribute('href'))).toEqual(configurationDestinations);
  expect(within(automation).getAllByRole('link',{name:en.nav.v9Settings})).toHaveLength(1);
  for(const label of [en.nav.automationOnOffWorkflows,en.nav.automationOnOffTemplates,en.nav.automationOnOffGroups])expect(within(automation).queryByRole('link',{name:label})).toBeNull();
 });
});

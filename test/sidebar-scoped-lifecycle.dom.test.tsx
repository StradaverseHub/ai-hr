import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import {enWithAiCentre as messages} from './helpers/ai-centre-messages';
vi.mock('next/navigation',()=>({usePathname:()=> '/',useSearchParams:()=>new URLSearchParams(),redirect:vi.fn()}));
vi.mock('../lib/session',()=>({getSession:vi.fn()}));
vi.mock('../core/entitlements',()=>({isModuleEnabled:vi.fn()}));
import {Sidebar} from '../components/sidebar';
afterEach(cleanup);
// Board 4c00b112: Probation Confirmation and Contract Management are submenus of Employee Lifecycle, and the shared HR
// Automation builders are On/Off Boarding › Configuration. Each row keeps its own visibility fact.
const openModule=(label:string)=>{fireEvent.click(screen.getByRole('button',{name:label}));return screen.getByRole('navigation',{name:label});};
const openLifecycle=()=>openModule(messages.nav.moduleEmployeeLifecycle);
/** The element a submenu trigger controls, inside the given module navigation. */
const submenu=(nav:HTMLElement,label:string)=>{const trigger=within(nav).getByRole('button',{name:label});return document.getElementById(trigger.getAttribute('aria-controls')!)!;};
/** The shared builders' Configuration submenu inside On/Off Boarding, if the viewer sees it. */
const sharedConfiguration=()=>{
 const trigger=screen.queryByRole('button',{name:messages.nav.moduleOnboarding});if(!trigger)return null;
 fireEvent.click(trigger);const nav=screen.getByRole('navigation',{name:messages.nav.moduleOnboarding});
 return submenu(nav,messages.nav.sectionConfiguration);
};

it('admits the server-authorized company-scoped module without an HR role or a global Lifecycle purchase',()=>{
 render(<NextIntlClientProvider locale="en" messages={messages}><Sidebar isAdmin={false} probationAccess={{page:true,configure:false}} contractStaffAccess={{page:true,configure:false}} enabledModules={[]} defaultCollapsed={false}/></NextIntlClientProvider>);
 const nav=openLifecycle();
 expect(within(submenu(nav,messages.nav.probationConfirmation)).getByRole('link',{name:messages.nav.probationTracker})).toHaveAttribute('href','/lifecycle/probation');
 expect(within(submenu(nav,messages.nav.contractManagement)).getByRole('link',{name:messages.nav.contractManagement})).toHaveAttribute('href','/lifecycle/contracts');
 // The former top-level entries are gone from the rail; only Employee Lifecycle leads to them.
 const rail=within(document.querySelector('aside')!);
 for(const label of [messages.nav.probationConfirmation,messages.nav.contractManagement,messages.nav.moduleHrAutomation])expect(rail.queryByRole('button',{name:label})).toBeNull();expect(screen.queryByRole('link',{name:messages.nav.probationSettings})).not.toBeInTheDocument();expect(screen.queryByRole('link',{name:messages.nav.contractSettings})).not.toBeInTheDocument();
});
it('keeps new operational and preparation destinations hidden when their owner admits neither',()=>{
 render(<NextIntlClientProvider locale="en" messages={messages}><Sidebar isAdmin={true} enabledModules={['lifecycle']} defaultCollapsed={false}/></NextIntlClientProvider>);
 expect(screen.queryByRole('link',{name:messages.nav.probationTracker})).not.toBeInTheDocument();expect(screen.queryByRole('link',{name:messages.nav.contractManagement})).not.toBeInTheDocument();expect(screen.queryByRole('link',{name:messages.nav.probationSettings})).not.toBeInTheDocument();
 // No visible child, no parent: Employee Lifecycle is never shown empty.
 expect(screen.queryByRole('button',{name:messages.nav.moduleEmployeeLifecycle})).not.toBeInTheDocument();
});
it('shows scoped intake preparation without enabling runtime cases or unrelated configuration',()=>{
 render(<NextIntlClientProvider locale="en" messages={messages}><Sidebar isAdmin={false} probationAccess={{page:false,configure:false,intake:true}} enabledModules={[]} defaultCollapsed={false}/></NextIntlClientProvider>);
 const nav=openLifecycle();
 expect(within(nav).getAllByRole('button').map(button=>button.textContent?.trim())).toEqual([messages.nav.probationConfirmation]);
 expect(within(submenu(nav,messages.nav.probationConfirmation)).getByRole('link',{name:messages.nav.probationIntake})).toHaveAttribute('href','/lifecycle/probation/intake');expect(screen.queryByRole('link',{name:messages.nav.probationTracker})).not.toBeInTheDocument();expect(screen.queryByRole('link',{name:messages.nav.probationSettings})).not.toBeInTheDocument();
});
it('does not advertise Contract intake through configuration authority alone',()=>{
 render(<NextIntlClientProvider locale="en" messages={messages}><Sidebar isAdmin={false} contractStaffAccess={{page:false,configure:true,intake:false}} enabledModules={[]} defaultCollapsed={false}/></NextIntlClientProvider>);
 const nav=openLifecycle();
 expect(within(submenu(nav,messages.nav.contractManagement)).getByRole('link',{name:messages.nav.contractSettings})).toBeInTheDocument();expect(screen.queryByRole('link',{name:messages.nav.contractIntake})).not.toBeInTheDocument();
});
it('offers the shared HR Automation builders to a Probation configurer, and Personnel postings beside the tracker',()=>{
 render(<NextIntlClientProvider locale="en" messages={messages}><Sidebar isAdmin={false} probationAccess={{page:true,configure:true}} enabledModules={[]} defaultCollapsed={false}/></NextIntlClientProvider>);
 const probation=within(submenu(openLifecycle(),messages.nav.probationConfirmation));
 expect(probation.getByRole('link',{name:messages.nav.probationPostings})).toHaveAttribute('href','/lifecycle/probation/postings');
 expect(probation.getByRole('link',{name:messages.nav.probationSettings})).toHaveAttribute('href','/lifecycle/probation/settings');
 expect(screen.queryByRole('link',{name:messages.nav.probationWorkflows})).not.toBeInTheDocument();expect(screen.queryByRole('link',{name:messages.nav.probationTemplates})).not.toBeInTheDocument();
 expect(screen.queryByRole('button',{name:messages.nav.moduleHrAutomation})).not.toBeInTheDocument();
 // Owner-accepted (7 December 2026): with no On/Off Boarding page of their own, this viewer sees On/Off Boarding
 // holding only Configuration › HR Automation. No On/Off Boarding page is added for them.
 const configuration=sharedConfiguration()!;expect(configuration).not.toBeNull();
 expect(within(screen.getByRole('navigation',{name:messages.nav.moduleOnboarding})).getAllByRole('link').map(link=>link.getAttribute('href'))).toEqual(['/automation/workflows','/automation/templates','/automation/groups']);
 expect(within(configuration).getByText(messages.nav.moduleHrAutomation)).toBeInTheDocument();
 expect(within(configuration).getByRole('link',{name:messages.nav.automationWorkflows})).toHaveAttribute('href','/automation/workflows');
 expect(within(configuration).getByRole('link',{name:messages.nav.automationTemplates})).toHaveAttribute('href','/automation/templates');
 expect(within(configuration).getByRole('link',{name:messages.nav.automationGroups})).toHaveAttribute('href','/automation/groups');
 expect(screen.queryByRole('link',{name:messages.nav.automationOnOffWorkflows})).not.toBeInTheDocument();
});
it('keeps the shared builders hidden from someone who configures no module',()=>{
 render(<NextIntlClientProvider locale="en" messages={messages}><Sidebar isAdmin={true} probationAccess={{page:true,configure:false,intake:true}} enabledModules={['lifecycle']} defaultCollapsed={false}/></NextIntlClientProvider>);
 expect(sharedConfiguration()).toBeNull();
 expect(screen.queryByRole('link',{name:messages.nav.automationWorkflows})).not.toBeInTheDocument();
});
it('groups Probation settings, Form editor and Intake under a Configuration caption after the tracker and postings (handoff B1, board 4c00b112)',()=>{
 render(<NextIntlClientProvider locale="en" messages={messages}><Sidebar isAdmin={false} probationAccess={{page:true,configure:true,intake:true}} enabledModules={[]} defaultCollapsed={false}/></NextIntlClientProvider>);
 const nav=openLifecycle();
 // One submenu level: Probation Confirmation is the submenu; Configuration is a caption inside it, not a control.
 expect(within(nav).queryByRole('button',{name:messages.nav.sectionConfiguration})).not.toBeInTheDocument();
 const trigger=within(nav).getByRole('button',{name:messages.nav.probationConfirmation});expect(trigger).toHaveAttribute('aria-expanded','true');
 const probation=submenu(nav,messages.nav.probationConfirmation);
 expect(within(probation).getAllByRole('link').map(link=>link.getAttribute('href'))).toEqual(['/lifecycle/probation','/lifecycle/probation/postings','/lifecycle/probation/settings','/lifecycle/probation/forms','/lifecycle/probation/intake']);
 const caption=within(probation).getByText(messages.nav.sectionConfiguration);expect(caption.closest('a,button')).toBeNull();
 const follows=(a:Element,b:Element)=>!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);
 expect(follows(within(probation).getByRole('link',{name:messages.nav.probationPostings}),caption)).toBe(true);
 expect(follows(caption,within(probation).getByRole('link',{name:messages.nav.probationSettings}))).toBe(true);
 fireEvent.click(trigger);expect(trigger).toHaveAttribute('aria-expanded','false');expect(probation).not.toBeVisible();
});
it('offers Access in the Configuration sub-menu only to an access manager who does not configure Probation (configurers find it in Probation settings)',()=>{
 const view=render(<NextIntlClientProvider locale="en" messages={messages}><Sidebar isAdmin={true} probationAccess={{page:true,configure:true,intake:true,access:false}} enabledModules={[]} defaultCollapsed={false}/></NextIntlClientProvider>);
 openLifecycle();
 expect(screen.queryByRole('link',{name:messages.nav.probationAccess})).not.toBeInTheDocument();
 view.unmount();
 const configurer=render(<NextIntlClientProvider locale="en" messages={messages}><Sidebar isAdmin={false} probationAccess={{page:true,configure:true,intake:true,access:true}} enabledModules={[]} defaultCollapsed={false}/></NextIntlClientProvider>);
 openLifecycle();
 expect(document.querySelector('a[href="/lifecycle/probation/settings"]')).not.toBeNull();
 expect(document.querySelector('a[href="/lifecycle/probation/access"]')).toBeNull();
 configurer.unmount();
 render(<NextIntlClientProvider locale="en" messages={messages}><Sidebar isAdmin={false} probationAccess={{page:true,configure:false,intake:false,access:true}} enabledModules={[]} defaultCollapsed={false}/></NextIntlClientProvider>);
 const probation=submenu(openLifecycle(),messages.nav.probationConfirmation);
 expect(within(probation).getAllByRole('link').map(link=>link.getAttribute('href'))).toEqual(['/lifecycle/probation','/lifecycle/probation/postings','/lifecycle/probation/access']);
 expect(within(probation).getByRole('link',{name:messages.nav.probationAccess})).toHaveAttribute('href','/lifecycle/probation/access');
 expect(within(probation).getByText(messages.nav.sectionConfiguration).closest('a,button')).toBeNull();
});

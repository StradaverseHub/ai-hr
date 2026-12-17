/**
 * Board 4c00b112 (owner, 7 December 2026: "Push as drafted") — module consolidation and menu relocation, placement only.
 *
 * Probation Confirmation and Contract Management become two submenus of one Employee Lifecycle module, and HR Automation
 * moves into On/Off Boarding › Configuration. For each viewer below, the menu must offer exactly the same destinations as
 * before, each once; only the parent of the moved rows changes. BEFORE was recorded from the classic sidebar at the base
 * commit af1634bd7f for these same fixtures (fictional facts only); it is a literal, not derived from the code under test.
 */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import {enWithAiCentre as messages} from './helpers/ai-centre-messages';
import {UiThemeProvider} from '../components/ui-theme-context';
const route=vi.hoisted(()=>({path:'/',search:''}));
vi.mock('next/navigation',()=>({usePathname:()=>route.path,useSearchParams:()=>new URLSearchParams(route.search),useRouter:()=>({refresh:vi.fn(),push:vi.fn()}),redirect:vi.fn()}));
vi.mock('../lib/session',()=>({getSession:vi.fn()}));
vi.mock('../core/entitlements',()=>({isModuleEnabled:vi.fn()}));
vi.mock('../components/user-menu',()=>({UserMenu:()=>null}));
import {Sidebar} from '../components/sidebar';
import {resolveShellNavigation,type ShellNavigationFacts} from '../lib/navigation/shell-resolver';
import {navigationPlacement} from '../lib/navigation-workspaces';
afterEach(()=>{cleanup();document.documentElement.removeAttribute('data-ui-theme');route.path='/';route.search='';});

const v9={onboarding:true,offboarding:true,administration:true};
const VIEWERS={
 probationConfigurer:{isAdmin:false,probationAccess:{page:true,configure:true,intake:true},enabledModules:[]},
 contractsOnly:{isAdmin:false,contractStaffAccess:{page:true,configure:true,intake:true,postings:true},enabledModules:[]},
 onOffAdmin:{isAdmin:true,onboardingAccess:true,onboardingV9Access:true,onboardingV9Navigation:v9,onboardingMaster:true,offboardingPostingsAccess:true,enabledModules:['lifecycle']},
 fullAdmin:{isAdmin:true,canApprove:true,onboardingAccess:true,onboardingV9Access:true,onboardingV9Navigation:{...v9,records:true},onboardingMaster:true,offboardingPostingsAccess:true,
  probationAccess:{page:true,configure:true,intake:true,access:true},contractStaffAccess:{page:true,configure:true,intake:true,postings:true},enabledModules:null},
 employee:{isAdmin:false,enabledModules:null},
} satisfies Record<string,ShellNavigationFacts>;
type Viewer=keyof typeof VIEWERS;
/** [module, submenu, caption inside the submenu or module, href] for every /lifecycle and /automation menu row. */
type Row=readonly [string,string,string,string];

const BEFORE:Record<Viewer,readonly Row[]>={
 probationConfigurer:[
  ['Probation Confirmation','','','/lifecycle/probation'],
  ['Probation Confirmation','','','/lifecycle/probation/postings'],
  ['Probation Confirmation','Configuration','','/lifecycle/probation/settings'],
  ['Probation Confirmation','Configuration','','/lifecycle/probation/forms'],
  ['Probation Confirmation','Configuration','','/lifecycle/probation/intake'],
  ['HR Automation','','','/automation/workflows'],
  ['HR Automation','','','/automation/templates'],
  ['HR Automation','','','/automation/groups'],
 ],
 contractsOnly:[
  ['Contract Management','','','/lifecycle/contracts'],
  ['Contract Management','','','/lifecycle/contracts/postings'],
  ['Contract Management','','Configuration','/lifecycle/contracts/intake'],
  ['Contract Management','','Configuration','/lifecycle/contracts/settings'],
  ['HR Automation','','','/automation/workflows'],
  ['HR Automation','','','/automation/templates'],
  ['HR Automation','','','/automation/groups'],
 ],
 onOffAdmin:[
  ['My Action Centre','','','/lifecycle/v9?view=tasks'],
  ['On/Off Boarding','','','/lifecycle/offboarding/postings'],
  ['On/Off Boarding','','','/lifecycle/v9?view=access'],
  ['On/Off Boarding','Onboarding','','/lifecycle/v9'],
  ['On/Off Boarding','Onboarding','','/lifecycle/v9?view=onbChecklists'],
  ['On/Off Boarding','Offboarding','','/lifecycle/v9?view=leavers'],
  ['On/Off Boarding','Offboarding','','/lifecycle/v9?view=offChecklists'],
  ['HR Automation','','','/automation/workflows'],
  ['HR Automation','','','/automation/templates'],
  ['HR Automation','','','/automation/groups'],
  ['HR Automation','','','/lifecycle/v9?view=settings'],
 ],
 fullAdmin:[
  ['My Action Centre','','','/lifecycle/v9?view=tasks'],
  ['My Action Centre','','','/lifecycle/v9?view=records'],
  ['On/Off Boarding','','','/lifecycle/offboarding/postings'],
  ['On/Off Boarding','','','/lifecycle/v9?view=access'],
  ['On/Off Boarding','Onboarding','','/lifecycle/v9'],
  ['On/Off Boarding','Onboarding','','/lifecycle/v9?view=onbChecklists'],
  ['On/Off Boarding','Offboarding','','/lifecycle/v9?view=leavers'],
  ['On/Off Boarding','Offboarding','','/lifecycle/v9?view=offChecklists'],
  ['Probation Confirmation','','','/lifecycle/probation'],
  ['Probation Confirmation','','','/lifecycle/probation/postings'],
  ['Probation Confirmation','Configuration','','/lifecycle/probation/settings'],
  ['Probation Confirmation','Configuration','','/lifecycle/probation/forms'],
  ['Probation Confirmation','Configuration','','/lifecycle/probation/intake'],
  ['Contract Management','','','/lifecycle/contracts'],
  ['Contract Management','','','/lifecycle/contracts/postings'],
  ['Contract Management','','Configuration','/lifecycle/contracts/intake'],
  ['Contract Management','','Configuration','/lifecycle/contracts/settings'],
  ['HR Automation','','','/automation/workflows'],
  ['HR Automation','','','/automation/templates'],
  ['HR Automation','','','/automation/groups'],
  ['HR Automation','','','/lifecycle/v9?view=settings'],
 ],
 employee:[],
};

const AFTER:Record<Viewer,readonly Row[]>={
 probationConfigurer:[
  ['On/Off Boarding','Configuration','HR Automation','/automation/workflows'],
  ['On/Off Boarding','Configuration','HR Automation','/automation/templates'],
  ['On/Off Boarding','Configuration','HR Automation','/automation/groups'],
  ['Employee Lifecycle','Probation Confirmation','','/lifecycle/probation'],
  ['Employee Lifecycle','Probation Confirmation','','/lifecycle/probation/postings'],
  ['Employee Lifecycle','Probation Confirmation','Configuration','/lifecycle/probation/settings'],
  ['Employee Lifecycle','Probation Confirmation','Configuration','/lifecycle/probation/forms'],
  ['Employee Lifecycle','Probation Confirmation','Configuration','/lifecycle/probation/intake'],
 ],
 contractsOnly:[
  ['On/Off Boarding','Configuration','HR Automation','/automation/workflows'],
  ['On/Off Boarding','Configuration','HR Automation','/automation/templates'],
  ['On/Off Boarding','Configuration','HR Automation','/automation/groups'],
  ['Employee Lifecycle','Contract Management','','/lifecycle/contracts'],
  ['Employee Lifecycle','Contract Management','','/lifecycle/contracts/postings'],
  ['Employee Lifecycle','Contract Management','Configuration','/lifecycle/contracts/intake'],
  ['Employee Lifecycle','Contract Management','Configuration','/lifecycle/contracts/settings'],
 ],
 onOffAdmin:[
  ['My Action Centre','','','/lifecycle/v9?view=tasks'],
  ['On/Off Boarding','','','/lifecycle/offboarding/postings'],
  ['On/Off Boarding','','','/lifecycle/v9?view=access'],
  ['On/Off Boarding','Onboarding','','/lifecycle/v9'],
  ['On/Off Boarding','Onboarding','','/lifecycle/v9?view=onbChecklists'],
  ['On/Off Boarding','Offboarding','','/lifecycle/v9?view=leavers'],
  ['On/Off Boarding','Offboarding','','/lifecycle/v9?view=offChecklists'],
  ['On/Off Boarding','Configuration','HR Automation','/automation/workflows'],
  ['On/Off Boarding','Configuration','HR Automation','/automation/templates'],
  ['On/Off Boarding','Configuration','HR Automation','/automation/groups'],
  ['On/Off Boarding','Configuration','HR Automation','/lifecycle/v9?view=settings'],
 ],
 fullAdmin:[
  ['My Action Centre','','','/lifecycle/v9?view=tasks'],
  ['My Action Centre','','','/lifecycle/v9?view=records'],
  ['On/Off Boarding','','','/lifecycle/offboarding/postings'],
  ['On/Off Boarding','','','/lifecycle/v9?view=access'],
  ['On/Off Boarding','Onboarding','','/lifecycle/v9'],
  ['On/Off Boarding','Onboarding','','/lifecycle/v9?view=onbChecklists'],
  ['On/Off Boarding','Offboarding','','/lifecycle/v9?view=leavers'],
  ['On/Off Boarding','Offboarding','','/lifecycle/v9?view=offChecklists'],
  ['On/Off Boarding','Configuration','HR Automation','/automation/workflows'],
  ['On/Off Boarding','Configuration','HR Automation','/automation/templates'],
  ['On/Off Boarding','Configuration','HR Automation','/automation/groups'],
  ['On/Off Boarding','Configuration','HR Automation','/lifecycle/v9?view=settings'],
  ['Employee Lifecycle','Probation Confirmation','','/lifecycle/probation'],
  ['Employee Lifecycle','Probation Confirmation','','/lifecycle/probation/postings'],
  ['Employee Lifecycle','Probation Confirmation','Configuration','/lifecycle/probation/settings'],
  ['Employee Lifecycle','Probation Confirmation','Configuration','/lifecycle/probation/forms'],
  ['Employee Lifecycle','Probation Confirmation','Configuration','/lifecycle/probation/intake'],
  ['Employee Lifecycle','Contract Management','','/lifecycle/contracts'],
  ['Employee Lifecycle','Contract Management','','/lifecycle/contracts/postings'],
  ['Employee Lifecycle','Contract Management','Configuration','/lifecycle/contracts/intake'],
  ['Employee Lifecycle','Contract Management','Configuration','/lifecycle/contracts/settings'],
 ],
 employee:[],
};

/** Module triggers in the Ops rail, in order: before (recorded at af1634bd7f) and after. */
const MODULES_BEFORE:Record<Viewer,readonly string[]>={
 probationConfigurer:['My Action Centre','Leave','Probation Confirmation','HR Automation'],
 contractsOnly:['My Action Centre','Leave','Contract Management','HR Automation'],
 onOffAdmin:['My Action Centre','People','On/Off Boarding','Leave','HR Automation','System Configuration'],
 fullAdmin:['My Action Centre','People','On/Off Boarding','Leave','Attendance','Claims','Payroll','Probation Confirmation','Contract Management','HR Automation','System Configuration'],
 employee:['My Action Centre','Leave','Attendance','Payroll'],
};
// Board 773bab8f added the Support Tickets main menu after that recording; it shows for the two viewers whose rail expresses
// no module opinion (enabledModules null), so it is the one label the BEFORE/AFTER comparison below sets aside.
const MODULES_AFTER:Record<Viewer,readonly string[]>={
 probationConfigurer:['My Action Centre','On/Off Boarding','Leave','Employee Lifecycle'],
 contractsOnly:['My Action Centre','On/Off Boarding','Leave','Employee Lifecycle'],
 onOffAdmin:['My Action Centre','People','On/Off Boarding','Leave','System Configuration'],
 fullAdmin:['My Action Centre','Support Tickets','People','On/Off Boarding','Leave','Attendance','Claims','Payroll','Employee Lifecycle','System Configuration'],
 employee:['My Action Centre','Support Tickets','Leave','Attendance','Payroll'],
};
const MOVED_PARENT:Record<string,string>={
 'Probation Confirmation':'Employee Lifecycle','Contract Management':'Employee Lifecycle','HR Automation':'On/Off Boarding',
};

/** Opens every module of the classic rail and reads what a person can click, with its module, submenu and caption. */
function readMenu(viewer:Viewer){
 render(<NextIntlClientProvider locale="en" messages={messages}><Sidebar {...VIEWERS[viewer]} defaultCollapsed={false}/></NextIntlClientProvider>);
 const aside=document.querySelector('aside')!;
 const hrefs=[...aside.querySelectorAll('a[data-shell-destination]')].map(link=>link.getAttribute('href')!);
 const modules:string[]=[],rows:Row[]=[];
 for(const trigger of [...aside.querySelectorAll<HTMLButtonElement>('button[aria-controls^="nav-flyout-"]')]){
  const label=trigger.textContent!.trim();modules.push(label);
  fireEvent.click(trigger);
  const nav=screen.getByRole('navigation',{name:label});
  for(const link of nav.querySelectorAll('a[href]')){
   const box=link.parentElement!,href=link.getAttribute('href')!;
   const submenu=box.id?nav.querySelector(`button[aria-controls="${box.id}"]`)?.textContent?.trim()??'':'';
   let caption='';for(let node=link.previousElementSibling;node;node=node.previousElementSibling)if(node.tagName==='P'||node.tagName==='H3'){caption=node.textContent!.trim();break;}
   hrefs.push(href);
   if(href.startsWith('/lifecycle')||href.startsWith('/automation'))rows.push([label,submenu,caption,href]);
  }
  fireEvent.click(trigger);
 }
 return {hrefs,modules,rows};
}
const sorted=(values:Iterable<string>)=>[...values].sort();

describe.each(Object.keys(VIEWERS) as Viewer[])('%s',viewer=>{
 it('sees exactly the destinations it saw before the move, each once; only the moved rows change parent',()=>{
  const menu=readMenu(viewer);
  // No duplicate entry anywhere in the menu.
  expect(menu.hrefs.length).toBeGreaterThan(0);
  expect(new Set(menu.hrefs).size).toBe(menu.hrefs.length);
  // The menu shows exactly the viewer's already-authorized Ops/shared/system destinations: nothing added or dropped.
  const authorized=resolveShellNavigation(VIEWERS[viewer]).destinations.filter(row=>navigationPlacement(row.href)?.area!=='strata');
  expect(sorted(menu.hrefs)).toEqual(sorted(new Set(authorized.map(row=>row.navigationHref??row.href))));
  // The moved family: same set of addresses as before, in their new places.
  expect(menu.rows).toEqual(AFTER[viewer]);
  expect(sorted(AFTER[viewer].map(row=>row[3]))).toEqual(sorted(BEFORE[viewer].map(row=>row[3])));
  for(const [module,,,href] of BEFORE[viewer]){
   const now=AFTER[viewer].find(row=>row[3]===href)!;
   expect(now[0],href).toBe(MOVED_PARENT[module]??module);
  }
  expect(menu.modules).toEqual(MODULES_AFTER[viewer]);
  // Only the three retired entries left the module list, and Employee Lifecycle appears only for a viewer who had one.
  const retired=Object.keys(MOVED_PARENT);
  expect(MODULES_AFTER[viewer].filter(label=>!['Employee Lifecycle','On/Off Boarding','Support Tickets'].includes(label)))
   .toEqual(MODULES_BEFORE[viewer].filter(label=>!retired.includes(label)&&label!=='On/Off Boarding'));
  expect(MODULES_AFTER[viewer].includes('Employee Lifecycle')).toBe(MODULES_BEFORE[viewer].some(label=>label==='Probation Confirmation'||label==='Contract Management'));
 });
});

it.each(['monolith','atelier'] as const)('renders the same Employee Lifecycle and On/Off Boarding Configuration structure in %s',theme=>{
 document.documentElement.setAttribute('data-ui-theme',theme);
 render(<UiThemeProvider theme={theme}><NextIntlClientProvider locale="en" messages={messages}><Sidebar {...VIEWERS.fullAdmin} defaultCollapsed={false}/></NextIntlClientProvider></UiThemeProvider>);
 const open=(label:string)=>{const trigger=screen.getByRole('button',{name:label});if(trigger.getAttribute('aria-expanded')!=='true')fireEvent.click(trigger);return screen.getByRole('navigation',{name:label});};
 const lifecycle=open(messages.nav.moduleEmployeeLifecycle);
 expect(within(lifecycle).getAllByRole('button').map(button=>button.textContent?.trim())).toEqual([messages.nav.probationConfirmation,messages.nav.contractManagement]);
 expect(within(lifecycle).getAllByText(messages.nav.sectionConfiguration)).toHaveLength(2);
 expect(within(lifecycle).getAllByRole('link').map(link=>link.getAttribute('href'))).toEqual(AFTER.fullAdmin.filter(row=>row[0]==='Employee Lifecycle').map(row=>row[3]));
 // The retired entries are no module of their own: HR Automation is only a caption, the other two only submenus.
 expect(screen.queryAllByRole('button',{name:messages.nav.moduleHrAutomation})).toHaveLength(0);
 for(const label of [messages.nav.probationConfirmation,messages.nav.contractManagement])
  expect(screen.getAllByRole('button',{name:label}).map(button=>lifecycle.contains(button))).toEqual([true]);
 const onboarding=open(messages.nav.moduleOnboarding);
 const configuration=within(onboarding).getByRole('button',{name:messages.nav.sectionConfiguration});
 const configurationLinks=within(document.getElementById(configuration.getAttribute('aria-controls')!)!);
 expect(configurationLinks.getByText(messages.nav.moduleHrAutomation).closest('a,button')).toBeNull();
 expect(configurationLinks.getAllByRole('link').map(link=>link.getAttribute('href'))).toEqual(['/automation/workflows','/automation/templates','/automation/groups','/lifecycle/v9?view=settings']);
});

it.each([
 ['/automation/workflows','module=probation',messages.nav.moduleOnboarding,'/automation/workflows'],
 ['/automation/templates/fictional','',messages.nav.moduleOnboarding,'/automation/templates'],
 ['/lifecycle/v9','view=settings',messages.nav.moduleOnboarding,'/lifecycle/v9?view=settings'],
 ['/lifecycle/probation/fictional-case','',messages.nav.moduleEmployeeLifecycle,'/lifecycle/probation'],
 ['/lifecycle/probation/settings','',messages.nav.moduleEmployeeLifecycle,'/lifecycle/probation/settings'],
 ['/lifecycle/contracts/fictional-case','',messages.nav.moduleEmployeeLifecycle,'/lifecycle/contracts'],
] as const)('opens a saved address %s?%s under its new parent with its own row current',(path,search,module,current)=>{
 route.path=path;route.search=search;
 document.documentElement.setAttribute('data-ui-theme','monolith');
 render(<UiThemeProvider theme="monolith"><NextIntlClientProvider locale="en" messages={messages}><Sidebar {...VIEWERS.fullAdmin} defaultCollapsed={false}/></NextIntlClientProvider></UiThemeProvider>);
 // Monolith opens the module that owns the current page; exactly one row in the menu reads as the current page.
 const nav=screen.getByRole('navigation',{name:module});
 expect(screen.getByRole('button',{name:module})).toHaveAttribute('aria-expanded','true');
 const currentRows=[...document.querySelectorAll('a[aria-current="page"]')];
 expect(currentRows.map(link=>link.getAttribute('href'))).toEqual([current]);
 expect(nav.contains(currentRows[0])).toBe(true);
});

import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import {enWithAiCentre as messages} from './helpers/ai-centre-messages';
import {UiThemeProvider} from '../components/ui-theme-context';
import type {UiTheme} from '../lib/ui-theme';
import {v9Defaults} from '../lib/lifecycle-v9-defaults';
vi.mock('next/navigation',()=>({usePathname:()=>'/lifecycle/v9',useSearchParams:()=>new URLSearchParams(),useRouter:()=>({refresh:vi.fn(),push:vi.fn()})}));
vi.mock('../lib/session',()=>({getSession:vi.fn()}));
vi.mock('../core/entitlements',()=>({isModuleEnabled:vi.fn()}));
vi.mock('../components/user-menu',()=>({UserMenu:()=>null}));
vi.mock('../app/lifecycle/v9/actions',()=>({readV9PersonnelPreview:vi.fn().mockResolvedValue({ok:true,values:{}}),readV9Email:vi.fn(),readV9UpdatedEmail:vi.fn(),readV9Workflow:vi.fn(),readV9Case:vi.fn(),commandV9:vi.fn(),createV9Offboarding:vi.fn(),saveV9Config:vi.fn(),setupV9:vi.fn()}));
import {Sidebar} from '../components/sidebar';
import {V9Workspace} from '../app/lifecycle/v9/workspace';
const permissions={onboarding:true,offboarding:true,administration:true};
afterEach(()=>{cleanup();document.documentElement.removeAttribute('data-ui-theme');});
function sidebar(theme:UiTheme='classic', allowed:typeof permissions & {records?:boolean}=permissions){
 document.documentElement.setAttribute('data-ui-theme',theme);
 render(<UiThemeProvider theme={theme}><NextIntlClientProvider locale="en" messages={messages}><Sidebar isAdmin onboardingAccess onboardingV9Access onboardingV9Navigation={allowed} onboardingMaster defaultCollapsed={false} enabledModules={['lifecycle']}/></NextIntlClientProvider></UiThemeProvider>);
 const trigger=screen.getByRole('button',{name:'On/Off Boarding'});
 if(trigger.getAttribute('aria-expanded')!=='true')fireEvent.click(trigger);
 return screen.getByRole('navigation',{name:'On/Off Boarding'});
}
// Board 4c00b112: HR Automation moved into On/Off Boarding as its Configuration submenu, after the existing entries.
const CONFIGURATION_LINKS=[['Workflows','/automation/workflows'],['Templates','/automation/templates'],['Assignment groups','/automation/groups'],
 ['Onboarding & Offboarding Settings','/lifecycle/v9?view=settings']];
it.each(['classic','monolith','atelier'] as const)('renders the requested three-level hierarchy in the existing %s sidebar',theme=>{
 const menu=sidebar(theme), nav=within(menu);
 expect(nav.getAllByRole('button').map(button=>button.textContent?.trim())).toEqual(['Onboarding','Offboarding',messages.nav.sectionConfiguration]);
 expect(nav.getAllByRole('link').map(link=>[link.textContent?.trim(),link.getAttribute('href')])).toEqual([
  ['New Joiners','/lifecycle/v9'],['Checklist Management','/lifecycle/v9?view=onbChecklists'],
  ['Leavers','/lifecycle/v9?view=leavers'],['Offboarding checklists','/lifecycle/v9?view=offChecklists'],
  ['Module Access','/lifecycle/v9?view=access'],...CONFIGURATION_LINKS,
 ]);
 for(const label of ['Onboarding & IT','My onboarding & offboarding','Requisitions','All requisitions'])expect(nav.queryByText(label)).not.toBeInTheDocument();
 const onboarding=nav.getByRole('button',{name:'Onboarding'});fireEvent.click(onboarding);
 expect(onboarding).toHaveAttribute('aria-expanded','false');expect(nav.queryByRole('link',{name:'Checklist Management'})).not.toBeInTheDocument();
 expect(nav.getByRole('link',{name:'Leavers'})).toBeVisible();fireEvent.click(onboarding);expect(nav.getByRole('link',{name:'Checklist Management'})).toBeVisible();
});
it.each(['classic','monolith','atelier'] as const)('shows one Configuration destination per shared builder under On/Off Boarding › Configuration › HR Automation in the %s sidebar',theme=>{
 const menu=sidebar(theme);
 // The approved merge has one shared destination per builder, plus native-authorized On/Off Boarding settings.
 expect(screen.queryByRole('button',{name:messages.nav.moduleHrAutomation})).not.toBeInTheDocument();
 const trigger=within(menu).getByRole('button',{name:messages.nav.sectionConfiguration});
 expect(trigger).toHaveAttribute('aria-expanded','true');
 const configuration=document.getElementById(trigger.getAttribute('aria-controls')!)!;
 expect(within(configuration).getAllByRole('link').map(link=>[link.textContent?.trim(),link.getAttribute('href')])).toEqual(CONFIGURATION_LINKS);
 // One HR Automation caption, above the first builder; it is a caption, not a link or a control.
 const captions=within(configuration).getAllByText(messages.nav.moduleHrAutomation);
 expect(captions).toHaveLength(1);expect(captions[0].closest('a,button')).toBeNull();
 expect(captions[0].compareDocumentPosition(within(configuration).getByRole('link',{name:'Workflows'}))&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
it('keeps an offboarding-only reader out of onboarding and configuration navigation',()=>{
 const nav=within(sidebar('classic',{onboarding:false,offboarding:true,administration:false}));
 expect(nav.getAllByRole('button').map(button=>button.textContent?.trim())).toEqual(['Offboarding']);
 expect(nav.getAllByRole('link').map(link=>link.textContent?.trim())).toEqual(['Leavers','Offboarding checklists']);
 expect(screen.queryByRole('button',{name:messages.nav.moduleHrAutomation})).not.toBeInTheDocument();
 expect(nav.queryByRole('button',{name:messages.nav.sectionConfiguration})).not.toBeInTheDocument();
});
it('does not advertise lifecycle navigation without its module entitlement',()=>{
 render(<NextIntlClientProvider locale="en" messages={messages}><Sidebar isAdmin onboardingV9Access onboardingV9Navigation={permissions} defaultCollapsed={false} enabledModules={[]}/></NextIntlClientProvider>);
 // The shared builders were never entitlement-gated (each page checks access) and were offered here before board
 // 4c00b112 as the HR Automation module. They keep that visibility in their new place: On/Off Boarding then holds
 // only Configuration › HR Automation, and no entitlement-gated On/Off Boarding page appears.
 const trigger=screen.getByRole('button',{name:'On/Off Boarding'});if(trigger.getAttribute('aria-expanded')!=='true')fireEvent.click(trigger);
 const nav=within(screen.getByRole('navigation',{name:'On/Off Boarding'}));
 expect(nav.getAllByRole('button').map(button=>button.textContent?.trim())).toEqual([messages.nav.sectionConfiguration]);
 expect(nav.getAllByRole('link').map(link=>link.getAttribute('href'))).toEqual(['/automation/workflows','/automation/templates','/automation/groups']);
});
function workspace(view:'templates'|'onbChecklists'|'leavers'|'tasks'|'records', access=permissions){
 return <NextIntlClientProvider locale="en" messages={messages}><V9Workspace navigation="global" initialView={view} viewer={{name:'Fictional HR',employeeCode:null,employed:false}} initial={{config:v9Defaults(),cases:[],actor:{id:'fictional-hr',name:'Fictional HR'},canConfigure:true,personnelWritableKeys:[],permissions:access,options:{users:[],companies:[],employees:[],labels:{},leaveTypes:[]}}}/></NextIntlClientProvider>;
}
it('opens the requested V9 screen without a second sidebar and follows a changed deep link',()=>{
 const view=render(workspace('templates'));
 expect(screen.getByRole('heading',{name:'Templates',level:1})).toBeVisible();
 expect(screen.queryByRole('navigation',{name:'Onboarding and offboarding'})).not.toBeInTheDocument();
 expect(screen.queryByText('Kingdee AI HR')).not.toBeInTheDocument();
 view.rerender(workspace('onbChecklists'));expect(screen.getByRole('heading',{name:'Checklist Management',level:1})).toBeVisible();
});
it('does not select a forbidden configuration view from its URL',()=>{
 render(workspace('templates',{onboarding:false,offboarding:true,administration:false}));
 expect(screen.getByRole('heading',{name:'Leavers',level:1})).toBeVisible();
 expect(screen.queryByRole('heading',{name:'Templates',level:1})).not.toBeInTheDocument();
});

it.each([['tasks','Tasks'],['records','Request records']] as const)('retains the shared %s queue as a deep-link destination',(view,title)=>{render(workspace(view));expect(screen.getByRole('heading',{name:title,level:1})).toBeVisible();});

it('keeps Tasks and Request Records reachable through the shared Inbox, outside the exact module hierarchy',()=>{
 sidebar('classic',{...permissions,records:true});
 fireEvent.click(screen.getByRole('button',{name:messages.nav.inbox}));
 const inbox=within(screen.getByRole('navigation',{name:messages.nav.inbox}));
 expect(inbox.getByRole('link',{name:'Tasks'})).toHaveAttribute('href','/lifecycle/v9?view=tasks');
 expect(inbox.getByRole('link',{name:'Request Records'})).toHaveAttribute('href','/lifecycle/v9?view=records');
});

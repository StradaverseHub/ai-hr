/** Render the real tab owners; declaration inventory alone cannot prove their wiring. */
import {expect,it,vi} from 'vitest';
import {render} from '@testing-library/react';
import {createTranslator} from 'next-intl';
import {messagesForLocale} from '../i18n/catalogs';
import {HolidayTabs} from '../components/holiday-tabs';
import {StatutoryTabs} from '../components/statutory-tabs';
import {SystemLabelsTabs} from '../components/system-labels-tabs';
import {ClaimsTabs} from '../components/claims-tabs';
import {AttendanceTabs} from '../components/attendance-tabs';

const current=vi.hoisted(()=>({locale:'en' as 'en'|'ms'|'zh'|'ta'|'th'|'vi'}));
vi.mock('next-intl/server',()=>({
 getTranslations:async(namespace:string)=>createTranslator({locale:current.locale,messages:await messagesForLocale(current.locale),namespace:namespace as never,onError:error=>{throw error;}}),
}));
vi.mock('next/navigation',()=>({useSearchParams:()=>new URLSearchParams()}));

const locales=['en','ms','zh','ta','th','vi'] as const;
type Expected=readonly (readonly [id:string,href:string,labelKey:string])[];
it.each(locales)('preserves actual tab order, addresses, labels and active destination in %s',async locale=>{
 current.locale=locale;const messages=await messagesForLocale(locale);
 function label(namespace:string,key:string){
  let dictionary:unknown=messages;
  for(const part of [...namespace.split('.'),key]){
   expect(dictionary).toBeTypeOf('object');dictionary=(dictionary as Record<string,unknown>)[part];
  }
  expect(dictionary).toBeTypeOf('string');return dictionary;
 }
 const check=(container:HTMLElement,expected:Expected,namespace:string,activeHref:string)=>{
  const links=Array.from(container.querySelectorAll('a'));
  expect(links.map(link=>[link.getAttribute('data-navigation-destination'),link.getAttribute('href'),link.textContent])).toEqual(
   expected.map(([id,href,key])=>[id,href,label(namespace,key)]));
  expect(links.filter(link=>/(?:^|\s)border-primary(?:\/\d+)?(?:\s|$)/.test(link.className)).map(link=>link.getAttribute('href'))).toEqual([activeHref]);
 };
 const strips=[
  {node:await HolidayTabs({active:'groups'}),namespace:'admin.holidayTabs',active:'/admin/holidays/groups',expected:[
   ['submenu.holidays.holidays','/admin/holidays','holidays'],['submenu.holidays.groups','/admin/holidays/groups','groups'],
  ]},
  {node:await StatutoryTabs({active:'skbbk'}),namespace:'payroll.config',active:'/payroll/configuration/skbbk',expected:[
   ['submenu.statutory.overview','/payroll/configuration','tabOverview'],['submenu.statutory.epf','/payroll/configuration/epf','body_epf'],
   ['submenu.statutory.socso','/payroll/configuration/socso','body_socso'],['submenu.statutory.skbbk','/payroll/configuration/skbbk','body_skbbk'],
   ['submenu.statutory.eis','/payroll/configuration/eis','body_eis'],['submenu.statutory.pcb','/payroll/configuration/pcb','body_pcb'],
   ['submenu.statutory.hrdf','/payroll/configuration/hrdf','body_hrdf'],
   ['submenu.statutory.ot','/payroll/configuration/ot','body_ot'],
  ]},
  {node:await SystemLabelsTabs({active:'profile-options'}),namespace:'admin.systemLabelsTabs',active:'/admin/settings/system-labels/profile-options',expected:[
   ['submenu.systemLabels.organisation','/admin/settings/system-labels','organisation'],['submenu.systemLabels.profileOptions','/admin/settings/system-labels/profile-options','profileOptions'],
  ]},
  {node:await ClaimsTabs({active:'limits'}),namespace:'admin.claimsTabs',active:'/admin/claims/limits',expected:[
   ['submenu.claims.types','/admin/claims','types'],['submenu.claims.limits','/admin/claims/limits','limits'],
   ['submenu.claims.mileage','/admin/claims/mileage','mileage'],['submenu.claims.reimbursements','/admin/claims/reimbursements','reimbursements'],
  ]},
  {node:await AttendanceTabs({active:'daily'}),namespace:'attendance.tabs',active:'/attendance/daily',expected:[
   ['submenu.attendance.overview','/attendance','overview'],['submenu.attendance.daily','/attendance/daily','daily'],
   ['submenu.attendance.individual','/attendance/individual','individual'],
  ]},
 ] as const;
 for(const strip of strips){const view=render(strip.node);check(view.container,strip.expected,strip.namespace,strip.active);view.unmount();}
});

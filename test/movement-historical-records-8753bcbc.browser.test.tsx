/**
 * Board 8753bcbc — the four screens of historical records in a real engine (jsdom computes no layout), on a desktop and a
 * phone, in all six languages: 1 the question on the Movement import, 2 the check, 3 the Employment History line and 4 the
 * View panel. Nothing slides sideways, and answering the question or ticking an employee moves nothing on the page.
 * The Employment History line and the View card stand in the markup of app/admin/personnel/[employmentId]/page.tsx, which
 * needs a database; test/movement-historical-pages-8753bcbc.test.ts draws that page itself. Fictional data only.
 */
import type {ReactNode} from 'react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {page} from 'vitest/browser';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {createTranslator,NextIntlClientProvider} from 'next-intl';

vi.mock('next/navigation',()=>({useRouter:()=>({push:vi.fn(),replace:vi.fn(),refresh:vi.fn()}),usePathname:()=>'/admin/personnel/import',useSearchParams:()=>new URLSearchParams()}));

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import {MovementImport} from '../app/admin/personnel/import/movement-import';
import {HistoricalRecordBadge,HistoricalRecordPanel} from '../app/admin/personnel/[employmentId]/movement-historical-record';
import {MovementHistoryActions,type MovementActionLabels} from '../app/admin/personnel/[employmentId]/movement-history-actions';
import {formatDmy} from '../lib/date-display';
import {historicalPreview} from './helpers/movement-historical-screen-fixture';

const CATALOGUES={en,ms,ta,th,vi:vi_,zh} as const;
type Locale=keyof typeof CATALOGUES;
const LOCALES=Object.keys(CATALOGUES) as Locale[],WIDTHS=[375,1360] as const;
const response=(data:unknown)=>({ok:true,headers:new Headers({'content-type':'application/json'}),json:async()=>data});
beforeEach(()=>{vi.stubGlobal('fetch',async(url:string)=>response(/\/movement\/(?:jobs|checks)$/.test(url)?{jobs:[]}:{ok:true,attemptId:'attempt-1',previewHash:'hash-1',preview:historicalPreview}));});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

/** The page column with the shell's own side margins, as in test/staging-screen-layout-20261223.browser.test.tsx. */
async function mount(width:(typeof WIDTHS)[number],locale:Locale,node:ReactNode){
 await page.viewport(width,900);document.documentElement.setAttribute('data-ui-theme','atelier');document.body.style.margin='0';
 render(<NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale] as never}>
  <main data-testid="main" style={{boxSizing:'border-box',width:width===375?375:1112,padding:width===375?'0 16px':'0 32px',overflowX:'auto'}}>{node}</main></NextIntlClientProvider>);
 await act(async()=>{await document.fonts.ready;});
 return screen.getByTestId('main');
}
const fits=(main:HTMLElement,what:string)=>expect(main.scrollWidth,what).toBeLessThanOrEqual(main.clientWidth);
/** Where everything on the page stands, by element. */
const places=(main:HTMLElement)=>[...main.querySelectorAll<HTMLElement>('h2,legend,label,button,input,fieldset,a')].map(node=>{const box=node.getBoundingClientRect(),at=main.getBoundingClientRect();return[node.tagName,Math.round(box.left-at.left),Math.round(box.top-at.top),Math.round(box.width),Math.round(box.height)];});
async function capture(name:string,element:HTMLElement,width:number){
 await page.viewport(width,Math.max(900,Math.min(4000,Math.ceil(element.getBoundingClientRect().height)+40)));
 await page.screenshot({element,animations:'disabled',scale:'css',path:`../.vitest-attachments/movement-historical-${name}-${width}.png`});
}
const choice=(index:0|1)=>document.querySelectorAll<HTMLInputElement>('input[name="movement-import-purpose"]')[index];

describe.each(WIDTHS)('historical records at %i px',width=>{
 it.each(LOCALES)('1 · the question fits and answering it moves nothing (%s)',async locale=>{
  const main=await mount(width,locale,<MovementImport/>);fits(main,'the question');
  const before=places(main),info=screen.getByTestId('movement-historical-info'),replace=screen.getByTestId('movement-replace-option');
  expect(before.length).toBeGreaterThan(8);
  expect(getComputedStyle(info).visibility).toBe('hidden');expect(getComputedStyle(replace).visibility).toBe('visible');
  if(locale==='en')await capture('1-movements',main,width);
  fireEvent.click(choice(1));
  expect(choice(1).checked).toBe(true);expect(places(main)).toEqual(before);
  expect(getComputedStyle(info).visibility).toBe('visible');expect(getComputedStyle(replace).visibility).toBe('hidden');
  // The two boxes share one place, and neither spills out of it.
  for(const box of [info,replace])expect(box.scrollWidth,locale).toBeLessThanOrEqual(box.clientWidth+1);
  if(locale==='en')await capture('1-historical',main,width);
  fireEvent.click(choice(0));expect(places(main)).toEqual(before);
 });
 it.each(LOCALES)('2 · the check fits; ticking an employee or the confirmation keeps every control in its place (%s)',async locale=>{
  const main=await mount(width,locale,<MovementImport/>);
  fireEvent.click(choice(1));
  fireEvent.change(main.querySelector('input[type="file"]')!,{target:{files:[new File(['fictional bytes'],'old-system.xlsx')]}});
  const button=[...main.querySelectorAll('button')].find(node=>node.textContent===CATALOGUES[locale].people.import.movement.check)!;
  await act(async()=>{fireEvent.click(button);});
  const review=await waitFor(()=>screen.getByTestId('movement-historical-review'));
  fits(main,'the check');
  for(const button of review.querySelectorAll('[data-testid="movement-historical-employee"] button[aria-expanded="false"]'))fireEvent.click(button);
  expect(review.querySelectorAll('[data-row]').length).toBe(10);
  // The rows' table scrolls inside its own frame on a phone; the badges and the buttons do not break apart.
  for(const cell of review.querySelectorAll<HTMLElement>('[data-row] > td:nth-child(4) > *'))expect(cell.getClientRects().length).toBe(1);
  if(locale==='en')await capture('2-check',review,width);
  const top=()=>[...review.querySelectorAll<HTMLElement>('[data-testid="movement-historical-employee"] input,[data-testid="movement-historical-employee"] table')].map(node=>Math.round(node.getBoundingClientRect().top-review.getBoundingClientRect().top));
  const before=top();
  const boxes=[...review.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')],confirm=boxes.at(-1)!;
  fireEvent.click(confirm);expect(confirm.checked).toBe(true);expect(top()).toEqual(before);
  fireEvent.click(boxes[1]);expect(boxes[1].checked).toBe(false);expect(top()).toEqual(before);
  fits(main,'the check with an employee left out');
 });
 it.each(LOCALES)('3 and 4 · the Employment History line and the View panel fit (%s)',async locale=>{
  const messages=CATALOGUES[locale],words=createTranslator({locale,messages:messages as never}) as unknown as {(key:string):string;has(key:string):boolean},t=(key:string)=>words('people.detail.'+key);
  const named={view:t('movement.view'),edit:t('movement.edit'),delete:t('movement.delete'),deleteTitle:t('movement.deleteTitle'),deleteDescription:t('movement.historicalRecord.deleteDescription'),keepEvent:t('movement.keepEvent'),reason:t('movement.correctionReasonLabel')} as MovementActionLabels;
  const heads=['eventType','effectiveDate','company','division','department','jobTitle','basic','action'];
  const main=await mount(width,locale,<div className="space-y-6">
   <div className="overflow-x-auto" data-testid="history"><table className="w-full min-w-[860px] text-sm"><thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground"><tr>{heads.map(key=><th key={key} className="px-4 py-2 font-medium">{t('movement.columns.'+key)}</th>)}</tr></thead>
    <tbody className="divide-y divide-border">{[['promotion','2024-07-01'],['termination','2025-01-31']].map(([kind,date],index)=><tr key={kind}>
     <td className="px-4 py-2.5 font-medium text-foreground"><span>{t('movement.eventType.'+kind)}</span><span className="ml-2"><HistoricalRecordBadge t={t}/></span><span className="mt-1 block text-xs font-normal text-muted-foreground">{t('movement.historicalRecord.changedNothing')}</span></td>
     <td className="px-4 py-2.5 font-mono text-xs">{formatDmy(date)}</td>{heads.slice(2,7).map(key=><td key={key} className="px-4 py-2.5 text-muted-foreground">—</td>)}
     <td className="px-4 py-2.5"><MovementHistoryActions employmentId="employment-1" row={{id:'record-'+index,kind,status:'applied',canEdit:false,canReverse:true,payrollLocked:false,payrollWarning:false,historicalImport:{attemptId:'attempt-1',row:index+2}}} eventLabel={kind} canCorrect canDelete labels={named} reverseAction={async()=>{}}/></td></tr>)}</tbody></table></div>
   <section className="overflow-hidden rounded-xl border border-border bg-card" data-testid="view"><HistoricalRecordPanel t={t} formatDate={value=>formatDmy(value)} resolve={(key,fallback)=>words.has(key)?words(key):fallback}
    record={{attemptId:'attempt-1',row:2,fileName:'old-system-movements.xlsx',payHidden:locale!=='en',pay:locale==='en'?[{column:'basicSalary',value:'3200.00'}]:null,given:[{column:'departmentId',value:'Logistics - North and the long name an old system gave to one department'},{column:'orgBranch',value:'W'.repeat(120)},{column:'lastWorkingDate',value:'2025-01-31'}]}}/></section></div>);
  fits(main,'the page');
  const view=screen.getByTestId('view'),history=screen.getByTestId('history');
  // A long word breaks inside the card; it never pushes the card wider.
  expect(view.scrollWidth).toBeLessThanOrEqual(view.clientWidth);
  for(const badge of history.querySelectorAll<HTMLElement>('[data-testid="historical-record-badge"]')){expect(badge.getClientRects().length,'the badge stays on one line').toBe(1);expect(badge.getBoundingClientRect().height).toBeLessThan(32);}
  if(locale==='en'){await capture('3-history',history,width);await capture('4-view',view,width);}
 });
});

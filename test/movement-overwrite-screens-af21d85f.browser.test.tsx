/**
 * Board af21d85f — the "Overwrite All Existing Movement Records" screens in a real engine (jsdom computes no layout), at the
 * plan's two widths and in all six languages: 1 the option, 2 the check, 3 the confirmation below the list. Nothing slides
 * sideways, and ticking the option, ticking an employee, opening the confirmation, typing REPLACE and saving move no field
 * and no button that is already there: difference 0 px. Fictional data only.
 */
import type {ReactNode} from 'react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {page} from 'vitest/browser';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';

vi.mock('next/navigation',()=>({useRouter:()=>({push:vi.fn(),replace:vi.fn(),refresh:vi.fn()}),usePathname:()=>'/admin/personnel/import',useSearchParams:()=>new URLSearchParams()}));

import '../app/globals.css';
import '../app/atelier.css';
import '../app/action-feedback.css';
import '../app/atelier-action-feedback.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import {MovementImport} from '../app/admin/personnel/import/movement-import';
import {overwritePreview,overwriteResult} from './helpers/movement-overwrite-screen-fixture';

const CATALOGUES={en,ms,ta,th,vi:vi_,zh} as const;
type Locale=keyof typeof CATALOGUES;
const LOCALES=Object.keys(CATALOGUES) as Locale[],WIDTHS=[375,1280] as const;
const response=(data:unknown)=>({ok:true,headers:new Headers({'content-type':'application/json'}),json:async()=>data});
/** The check and the save answer only when the test lets them, so the page is measured while it is busy. */
let release:()=>void=()=>{};
beforeEach(()=>{vi.stubGlobal('fetch',async(url:string,init?:RequestInit)=>{
 if(/\/movement\/(?:jobs|checks)$/.test(url))return response({jobs:[]});
 await new Promise<void>(resolve=>{release=resolve;});
 return response((init?.body as FormData).get('operation')==='apply'?{ok:true,result:overwriteResult}:{ok:true,attemptId:'attempt-1',previewHash:'hash-1',preview:overwritePreview});});});
afterEach(()=>{release();cleanup();vi.unstubAllGlobals();});

/** The page column with the shell's own side margins, as in test/movement-historical-records-8753bcbc.browser.test.tsx. */
async function mount(width:(typeof WIDTHS)[number],locale:Locale,node:ReactNode){
 await page.viewport(width,900);document.documentElement.setAttribute('data-ui-theme','atelier');document.body.style.margin='0';
 render(<NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale] as never}>
  <main data-testid="main" style={{boxSizing:'border-box',width:width===375?375:1032,padding:width===375?'0 16px':'0 32px',overflowX:'auto'}}>{node}</main></NextIntlClientProvider>);
 await act(async()=>{await document.fonts.ready;});
 return screen.getByTestId('main');
}
const fits=(main:HTMLElement,what:string)=>expect(main.scrollWidth,what).toBeLessThanOrEqual(main.clientWidth);
type Place=[string,number,number,number,number];
/** Where every field, button and heading stands (outside the confirmation, which is measured on its own). */
const places=(root:HTMLElement,skip?:HTMLElement|null)=>[...root.querySelectorAll<HTMLElement>('h2,h3,h4,legend,label,button,input,fieldset,table,summary,a,[data-ui-badge]')].filter(node=>!skip?.contains(node)).map((node):Place=>{const box=node.getBoundingClientRect(),at=root.getBoundingClientRect();return[node.tagName,box.left-at.left,box.top-at.top,box.width,box.height];});
/** 0 px: every element that was there stands where it stood, with the size it had. */
function unmoved(before:Place[],after:Place[],what:string){
 expect(after.length,what).toBe(before.length);
 before.forEach((place,index)=>{expect(after[index][0],what).toBe(place[0]);for(let side=1;side<5;side++)expect(Math.abs((after[index][side] as number)-(place[side] as number)),`${what}: ${place[0]} ${index}`).toBeLessThan(0.5);});
}
/** The same for distances: engines keep fractions of a pixel, and round them differently after a scroll. */
const held=(before:readonly number[],after:readonly number[])=>{expect(after.length).toBe(before.length);before.forEach((top,index)=>expect(Math.abs(after[index]-top),`employee ${index}`).toBeLessThan(0.5));};
async function capture(name:string,element:HTMLElement,width:number){
 await page.viewport(width,Math.max(900,Math.min(6000,Math.ceil(element.getBoundingClientRect().height)+40)));
 await page.screenshot({element,animations:'disabled',scale:'css',path:`../.vitest-attachments/movement-overwrite-${name}-${width}.png`});
 await page.viewport(width,900);
}

describe.each(WIDTHS)('overwriting all existing movement records at %i px',width=>{
 it.each(LOCALES)('1 · ticking the option moves nothing (%s)',async locale=>{
  const main=await mount(width,locale,<MovementImport/>);fits(main,'the page');
  const cell=screen.getByTestId('movement-replace-option'),box=cell.querySelector('input')!,before=places(main);
  expect(before.length).toBeGreaterThan(8);expect(cell.scrollWidth).toBeLessThanOrEqual(cell.clientWidth+1);
  expect(cell.textContent).toContain(CATALOGUES[locale].people.import.movement.replace.option);
  fireEvent.click(box);expect(box.checked).toBe(true);unmoved(before,places(main),'the option ticked');
  if(locale==='en')await capture('1-option',main,width);
 });
 it.each(LOCALES)('2 and 3 · the check and the confirmation fit, and hold still (%s)',async locale=>{
  const words=CATALOGUES[locale].people.import.movement,main=await mount(width,locale,<MovementImport/>);
  fireEvent.click(screen.getByTestId('movement-replace-option').querySelector('input')!);
  // Choosing the file and checking it: the form keeps every control where it was, with the size it had.
  const form=main.querySelector<HTMLElement>('section > *')!,empty=places(form);expect(empty.length).toBeGreaterThan(8);
  fireEvent.change(main.querySelector('input[type="file"]')!,{target:{files:[new File(['fictional bytes'],'complete-movement-history-of-every-employee-'.repeat(4)+'.xlsx')]}});
  unmoved(empty,places(form),'a file chosen');
  const check=[...main.querySelectorAll('button')].find(node=>node.textContent===words.check)!;
  await act(async()=>{fireEvent.click(check);});
  expect(check.getAttribute('aria-busy')).toBe('true');unmoved(empty,places(form),'checking the file');
  await act(async()=>{release();});
  // The list is complete before anything is measured.
  const review=await waitFor(()=>screen.getByTestId('movement-overwrite-review'));unmoved(empty,places(form),'the check shown');
  const cards=await waitFor(()=>{const all=within(review).getAllByTestId('movement-overwrite-employee');expect(all).toHaveLength(overwritePreview.employees.length);return all;});
  await act(async()=>{await document.fonts.ready;});
  fits(main,'the check');
  for(const badge of review.querySelectorAll<HTMLElement>('[data-ui-badge]'))expect(badge.scrollWidth,`${locale} ${badge.textContent}`).toBeLessThanOrEqual(badge.clientWidth+1);
  if(locale==='en')await capture('2-check',review,width);
  const deciding=cards[1].querySelector<HTMLInputElement>('input[type="checkbox"]')!,listed=places(review);
  expect(deciding.checked).toBe(false);
  // Ticking the employee whose pay would change, and unticking it again.
  fireEvent.click(deciding);expect(deciding.checked).toBe(true);unmoved(listed,places(review),'an employee ticked');
  // The confirmation opens below the list: every employee stays where it was.
  const above=cards.map(card=>places(card)),tops=()=>cards.map(card=>card.getBoundingClientRect().top-review.getBoundingClientRect().top),before=tops();
  fireEvent.click([...review.querySelectorAll('button')].find(node=>node.textContent===words.replace.review)!);
  const dialog=screen.getByTestId('movement-replace-dialog');
  held(before,tops());cards.forEach((card,index)=>unmoved(above[index],places(card),'the confirmation open'));
  expect(dialog.getBoundingClientRect().top).toBeGreaterThanOrEqual(cards.at(-1)!.getBoundingClientRect().bottom);
  fits(main,'the confirmation');expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth+1);
  // Typing the word, the closed-payroll box and saving: the confirmation keeps its size and every control its place.
  const inside=places(dialog),size=dialog.getBoundingClientRect(),word=dialog.querySelector<HTMLInputElement>('input:not([type="checkbox"])')!,save=[...dialog.querySelectorAll('button')].at(-1)!;
  expect(save.disabled).toBe(true);
  fireEvent.change(word,{target:{value:'REPLACE'}});unmoved(inside,places(dialog),'REPLACE typed');
  fireEvent.click(dialog.querySelector('input[type="checkbox"]')!);unmoved(inside,places(dialog),'closed payroll confirmed');
  expect(save.disabled).toBe(false);
  if(locale==='en')await capture('3-confirm',dialog,width);
  await act(async()=>{fireEvent.click(save);});
  expect(save.getAttribute('aria-busy')).toBe('true');
  unmoved(inside,places(dialog),'saving');held([size.height],[dialog.getBoundingClientRect().height]);held(before,tops());
  await act(async()=>{release();});
  await waitFor(()=>expect(within(screen.getByTestId('movement-overwrite-review')).getAllByTestId('movement-overwrite-employee')[0].getAttribute('data-state')).toBe('replaced'));
  fits(main,'the result');
 });
});

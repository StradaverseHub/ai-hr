import fs from 'node:fs';
import {renderToStaticMarkup} from 'react-dom/server';
import {createElement,type ComponentProps,type ReactNode} from 'react';
import {createTranslator,NextIntlClientProvider} from 'next-intl';
import {describe,it,expect,vi} from 'vitest';
const state=vi.hoisted(()=>({locale:'en',get:vi.fn()}));
vi.mock('../lib/authz',()=>({requireAdmin:async()=>({tenantId:'synthetic'})}));
vi.mock('../localization/registry',()=>({packFor:()=>({statutory:{getTaxSelection:state.get}})}));
vi.mock('../app/admin/personnel/[employmentId]/tax-selection-actions',()=>({savePayrollTaxSelectionAction:async()=>{}}));
vi.mock('next/navigation',()=>({notFound:()=>{throw new Error('NOT_FOUND');}}));
vi.mock('next-intl/server',()=>({getTranslations:async(namespace:string)=>createTranslator({locale:state.locale,namespace,messages:JSON.parse(fs.readFileSync(`messages/${state.locale}.json`,'utf8'))})}));
import Page from '../app/payroll/[batchId]/tax-configuration/[employmentId]/page';
import {useActiveTaxResidencyRows} from '../components/tax-residency-field';
const batchId='11111111-1111-4111-8111-111111111111';
const employmentId='22222222-2222-4222-8222-222222222222';
// ADR 0183 — the Income Tax Resident control is a client component (it shows the custom PCB number box beside the
// choice), so the page renders inside the app's translation provider here, as it does under the root layout.
const render=async(page:Promise<ReactNode>)=>{
 const props:ComponentProps<typeof NextIntlClientProvider>={locale:state.locale,messages:JSON.parse(fs.readFileSync(`messages/${state.locale}.json`,'utf8')),children:await page};
 return renderToStaticMarkup(createElement(NextIntlClientProvider,props));
};
const props=(batch=batchId)=>({params:Promise.resolve({batchId:batch,employmentId}),searchParams:Promise.resolve({})});
// 9d152a92 — seven choices, so under the 5-choice rule the control is the searchable ChoiceSelect: the server
// markup carries the posted value in the hidden `taxResidency` input and the chosen row's label on the closed
// trigger, while its rows are drawn only when the list opens. The rows are read from the one builder the field
// renders (useActiveTaxResidencyRows), in the same provider and locale as the page.
const entities=(text:string)=>text.replaceAll('&quot;','"').replaceAll('&#x27;',"'").replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&');
const escapeHtml=(text:string)=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#x27;');
type Row={value:string;label:string;disabled?:boolean;uncounted?:boolean};
const activeRows=async()=>{
 const Probe=()=>createElement('pre',null,JSON.stringify(useActiveTaxResidencyRows(false)));
 const markup=await render(Promise.resolve(createElement(Probe)));
 return JSON.parse(entities(markup.replace(/^<pre>|<\/pre>$/g,''))) as Row[];
};
const posted=(html:string)=>html.match(/<input type="hidden" name="taxResidency" value="([^"]*)"\/>/)?.[1];
const shown=(html:string)=>html.match(/id="income-tax-resident"[^>]*aria-haspopup="listbox"[^>]*><span[^>]*>([^<]*)<\/span>/)?.[1];
describe('direct payroll tax selection route',()=>{
 it.each(['en','ms','zh','ta','th','vi'])('loads a valid employer-period context and the seven choices in %s',async locale=>{
  state.locale=locale;state.get.mockResolvedValue({employeeCode:'SYNTH',companyId:batchId,companyName:'Synthetic employer',payPeriod:'2026-07',scheme:'resident',version:1,transitionState:'resolved'});
  const html=await render(Page(props()));
  expect(state.get).toHaveBeenLastCalledWith({tenantId:'synthetic'},employmentId,batchId);
  expect(html).toContain('Synthetic employer');
  const rows=await activeRows();
  expect(rows.map(row=>row.value)).toEqual(['','resident','non_resident','rep','knowledge_worker','c_suite','custom_fixed','custom_rate']);
  expect(rows[0]).toMatchObject({disabled:true,uncounted:true});
  for(const row of rows)expect(row.label.trim(),row.value).not.toBe('');
  expect(new Set(rows.map(row=>row.label)).size).toBe(rows.length);
  expect(posted(html)).toBe('resident');
  expect(shown(html)).toBe(escapeHtml(rows.find(row=>row.value==='resident')!.label));
  // No custom number box for a standard choice.
  expect(html).not.toContain('name="customPcbValue"');
  expect(html).toContain('name="expectedPayPeriod" value="2026-07"');
  expect(html).not.toContain('name="approvalReference"');
  expect(html).not.toContain('MISSING_MESSAGE');
 });
 it('header Back preserves only the shared allowed payroll return and valid job context',async()=>{
  state.locale='en';state.get.mockResolvedValue({employeeCode:'SYNTH',companyId:batchId,companyName:'Synthetic employer',payPeriod:'2026-07',scheme:'resident',version:1,transitionState:'resolved'});
  const job='33333333-3333-4333-8333-333333333333';
  const safe=await render(Page({params:props().params,searchParams:Promise.resolve({from:'/payroll?year=2026&months=7&error=old',job})}));
  const q=new URLSearchParams({from:'/payroll?year=2026&months=7',job});
  expect(safe).toContain(`href="/payroll/${batchId}/reprocess?${String(q).replaceAll('&','&amp;')}"`);
  expect(safe).toContain('name="payrollJob" value="'+job+'"');
  const hostile=await render(Page({params:props().params,searchParams:Promise.resolve({from:'https://foreign.example/path',job:'bad-job'})}));
  expect(hostile).toContain(`href="/payroll/${batchId}/reprocess"`);expect(hostile).not.toContain('foreign.example');expect(hostile).not.toContain('bad-job');
 });
 it.each(['rep',null])('unresolved recognised %s category is not submitted as a preselected approval',async scheme=>{
  state.locale='en';state.get.mockResolvedValue({employeeCode:'SYNTH',companyId:batchId,companyName:'Synthetic employer',payPeriod:'2026-07',scheme,version:1,transitionState:'confirmation_required'});
  const html=await render(Page(props()));
  const rows=await activeRows();
  expect(posted(html)).toBe('');
  expect(shown(html)).toBe(escapeHtml(rows[0].label));
  // The required proxy carries the same empty value, so the browser still refuses to submit without a choice.
  expect(html).toMatch(/required="" data-combobox-required="" [^>]*value=""\/>/);
 });
 it('a saved custom rate preselects its choice and prefills only its own number',async()=>{
  state.locale='en';state.get.mockResolvedValue({employeeCode:'SYNTH',companyId:batchId,companyName:'Synthetic employer',payPeriod:'2026-07',scheme:'custom_rate',customPcbAmount:null,customPcbRate:30,version:2,transitionState:'resolved'});
  const html=await render(Page(props()));
  expect(posted(html)).toBe('custom_rate');
  expect(shown(html)).toBe(escapeHtml((await activeRows()).find(row=>row.value==='custom_rate')!.label));
  expect(html).toMatch(/name="customPcbValue"[^>]*value="30.00"|value="30.00"[^>]*name="customPcbValue"/);
 });
 it('refuses malformed route identity before calling the authorized reader',async()=>{
  state.get.mockClear();await expect(Page(props('11111111-1111-4111-111111111111'))).rejects.toThrow('NOT_FOUND');
  expect(state.get).not.toHaveBeenCalled();
 });
});

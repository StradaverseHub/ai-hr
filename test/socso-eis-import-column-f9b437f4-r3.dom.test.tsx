vi.mock('../app/admin/personnel/import/cost-allocation-actions',()=>({allocationWorkbookReferencesAction:async()=>({ok:true,references:{companies:[],costCenters:[]}})}));
vi.mock('../app/admin/personnel/import/movement-actions',()=>({movementCatalogAction:vi.fn(),previewMovementAction:vi.fn(),commitMovementAction:vi.fn()}));
/**
 * Board f9b437f4 revision 3 — the Bank & Statutory import offers "Malaysian Permanent Resident" as an optional
 * Yes/No column, rendered: the downloaded template's heading (in the reader's language), its Reference list and its
 * Instructions row. The database half (a file with the column ticks and unticks it; a file without it keeps the
 * stored value) is in test/bank-statutory-import.test.ts.
 */
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import {beforeEach,describe,expect,it,vi} from 'vitest';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import {ImportWorkbench} from '../app/admin/personnel/import/import-workbench';
import type {ImportReference} from '../app/admin/personnel/import/employee-import';

const mocks=vi.hoisted(()=>({build:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:vi.fn()})}));
vi.mock('../app/admin/personnel/import/actions',()=>({validateImportAction:vi.fn(),commitImportAction:vi.fn()}));
vi.mock('../app/admin/personnel/import/section-actions',()=>({validateSectionAction:vi.fn(),commitSectionAction:vi.fn(),registerRecordsAction:vi.fn()}));
vi.mock('../lib/spreadsheet',()=>({buildXlsx:mocks.build}));
const reference:ImportReference={departments:[],positions:[],costCenters:[],states:[],countries:[],nationalities:[],relationships:[],familyRelationships:[]};
beforeEach(()=>{
  mocks.build.mockReset().mockResolvedValue(new Uint8Array([1]));
  Object.defineProperty(URL,'createObjectURL',{configurable:true,value:()=> 'blob:fixture'});
  Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:()=>{}});
  vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  // The section screen lists its background jobs on mount; none here.
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({jobs:[]}),{status:200})));
});

type Sheet={name:string;rows:(string|number)[][]};
async function template(locale:'en'|'ms'){
  const messages=(locale==='en'?en:ms) as typeof en;
  render(<NextIntlClientProvider locale={locale} messages={messages}><ImportWorkbench companies={[{id:'fixture',name:'Fixture'}]} defaultCompanyId="fixture" reference={reference}/></NextIntlClientProvider>);
  const section=messages.people.import.sectionBankStatutory;
  fireEvent.click(screen.getByRole('radio',{name:new RegExp(`^${section}`)}));
  fireEvent.click(screen.getByRole('button',{name:messages.people.import.sectionDownloadTemplate.replace('{section}',section)}));
  await waitFor(()=>expect(mocks.build).toHaveBeenCalledOnce());
  const headers=mocks.build.mock.calls[0][0] as string[];
  const options=mocks.build.mock.calls[0][2] as {extraSheets:Sheet[]};
  return{headers,sheets:options.extraSheets,label:messages.people.detail.socsoEisPermanentResidentLabel};
}

describe('f9b437f4 r3 · the Bank & Statutory template carries "Malaysian Permanent Resident"',()=>{
  it.each(['en','ms'] as const)('%s: an optional Yes/No column, after the PERKESO date and before the SOCSO category',async locale=>{
    const {headers,sheets,label}=await template(locale);
    expect(label).toBe(locale==='en'?'Malaysian Permanent Resident':'Pemastautin Tetap Malaysia');
    const at=headers.indexOf(label);
    expect(at,`${label} in ${headers.join(' | ')}`).toBeGreaterThan(-1);
    const perkeso=headers.findIndex(h=>/PERKESO/.test(h)),socso=headers.indexOf((locale==='en'?en:ms).people.detail.socsoCategoryLabel);
    expect(perkeso).toBeGreaterThan(-1);
    expect(perkeso).toBeLessThan(at);
    expect(at).toBeLessThan(socso);
    // Reference: the accepted values are Yes and No.
    const reference=sheets.find(sheet=>sheet.name==='Reference')!.rows;
    const from=reference.findIndex(row=>row.includes(label));
    expect(from).toBeGreaterThan(-1);
    expect(reference.slice(from+1,from+4).map(row=>String(row[0]))).toEqual(expect.arrayContaining(['yes','no']));
    // Instructions: one row for it, optional, naming Yes and No.
    const instructions=sheets.find(sheet=>sheet.name==='Instructions')!.rows;
    const row=instructions.find(r=>r[0]===label);
    expect(row,'Instructions row').toBeDefined();
    expect(String(row![1])).toBe((locale==='en'?en:ms).people.import.optional);
    expect(String(row![2])).toMatch(/yes, no/);
  });
});

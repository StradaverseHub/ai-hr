/**
 * 6e53dd5f — the Import Excel dialog offers one template and no Input method choice. The download is the One Total for
 * the Month workbook, and the upload sends the file without a method: the background import reads the layout from the
 * file. Rendered with the real English catalogue; the workbook builder and the server action are stubbed.
 */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';

const m=vi.hoisted(()=>({build:vi.fn(async()=>new Uint8Array([1])),submit:vi.fn(async()=>({ok:true as const,id:'job-1'})),push:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({push:m.push,refresh:vi.fn()})}));
vi.mock('@/lib/individual-txn-import-workbook',()=>({buildIndividualTxnWorkbook:m.build}));
vi.mock('../app/payroll/transactions/import-excel/individual-actions',()=>({submitIndividualImportAction:m.submit}));

import {IndividualImportButtons} from '../app/payroll/transactions/import-excel/individual-import';

const t=en.payroll.individualImport;
const reference={headings:{employeeId:'Employee ID',employeeName:'Employee Name',company:'Company',payItemCode:'Pay Item',payItemName:'Name',payItemInput:'Input'},employees:[],payItems:[]};
afterEach(()=>{cleanup();vi.clearAllMocks();});

describe('Import Excel with one template',()=>{
 it('offers one template download and explains monthly totals and day-by-day rows, with no Input method choice',async()=>{
  global.URL.createObjectURL=vi.fn(()=>'blob:x');global.URL.revokeObjectURL=vi.fn();
  render(<NextIntlClientProvider locale="en" messages={en}><IndividualImportButtons reference={reference as never} cycles={[]}/></NextIntlClientProvider>);
  fireEvent.click(screen.getByRole('button',{name:t.open}));
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.queryByText(t.method)).toBeNull();
  expect(screen.getByText(t.templateMonthly)).toBeTruthy();
  expect(screen.getByText(t.templateDaily)).toBeTruthy();
  expect(screen.getByText(t.oldDailyFiles)).toBeTruthy();
  const downloads=screen.getAllByRole('button').filter(b=>/template/i.test(b.textContent??''));
  expect(downloads.map(b=>b.textContent)).toEqual([t.template]);
  fireEvent.click(downloads[0]);
  await waitFor(()=>expect(m.build).toHaveBeenCalledTimes(1));
  expect(m.build).toHaveBeenCalledWith('monthly',reference,[],t.instructions);
 });

 it('uploads the workbook without a method',async()=>{
  render(<NextIntlClientProvider locale="en" messages={en}><IndividualImportButtons reference={reference as never} cycles={[]}/></NextIntlClientProvider>);
  fireEvent.click(screen.getByRole('button',{name:t.open}));
  fireEvent.change(screen.getByLabelText(t.file),{target:{files:[new File(['x'],'november.xlsx')]}});
  fireEvent.click(screen.getByRole('button',{name:t.submitWorkbook}));
  await waitFor(()=>expect(m.submit).toHaveBeenCalledTimes(1));
  const form=(m.submit.mock.calls[0] as unknown as [FormData])[0];
  expect([...form.keys()].sort()).toEqual(['file','id']);
  expect(m.push).toHaveBeenCalledWith('/payroll/transactions/individual/imports/batches/job-1');
 });
});

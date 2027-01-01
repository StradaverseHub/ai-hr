import {render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import {describe,expect,it,vi} from 'vitest';
import messages from '../messages/en.json';
import {ReplacementCases} from '../app/admin/holidays/replacements/case-list';
import {caseRow} from './helpers/replacement-holiday-page-data';
vi.mock('next/navigation',()=>({useRouter:()=>({push:vi.fn(),replace:vi.fn()}),usePathname:()=>'/admin/holidays/replacements',useSearchParams:()=>new URLSearchParams()}));
function resultCopy(reason:string,manual:boolean,coverageReason:string|null=null){
  // The reader (core/replacement-holiday-cases.ts) puts an unclear company in the place of the stored reason.
  render(<NextIntlClientProvider locale="en" messages={messages}><ReplacementCases rows={[caseRow({name:'Fixture holiday employee',code:'FIX-HOLIDAY',reason:coverageReason??reason,manual,result:coverageReason?'hr':'assigned'})]} filters={{}} companies={[]} years={[]} size="" history={null} adjust={vi.fn()} statement={null}>{null}</ReplacementCases></NextIntlClientProvider>);
  const cells=within(screen.getByRole('row',{name:/Fixture holiday employee/})).getAllByRole('cell');
  expect(cells[4]).toHaveTextContent(coverageReason?messages.replacementHoliday.list.results.hr:messages.replacementHoliday.list.results.assigned);
  return [...cells[5].firstElementChild!.children].map(line=>line.textContent);
}
describe('replacement holiday manual result copy',()=>{
  it.each(['manual_adjustment','manual_retained'])('%s names the manual decision once',reason=>{
    expect(resultCopy(reason,true)).toEqual([messages.replacementHoliday.manual]);
  });
  it('keeps the specific review reason and one manual marker when coverage needs review',()=>{
    expect(resultCopy('manual_adjustment',true,'outside_tenure')).toEqual([messages.replacementHoliday.reasonTenure,messages.replacementHoliday.manual]);
  });
  it('keeps the automatic reason without adding a manual marker',()=>{
    expect(resultCopy('public_holiday_on_rest',false)).toEqual([messages.replacementHoliday.reasonRest]);
  });
});

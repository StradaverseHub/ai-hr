import Link from 'next/link';
import {getFormatter, getTranslations} from 'next-intl/server';
import {scopedAdmin} from '@/lib/scope';
import {listIndividualImportRows} from '@/packs/payroll/service';
import {withDmyDate} from '@/lib/date-display';
import {Pager} from '@/components/pager';
import {ALL_ROW_CEILING, pageHref, type PageState} from '@/lib/pagination';
import {INDIVIDUAL_IMPORT_ROW_FILTERS, type IndividualImportRowFilter} from '@/lib/individual-import-job';

/**
 * 0ec0ee00 — one page of a batch's rows, read and paged in SQL (docs/SCALE-AND-RELEASE-RULES.md rule 2), so a
 * 10,000-row import opens as quickly as a 10-row one.
 *
 * 7b5b1665 — each row shows its Input Type in words, the Quantity and Amount as the file gave them, and what the row
 * will pay (the figure Confirm Import writes); a formula Pay Item row also says whether its formula is used.
 *
 * 3da1419c — the shared pager (25 / 50 / 100 / 200 rows, 100 by default) with the batch's total, and once the import
 * has started a status filter: All, Imported, Failed, Not imported, each with its count. A batch's rows are numbered
 * within one bounded upload (at most 10,000 rows) whose total is stored, so its pages are ranges of row numbers
 * computed in SQL, not an OFFSET over a growing list; the page state is built here from that total.
 */
export async function IndividualImportRows({attemptId, page, size, filter, basePath}: {
 attemptId: string; page: number; size?: number; filter?: IndividualImportRowFilter; basePath: string;
}) {
 const {s, scopeIds} = await scopedAdmin();
 const t = await getTranslations('payroll.individualImport'), old = await getTranslations('payroll.txnImport'), f = await getFormatter();
 const result = await listIndividualImportRows(s, attemptId, scopeIds, page, {size, filter});
 const rowsPerPage = result.size ?? size ?? 100, shown = result.filter ?? 'all';
 // A stopped batch's rows the import never reached were not imported; while it runs they are still to come.
 const notReached = result.state === 'stopped' ? t('notImported') : t('pending');
 const status = (outcome: string) => outcome === 'valid' ? old('statusValid') : outcome === 'pending' ? notReached : t(outcome as 'invalid' | 'imported');
 const from = result.rows.length ? result.page * rowsPerPage + 1 : 0;
 const state: PageState = {
  page: result.page, size: rowsPerPage as PageState['size'], limit: rowsPerPage, offset: result.page * rowsPerPage,
  total: result.total, from, to: from ? from + result.rows.length - 1 : 0,
  hasPrev: result.page > 0, hasNext: result.page < result.pages - 1, truncated: false, ceiling: ALL_ROW_CEILING,
 };
 const filterParams = {filter: shown === 'all' ? undefined : shown};
 const counts = result.counts;
 const countOf = (key: IndividualImportRowFilter) => !counts ? 0 : key === 'all' ? counts.all : key === 'imported' ? counts.imported : key === 'failed' ? counts.failed : counts.notImported;
 return <section className="my-6 space-y-3">
  {counts && <nav aria-label={t('rowFilter')} className="flex flex-wrap gap-2 text-sm" data-import-row-filter>
   {INDIVIDUAL_IMPORT_ROW_FILTERS.map(key => <Link key={key} href={pageHref(basePath, {filter: key === 'all' ? undefined : key, size: rowsPerPage})}
    aria-current={key === shown ? 'page' : undefined}
    className={`rounded-full border px-3 py-1 ${key === shown ? 'border-primary bg-primary/10 font-medium text-primary' : 'border-border text-muted-foreground hover:text-foreground'}`}>
    {t(`rowFilters.${key}`, {count: f.number(countOf(key))})}
   </Link>)}
  </nav>}
  <div className="overflow-x-auto rounded-xl border border-border"><table className="w-full text-left text-sm"><thead className="bg-muted/50"><tr>{(['row','employee','payItem','month','cycle','effectiveDate','inputType','quantity','amount','willPay','remark','outcome'] as const).map(k=><th key={k} className="p-3">{t(k)}</th>)}</tr></thead>
  <tbody>{result.rows.map(item=>{const input=item.record,row=item.row,type=(row?.inputType||input?.__input_unit||item.snapshotUnit||'').trim().toLowerCase();return <tr key={item.rowNum} className="border-t border-border">
   <td className="p-3">{item.rowNum}</td><td className="p-3">{row?.employeeId} · {row?.employeeName}</td><td className="p-3">{row?.payItemCode} · {row?.payItem}</td>
   <td className="p-3">{input?.__pay_period}</td><td className="p-3">{input?.__configured_cycle}</td><td className="p-3">{row?.effectiveFrom}</td>
   <td className="p-3">{type?t('inputTypeName',{type}):''}</td><td className="p-3">{row?.calculationMethod==='amount'?'':row?.inputValue??input?.quantity}</td><td className="p-3">{input?.amount}</td>
   <td className="p-3">{row?.ok&&row.amount?t('willPayAmount',{amount:row.amount}):'—'}</td><td className="p-3">{input?.notes}</td>
   <td className="p-3"><p>{status(item.outcome)}</p>{row?.ok&&row.calculationMethod&&<p>{t(row.calculationMethod==='amount'?'methodAmountNote':'methodFormulaNote')}</p>}{row&&!row.ok&&<p>{old.has(`reason.${row.reason}`)?old(`reason.${row.reason}` as never,withDmyDate(row.detail) as never):t('failed')}</p>}{row?.warnings?.map((w,i)=><p key={i}>{old(`warning.${w.reason}` as never,withDmyDate(w.detail) as never)}</p>)}</td>
  </tr>;})}</tbody></table></div>
  <Pager state={state} basePath={basePath} params={filterParams} maxPageSize={200}/>
 </section>;
}

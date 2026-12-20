import {getSession} from '@/lib/session';
import {toCsv} from '@/lib/csv';
import {buildXlsx} from '@/lib/spreadsheet';
import {rewardMatricesView} from '@/packs/rewards/libraries';
import {MERIT_WORKBOOK_COLUMNS,meritWorkbookRows} from '@/packs/rewards/matrices-model';

/** e87723c4 — the merit matrix template (Matrices › Merit matrix › Download template): one row per talent rating with
 *  Below Min, In Range and Above Max in %, filled with the year's draft, else its active version, else the shipped
 *  defaults; Excel (default) or CSV. The same columns are read back by Import from Excel. Merit matrix viewers only. */
export async function GET(request:Request){
 const url=new URL(request.url),year=Number(url.searchParams.get('year'))||new Date().getUTCFullYear(),format=url.searchParams.get('format')==='csv'?'csv':'xlsx';
 const view=await rewardMatricesView(await getSession(),year).catch(()=>null);
 if(!view?.canView.merit)return new Response('The merit matrix is not available to you.',{status:403});
 const rows=meritWorkbookRows(view.meritDraft?.matrix??view.merit.matrix).map(r=>MERIT_WORKBOOK_COLUMNS.map(c=>r[c]));
 const header=[...MERIT_WORKBOOK_COLUMNS],file=`merit-matrix-${year}-template`;
 if(format==='csv')return new Response('﻿'+toCsv([header,...rows]),{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="${file}.csv"`,'Cache-Control':'no-store'}});
 const bytes=await buildXlsx(header,rows,{sheetName:'Merit matrix',textColumns:[0]});
 return new Response(Buffer.from(bytes),{headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':`attachment; filename="${file}.xlsx"`,'Cache-Control':'no-store'}});
}

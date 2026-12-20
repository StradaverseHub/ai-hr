import {getSession} from '@/lib/session';
import {toCsv} from '@/lib/csv';
import {buildXlsx} from '@/lib/spreadsheet';
import {rewardBranchRatingsView} from '@/packs/rewards/service';
import {BRANCH_RATING_TEMPLATE_HEADERS} from '@/packs/rewards/branch-ratings-model';

/** Boards 36a2e10b + a40dcebd — the Branch performance rating template: the year's live rows (YER Branch code, name,
 *  company, rating, note) as Excel (default) or CSV, ready to edit and upload. Maintainers of the table only. */
export async function GET(request:Request){
 const url=new URL(request.url),raw=Number(url.searchParams.get('year')),year=Number.isInteger(raw)&&raw>=2000&&raw<=2200?raw:new Date().getUTCFullYear();
 const format=url.searchParams.get('format')==='csv'?'csv':'xlsx';
 const view=await rewardBranchRatingsView(await getSession(),year).catch(()=>null);
 if(!view?.canManage)return new Response('The Branch performance rating table is not available to you.',{status:403});
 const header=[...BRANCH_RATING_TEMPLATE_HEADERS];
 const rows=view.rows.filter(r=>!r.archived).map(r=>[r.code,r.name,r.company,r.rating??'',r.note??'']);
 const file=`branch-ratings-${year}`;
 if(format==='csv')return new Response('﻿'+toCsv([header,...rows]),{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="${file}.csv"`,'Cache-Control':'no-store'}});
 const bytes=await buildXlsx(header,rows,{sheetName:'Branch ratings',textColumns:[0]});
 return new Response(Buffer.from(bytes),{headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':`attachment; filename="${file}.xlsx"`,'Cache-Control':'no-store'}});
}

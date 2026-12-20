import {getSession} from '@/lib/session';
import {toCsv} from '@/lib/csv';
import {buildXlsx} from '@/lib/spreadsheet';
import {rewardYerTemplate} from '@/packs/rewards/service';
import {YER_BRANCH_TEMPLATE_HEADERS} from '@/packs/rewards/branch-ratings-model';

/** Board a40dcebd — the YER Branch template: every bonus-eligible employee of the year's branch-factor reviews with
 *  their employee ID, name, company, HR branch (Employee Core, for reference), YER Branch code and bonus segment, as
 *  Excel (default) or CSV. One read. Data Centre YER Branch maintainers only. */
export async function GET(request:Request){
 const url=new URL(request.url),raw=Number(url.searchParams.get('year')),year=Number.isInteger(raw)&&raw>=2000&&raw<=2200?raw:new Date().getUTCFullYear();
 const format=url.searchParams.get('format')==='csv'?'csv':'xlsx';
 const view=await rewardYerTemplate(await getSession(),year).catch(()=>null);
 if(!view)return new Response('The YER Branch section is not available to you.',{status:403});
 const header=[...YER_BRANCH_TEMPLATE_HEADERS];
 const rows=view.rows.map(r=>[r.employeeCode??'',r.name??'',r.company,r.hrBranch??'',r.branchArchived?'':r.branchCode??'',r.segment??'']);
 const file=`yer-branch-${year}`;
 if(format==='csv')return new Response('﻿'+toCsv([header,...rows]),{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="${file}.csv"`,'Cache-Control':'no-store'}});
 const bytes=await buildXlsx(header,rows,{sheetName:'YER Branch',textColumns:[0,4]});
 return new Response(Buffer.from(bytes),{headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':`attachment; filename="${file}.xlsx"`,'Cache-Control':'no-store'}});
}

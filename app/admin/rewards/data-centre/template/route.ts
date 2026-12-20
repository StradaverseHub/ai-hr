import {getSession} from '@/lib/session';
import {toCsv} from '@/lib/csv';
import {buildXlsx} from '@/lib/spreadsheet';
import {rewardMatricesView} from '@/packs/rewards/libraries';
import {MATRIX_GRADES} from '@/packs/rewards/matrices-model';

/** e19d105a / 5cbc73b6 — the salary structure template (v42 DS.struct): the year's current group structure and
 *  overrides as example rows, as Excel (default) or CSV. Salary-structure viewers only. */
export async function GET(request:Request){
 const url=new URL(request.url),year=Number(url.searchParams.get('year'))||new Date().getUTCFullYear(),format=url.searchParams.get('format')==='csv'?'csv':'xlsx';
 const view=await rewardMatricesView(await getSession(),year).catch(()=>null);
 if(!view?.canView.salary)return new Response('The salary structure is not available to you.',{status:403});
 const header=['BU or company (blank = group)','Job Grade','Range Minimum (RM)','Range Midpoint (RM)','Range Maximum (RM)'];
 const money=(c:number)=>(c/100).toFixed(2).replace(/\.00$/,'');
 const name=(o:{scopeKind:string;scopeId:string;label:string|null})=>o.label??o.scopeId;
 const rows=[...MATRIX_GRADES.flatMap(g=>{const r=view.salary.rows[g];return r?[['',g,money(r.minimumCents),money(r.midpointCents),money(r.maximumCents)]]:[['',g,'','','']];}),
  ...view.overrides.flatMap(o=>Object.entries(o.data.rows).map(([g,r])=>[name(o),g,money(r.minimumCents),money(r.midpointCents),money(r.maximumCents)]))];
 const file=`salary-structure-${year}-template`;
 if(format==='csv')return new Response('﻿'+toCsv([header,...rows]),{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="${file}.csv"`,'Cache-Control':'no-store'}});
 const bytes=await buildXlsx(header,rows,{sheetName:'Template',textColumns:[1]});
 return new Response(Buffer.from(bytes),{headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':`attachment; filename="${file}.xlsx"`,'Cache-Control':'no-store'}});
}

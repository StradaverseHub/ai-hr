/** Board 3c752416 — the `business_unit` System Labels category is the Business Group. The template names its worksheet
 * "Business Groups"; a workbook downloaded before the rename ("Business Units") still imports as the same category.
 * Pure: no database; fictional codes only. */
import {describe,expect,it} from 'vitest';
import * as XLSX from 'xlsx';
import {LABEL_TEMPLATE_DEFINITIONS,LABEL_TEMPLATE_NOTE} from '../lib/system-label-definition';
import {readSystemLabelWorkbook} from '../lib/system-label-workbook';

const template=LABEL_TEMPLATE_DEFINITIONS.find(d=>d.kind==='business_unit')!;
const headers=template.columns.map(([header])=>header);
/** One template-layout worksheet (note row, header row, one data row) under `sheet`. */
function workbook(...sheets:string[]){
 const wb=XLSX.utils.book_new();
 for(const sheet of sheets){
  const row=headers.map(header=>({Code:'BG-FX1',Description:'Fictional Business Group'} as Record<string,string>)[header]??'');
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([[LABEL_TEMPLATE_NOTE],headers,row]),sheet);
 }
 return XLSX.write(wb,{type:'buffer',bookType:'xlsx'}) as Buffer;
}

describe('3c752416 System Labels workbook: the Business Groups worksheet',()=>{
 it('names the business_unit worksheet Business Groups in the template',()=>{
  expect(template.sheet).toBe('Business Groups');
  expect(LABEL_TEMPLATE_DEFINITIONS.map(d=>d.sheet)).not.toContain('Business Units');
 });
 it.each(['Business Groups','Business Units'])('reads a %s worksheet as the business_unit category',sheet=>{
  const rows=readSystemLabelWorkbook(workbook(sheet));
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({sheet:'business_unit',row:3,values:{Code:'BG-FX1',Description:'Fictional Business Group'}});
 });
 it('refuses a workbook that carries the category under both names',()=>{
  expect(()=>readSystemLabelWorkbook(workbook('Business Groups','Business Units'))).toThrow(/Duplicate label worksheet/);
 });
});

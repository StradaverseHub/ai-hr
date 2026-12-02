/** Board e87723c4 — the merit matrix rules in the library model (packs/rewards/matrices-model.ts): values 0 or more
 * (up to 100 %) with one decimal place; a row out of order (Below Min ≥ In Range ≥ Above Max) is only a warning;
 * Compare versions lists exactly the cells that differ; Import from Excel reads the template's columns back and
 * reports bad, missing or repeated rows instead of guessing. Fictional values only. */
import * as XLSX from 'xlsx';
import {describe,expect,it} from 'vitest';
import {DEFAULT_MERIT_MATRIX,MERIT_WORKBOOK_COLUMNS,RewardMatrixError,meritMatrixDifferences,meritMatrixFromWorkbook,meritPercentBp,meritRowWarnings,meritWorkbookRows,validateMeritMatrix,type MeritMatrix} from '../packs/rewards/matrices-model';
import {workbookRows} from '../packs/rewards/setup-workbook';

const m=(over:Partial<MeritMatrix>={}):MeritMatrix=>({...structuredClone(DEFAULT_MERIT_MATRIX),...over});

describe('e87723c4 merit values',()=>{
 it('accepts 0 or more to one decimal place, up to 100 %',()=>{
  expect(validateMeritMatrix(m({SCORE:[0,450,10000]}))).toEqual(m({SCORE:[0,450,10000]}));
  for(const bad of [m({SCORE:[-10,0,0]}),m({SCORE:[455,0,0]}),m({SCORE:[10010,0,0]}),{...m(),PIP:undefined},{...m(),EXTRA:[0,0,0]}])
   expect(()=>validateMeritMatrix(bad),JSON.stringify(bad)).toThrow(RewardMatrixError);
 });
 it('reads a typed percentage as basis points (one decimal, optional %), and nothing else',()=>{
  expect(['0','4.5','10','10.0','8.0 %','100'].map(meritPercentBp)).toEqual([0,450,1000,1000,800,10000]);
  for(const bad of ['','-1','4.55','abc','1,5',' . '])expect(meritPercentBp(bad),bad).toBeNaN();
 });
});

describe('e87723c4 row order is a warning, not a block',()=>{
 it('the 2026 defaults run Below Min ≥ In Range ≥ Above Max',()=>expect(meritRowWarnings(DEFAULT_MERIT_MATRIX)).toEqual([]));
 it('names each step that rises, with both values, and still validates',()=>{
  const out=m({SCORE:[400,450,300],STAR:[800,600,700]});
  expect(meritRowWarnings(out)).toEqual([{talent:'STAR',position:'above',value:700,previous:600},{talent:'SCORE',position:'in',value:450,previous:400}]);
  expect(validateMeritMatrix(out)).toEqual(out);
 });
});

describe('e87723c4 compare versions',()=>{
 it('lists exactly the changed cells, in talent and position order',()=>{
  expect(meritMatrixDifferences(DEFAULT_MERIT_MATRIX,DEFAULT_MERIT_MATRIX)).toEqual([]);
  expect(meritMatrixDifferences(DEFAULT_MERIT_MATRIX,m({SSTAR:[1000,850,800],SCORE:[600,450,250]}))).toEqual([
   {talent:'SSTAR',position:'in',before:800,after:850},{talent:'SCORE',position:'above',before:300,after:250}]);
 });
});

describe('e87723c4 template and Import from Excel',()=>{
 const book=(rows:unknown[][])=>{const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),'Merit matrix');return new Uint8Array(XLSX.write(wb,{type:'buffer',bookType:'xlsx'}));};
 it('the template round-trips through the importer',()=>{
  const want=m({SCORE:[650,450,300]});
  const rows=meritWorkbookRows(want);
  expect(rows[0]).toEqual({'Talent rating':'SSTAR','Below Min':'10.0','In Range':'8.0','Above Max':'8.0'});
  const read=meritMatrixFromWorkbook(workbookRows(book([[...MERIT_WORKBOOK_COLUMNS],...rows.map(r=>MERIT_WORKBOOK_COLUMNS.map(c=>r[c]))])));
  expect(read).toEqual({matrix:want,problems:[]});
 });
 it('reads numbers typed as numbers, in any row order, ignoring blank rows and header case',()=>{
  const read=meritMatrixFromWorkbook(workbookRows(book([['talent rating','below min','in range','above max'],['pip',0,0,0],[],['IMPRO',0,0,0],['SCORE',6,4.5,3],['STAR',8,6,6],['SSTAR',10,8,8]])));
  expect(read).toEqual({matrix:DEFAULT_MERIT_MATRIX,problems:[]});
 });
 it('reports bad values, unknown, repeated and missing ratings, and missing columns',()=>{
  const read=meritMatrixFromWorkbook(workbookRows(book([[...MERIT_WORKBOOK_COLUMNS],['SSTAR',10,8,8],['SSTAR',10,8,8],['STAR',8,'six',6],['SCORE',6,4.55,3],['GURU',1,1,1],['IMPRO',0,0,0]])));
  expect(read.problems).toEqual(['duplicate:SSTAR','value:STAR','value:SCORE','talent:GURU','missing:PIP']);
  expect(meritMatrixFromWorkbook(workbookRows(book([['Talent rating','Below Min','In Range'],['SSTAR',10,8]]))).problems).toEqual(['columns']);
 });
});

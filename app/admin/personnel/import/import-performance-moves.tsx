'use client';
import {useEffect,useMemo,useState} from 'react';
import {movementEmployeeKey,type MovementImportEmployee} from '@/lib/movement-import-contract';
import type {PerformanceMovesView} from '@/packs/performance/onehr/profile-change-preview-service';
import {PerformanceMoves} from '../performance-moves';
import {importPerformanceMovesAction} from './performance-moves-action';

/** The chosen employees' details after their last checked row, compared with today's by the server. */
export function ImportPerformanceMoves({employees,selected}:{employees:readonly MovementImportEmployee[];selected:readonly string[]}){
 const [view,setView]=useState<PerformanceMovesView|null>(null);
 const people=useMemo(()=>employees.filter(e=>e.employmentId&&selected.includes(movementEmployeeKey(e))),[employees,selected]);
 const asked=useMemo(()=>JSON.stringify(people.flatMap(e=>{
  const last=e.rows.filter(row=>row.status==='valid'&&row.proposed&&!row.history).sort((a,b)=>a.effectiveDate.localeCompare(b.effectiveDate)).at(-1)?.proposed;
  return last?[{employmentId:e.employmentId,company:last.companyId??null,department:last.departmentId??null,position:last.positionId??null,grade:last.gradeId??null}]:[];
 })),[people]);
 useEffect(()=>{
  let alive=true;setView(null);
  if(asked==='[]')return;
  // Ticking employees one after another asks once, when the choice settles.
  const timer=setTimeout(()=>{importPerformanceMovesAction(JSON.parse(asked)).catch(():PerformanceMovesView=>({people:[],more:0,failed:true})).then(next=>{if(alive)setView(next);});},400);
  return()=>{alive=false;clearTimeout(timer);};
 },[asked]);
 return <PerformanceMoves view={view} named={id=>{const e=people.find(one=>one.employmentId===id);return e?[e.employeeCode,e.name].filter(Boolean).join(' · '):'';}}/>;
}

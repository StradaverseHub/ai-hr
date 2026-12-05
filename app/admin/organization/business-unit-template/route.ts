import {getSession} from '@/lib/session';
import {buildXlsx} from '@/lib/spreadsheet';
import {listCompanies} from '@/core/read';
import {businessUnitChoices,businessUnitListFacts} from '@/core/company-business-unit';
import {BUSINESS_UNIT_IMPORT_FILENAME,BUSINESS_UNIT_IMPORT_HEADERS,BUSINESS_UNIT_IMPORT_SHEET} from '@/lib/business-unit-import';

/**
 * Board bdaae643 — Organization › Import from Excel › Download template. One row per active company this person
 * administers (the Organization list's own `adminOnly` scope, app.is_admin_for), with its code, its name (information
 * only) and its current Business Unit code; Effective date is left for the person to fill in. A second sheet lists
 * the Business Units available to each company. Three set-based reads; no per-company loop. Nobody else gets a file:
 * a person who administers no company gets 403.
 */
export async function GET(){
 const s=await getSession();
 const companies=(await listCompanies(s,{adminOnly:true}).catch(()=>[])).filter(company=>!company.archivedAt);
 if(!companies.length)return new Response('The Organization page is not available to you.',{status:403});
 const companyIds=companies.map(company=>company.id);
 const [facts,choices]=await Promise.all([businessUnitListFacts(s,companyIds),businessUnitChoices(s,companyIds)]);
 const codeOf=new Map(choices.map(choice=>[choice.businessUnitId,choice.code]));
 const rows=companies.slice().sort((a,b)=>(a.companyLabel??a.name).localeCompare(b.companyLabel??b.name)).map(company=>{
  const current=facts.get(company.id)?.businessUnitId;
  return [company.companyLabel??'',company.name,current?codeOf.get(current)??'':'',''];
 });
 const nameOf=new Map(companies.map(company=>[company.id,company.companyLabel??company.name]));
 const reference=[['Company code','Business Unit code','Business Unit name'],
  ...choices.map(choice=>[nameOf.get(choice.companyId)??'',choice.code,choice.name]).sort((a,b)=>a[0].localeCompare(b[0])||a[1].localeCompare(b[1]))];
 const bytes=await buildXlsx([...BUSINESS_UNIT_IMPORT_HEADERS],rows,{sheetName:BUSINESS_UNIT_IMPORT_SHEET,textColumns:[0,2,3],columnWidths:[18,44,22,16],
  extraSheets:[{name:'Available Business Units',rows:reference,columnWidths:[18,22,40]}]});
 return new Response(Buffer.from(bytes),{headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'Content-Disposition':`attachment; filename="${BUSINESS_UNIT_IMPORT_FILENAME}"`,'Cache-Control':'no-store'}});
}

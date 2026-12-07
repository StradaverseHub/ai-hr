import {getTranslations} from 'next-intl/server';
import {requireModule} from '@/lib/authz';
import {scopedSession} from '@/lib/scope';
import {todayInKualaLumpur} from '@/lib/hr-date';
import {rewardOrganisation} from '@/packs/rewards/organisation';
import {rewardTimelineScope} from '@/packs/rewards/timeline';
import {rewardTimelineRows,type RewardTimelineApplies} from '@/packs/rewards/timeline-model';
import {renderRewardSetupPdf} from '@/packs/rewards/setup-pdf';
import {makeWorkbook} from '@/packs/rewards/setup-workbook';

export const runtime='nodejs';

const privateHeaders={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const exportKeys=new Set(['cycle','dates','format']);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Board 0015f666 — Organisation & route › the cycle timeline as PDF or Excel for briefing packs: the rows the page shows
 *  for the same cycle and Dates for scope (the page's one-statement read, the same view authority: Group Rewards, CTRO
 *  and the Executive Chairman). No pay figure. */
export async function GET(request:Request){
 const fail=(message:string,status:number)=>new Response(message,{status,headers:privateHeaders});
 if(request.url.length>1000)return fail('Invalid export request.',400);
 const query=new URL(request.url).searchParams;
 if([...query].some(([key])=>!exportKeys.has(key)||query.getAll(key).length!==1))return fail('Invalid export request.',400);
 const cycle=query.get('cycle'),dates=query.get('dates')??'',format=query.get('format');
 if((cycle!==null&&!UUID.test(cycle))||(dates!==''&&!/^[cu]:[0-9a-f-]{36}$/i.test(dates))||(format!=='pdf'&&format!=='xlsx'))return fail('Invalid export request.',400);
 let read:Awaited<ReturnType<typeof rewardOrganisation>>;
 try{
  await requireModule('rewards');
  const {s}=await scopedSession();
  read=await rewardOrganisation(s,cycle);
 }catch{return fail('The timeline export is unavailable.',403);}
 const data=read.value;
 if(!read.allowed||!data)return fail('The timeline export is unavailable.',403);
 try{
  const t=await getTranslations('rewardOrganisation.route'),today=todayInKualaLumpur();
  const scope=rewardTimelineScope(data,dates);
  const rows=rewardTimelineRows({due:scope.due,starts:scope.starts,items:data.timeline?.items??[],year:data.cycle.year,today,
   scope:{companyId:scope.company?.companyId??null,businessUnitId:scope.unit?.id??scope.company?.businessUnitId??null},atStep:new Set(scope.atStep)});
  const units=new Map(scope.units.map(u=>[u.id,u.name])),companies=new Map(data.companies.map(c=>[c.companyId,c.company]));
  const applies=(a:RewardTimelineApplies)=>'units' in a?a.units.map(id=>units.get(id)??'').filter(Boolean).join(', '):'companies' in a?a.companies.map(id=>companies.get(id)??'').filter(Boolean).join(', '):t('appliesAll');
  const table=rows.map(r=>({
   [t('columns.item')]:r.kind==='snapshot'?t('snapshot'):r.kind==='step'?(r.name||t(`steps.${r.stepKey}.name`)):r.name??'',
   [t('fields.kind')]:r.kind==='snapshot'?t('kinds.milestone'):t(`kinds.${r.kind}`),
   [t('fields.owner')]:r.ownerRole?t(`roles.${r.ownerRole}`):'',
   [t('fields.applies')]:applies(r.applies),
   [t('columns.start')]:r.from,[t('columns.end')]:r.to,[t('columns.days')]:r.days,
   [t('fields.note')]:[r.note??'',...r.warnings.map(w=>t(`warnings.${w}`)),r.overdue?t('overdue'):'',r.done?t('done'):''].filter(Boolean).join(' · '),
  }));
  const scopeLabel=scope.company?scope.company.company:scope.unit?t('scopeUnit',{unit:scope.unit.name}):t('scopeCycle');
  const name=`reward-timeline-${data.cycle.year}-${today}`;
  if(format==='xlsx'){
   const bytes=makeWorkbook(table);
   return new Response(new Uint8Array(bytes),{headers:{...privateHeaders,'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition':`attachment; filename="${name}.xlsx"`}});
  }
  const lines=[`${data.cycle.name} · ${t('scope')}: ${scopeLabel}`,'',...table.map(row=>Object.values(row).filter(v=>v!==''&&v!==null).join('  |  '))];
  const bytes=await renderRewardSetupPdf(t('title'),lines);
  return new Response(new Uint8Array(bytes),{headers:{...privateHeaders,'Content-Type':'application/pdf','Content-Disposition':`attachment; filename="${name}.pdf"`}});
 }catch{return fail('The timeline export is unavailable.',500);}
}

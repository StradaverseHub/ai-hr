import {getTranslations} from 'next-intl/server';
import {requireModule} from '@/lib/authz';
import {scopedSession,getScopeIds} from '@/lib/scope';
import {todayInKualaLumpur} from '@/lib/hr-date';
import {rewardVisibleCompanies} from '@/packs/rewards/access-policy';
import {rewardHome} from '@/packs/rewards/home';
import {rewardHomeSort,sortRewardHomeRows} from '@/packs/rewards/home-model';
import {rewardDataAsAt} from '@/packs/rewards/data-sync-model';
import {makeWorkbook} from '@/packs/rewards/setup-workbook';

export const runtime='nodejs';

const privateHeaders={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const exportKeys=new Set(['bu','year','sort','dir']);

/** 182c7136 — Home › Companies › Export: the table in view (same read, scope, business unit, year and sort as the page)
 *  with its Reward year and Data as at columns. No pay figure. docs/adr/2026-11-30-reward-desk-home.md. */
export async function GET(request:Request){
 const fail=(message:string,status:number)=>new Response(message,{status,headers:privateHeaders});
 if(request.url.length>1000)return fail('Invalid export request.',400);
 const query=new URL(request.url).searchParams;
 if([...query].some(([key])=>!exportKeys.has(key)||query.getAll(key).length!==1))return fail('Invalid export request.',400);
 const year=query.get('year'),bu=query.get('bu'),dir=query.get('dir');
 if((year!==null&&!/^\d{4}$/.test(year))||(bu!==null&&(bu.length===0||bu.length>100))||(dir!==null&&dir!=='asc'&&dir!=='desc'))return fail('Invalid export request.',400);
 let home:Awaited<ReturnType<typeof rewardHome>>;
 try{
  await requireModule('rewards');
  const {s}=await scopedSession();
  const companies=await rewardVisibleCompanies(s),allowedIds=companies.map(c=>c.id);
  const scopeIds=companies.some(c=>c.wholeGroup)?allowedIds:await getScopeIds(allowedIds);
  home=await rewardHome(s,scopeIds,{businessUnit:bu,year:year?Number(year):null});
 }catch{return fail('The Companies export is unavailable.',403);}
 if(!home.rows.length||!home.cycle)return fail('The Companies export is unavailable.',403);
 try{
  const t=await getTranslations('rewardHome'),state=home.yearData?.state??'provisional',cycleYear=home.cycle.year;
  const rows=sortRewardHomeRows(home.rows,rewardHomeSort(query.get('sort')),dir==='desc'?'desc':'asc');
  const bytes=makeWorkbook(rows.map(row=>{const asAt=rewardDataAsAt(cycleYear,row.dataDate??null,state);return{
   [t('columns.company')]:row.company,[t('exportColumns.businessUnit')]:row.businessUnit,[t('columns.year')]:cycleYear,
   [t('columns.dataAsAt')]:asAt.date,[t('exportColumns.dataState')]:asAt.state==='legacy'?'':t(asAt.state==='final'?'final':'provisional'),
   [t('exportColumns.dataUsing')]:asAt.using??'',[t('columns.status')]:t(`stage.${row.stage}`),[t('columns.due')]:row.due??'',
   [t('columns.headcount')]:row.headcount,[t('columns.waiting')]:row.waiting?t('waitingChip'):'',
   [t('exportColumns.dataUpdated')]:row.dataUpdate?row.dataUpdate.changed:null,
  };}));
  return new Response(new Uint8Array(bytes),{headers:{...privateHeaders,
   'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
   'Content-Disposition':`attachment; filename="rewards-companies-${cycleYear}-${todayInKualaLumpur()}.xlsx"`}});
 }catch{return fail('The Companies export is unavailable.',500);}
}

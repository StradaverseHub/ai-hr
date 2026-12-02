import {getTranslations} from 'next-intl/server';
import {Button,tableWrapCls,tbodyCls,thCls,theadCls} from '@/components/ui';
import type {RewardAccessAdministration} from '@/packs/rewards/service';
import type {rewardPersonalPages} from '@/packs/rewards/access-policy';
import {HomePill} from '../../../rewards/home/pills';
import {beginRewardViewAsAction} from './policy-actions';

type UserLine={key:string;userId:string;name:string;email:string|null;role:string;scope:string[];wholeGroup:boolean;oldSetup:boolean;extra:string[];active:boolean};
const COMPANY_SCOPED=new Set(['bu','payroll','pbp','hr_admin']),UNIT_SCOPED=new Set(['bg','proxy_bg']);

/** Board f156ce40 — v42 Access · Users: one line per user and role with the companies or business units they cover, any
 * extra pages on top of the role, their status and View as; and the coverage banner. Read from the existing owners only:
 * review seats (reward_member, via rewardAccessAdministration), whole-group grants (app.reward_group_role_directory) and
 * personal pages (reward_page_grant). Changing a seat stays in the seat editor below (two-person custody, the self rule
 * and the last-holder guard are unchanged); View as keeps its own server checks. A user whose every seat has lapsed (a
 * leaver after their last working day, or an ended seat) shows as Inactive. */
export async function RewardAccessUsers({value,pages,selfUserId}:{value:RewardAccessAdministration;pages:Awaited<ReturnType<typeof rewardPersonalPages>>;selfUserId:string|null}){
 // 5785648f: whole-group Group Rewards, CTRO and EC come from the same access read (app.reward_access_group_holders).
 const directory=value.wholeGroup;
 const t=await getTranslations('rewardDeskAccess'),policy=await getTranslations('rewardAccessPolicy');
 const reviews=new Map(value.reviews.map(r=>[r.id,r])),names=new Map(value.users.map(u=>[u.id,u]));
 const companyName=new Map(value.reviews.map(r=>[r.companyId,r.company]));
 const lines=new Map<string,UserLine>();
 for(const m of value.members){
  const role=m.coversUserId?'proxy_bg':m.role,key=`${m.userId}:${role}`,review=reviews.get(m.unitId);
  const line=lines.get(key)??{key,userId:m.userId,name:m.name??m.email??t('users.unnamed'),email:m.email,role,scope:[],wholeGroup:false,oldSetup:role==='gr',extra:[],active:false};
  const label=review?(UNIT_SCOPED.has(role)?review.unit:review.company):null;
  if(label&&!line.scope.includes(label))line.scope.push(label);
  line.active||=!m.disabled;lines.set(key,line);
 }
 for(const g of directory){
  const key=`${g.userId}:${g.role}`,line=lines.get(key)??{key,userId:g.userId,name:g.name,email:g.email??names.get(g.userId)?.email??null,role:g.role,scope:[],wholeGroup:true,oldSetup:false,extra:[],active:false};
  line.wholeGroup=true;line.oldSetup=false;line.active||=g.active&&g.eligible;lines.set(key,line);
 }
 for(const p of pages){if(!p.active)continue;for(const line of lines.values())if(line.userId===p.userId){
  const label=`${policy(`permissions.${p.capability}`)} · ${companyName.get(p.companyId)??''}`.trim();if(!line.extra.includes(label))line.extra.push(label);}}
 const order=['bu','bg','proxy_bg','gr','ctro','ec','pbp','payroll','hr_admin'];
 const rows=[...lines.values()].sort((a,b)=>order.indexOf(a.role)-order.indexOf(b.role)||a.name.localeCompare(b.name));
 // Coverage banner: the latest cycle's companies without an active Company CEO and business units without an active BU CEO.
 const latest=value.reviews.filter(r=>r.kind==='annual').sort((a,b)=>b.year-a.year)[0]?.cycleId;
 const current=value.reviews.filter(r=>r.kind==='annual'&&r.cycleId===latest);
 const noCeo=[...new Set(current.filter(r=>r.coverage?.missing.includes('bu')).map(r=>r.company))].sort();
 const noBuCeo=[...new Set(current.filter(r=>r.coverage?.missing.includes('bg')).map(r=>r.unit))].sort();
 const gaps=[...noCeo.map(c=>t('users.noCompanyCeo',{company:c})),...noBuCeo.map(b=>t('users.noBuCeo',{unit:b}))];
 return<div className="space-y-3">
  <div role="status" className={`rounded-lg px-4 py-3 text-sm ${gaps.length?'bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-200':'bg-emerald-100 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-200'}`}>
   {gaps.length?<><b>{t('users.gaps',{count:gaps.length})}</b> {gaps.join(' · ')}</>:t('users.covered')}</div>
  <div className={`${tableWrapCls} bg-card`}><table className="w-full min-w-[860px] text-sm">
   <thead className={theadCls}><tr>{(['user','role','scope','extra','status'] as const).map(k=><th key={k} scope="col" className={thCls}>{t(`users.columns.${k}`)}</th>)}<th scope="col" className={thCls}><span className="sr-only">{t('users.columns.viewAs')}</span></th></tr></thead>
   <tbody className={tbodyCls}>{rows.map(line=><tr key={line.key} className="align-top">
    <th scope="row" className="px-3 py-3 text-left font-semibold">{line.name}{line.email&&line.email!==line.name&&<span className="block text-xs font-normal text-muted-foreground">{line.email}</span>}</th>
    <td className="px-3 py-3">{t(`roles.${line.role}`)}</td>
    <td className="px-3 py-3 text-[12.5px]">{line.wholeGroup?t('users.wholeGroup'):line.scope.join(', ')||'—'}
     {line.oldSetup&&<span className="block text-xs text-muted-foreground">{t('users.oldSetup')}</span>}
     {!line.wholeGroup&&COMPANY_SCOPED.has(line.role)&&line.scope.length>0&&<span className="block text-xs text-muted-foreground">{t('users.companies',{count:line.scope.length})}</span>}
     {!line.wholeGroup&&UNIT_SCOPED.has(line.role)&&line.scope.length>0&&<span className="block text-xs text-muted-foreground">{t('users.units',{count:line.scope.length})}</span>}</td>
    <td className="px-3 py-3 text-[12.5px]">{line.extra.join(', ')||'—'}</td>
    <td className="px-3 py-3"><HomePill tone={line.active?'ok':'mute'}>{t(line.active?'users.active':'users.inactive')}</HomePill></td>
    <td className="px-3 py-3 text-right">{line.active&&line.userId!==selfUserId&&<form action={beginRewardViewAsAction}><input type="hidden" name="userId" value={line.userId}/>
     <Button type="submit" size="sm" variant="outline" aria-label={t('users.viewAsFor',{name:line.name})}>{t('users.viewAs')}</Button></form>}</td>
   </tr>)}
   {!rows.length&&<tr><td colSpan={6} className="px-3 py-6 text-sm text-muted-foreground">{t('users.empty')}</td></tr>}</tbody></table></div>
  <p className="text-xs text-muted-foreground">{t('users.help')}</p>
 </div>;
}

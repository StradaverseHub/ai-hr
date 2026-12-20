import Link from 'next/link';
import {getLocale,getTranslations} from 'next-intl/server';
import {requireModule} from '@/lib/authz';
import {scopedSession} from '@/lib/scope';
import {Card,PageHeader,tableWrapCls,tbodyCls,thCls,theadCls} from '@/components/ui';
import {rewardRolePermissionGrid,RewardRolePermissionError} from '@/packs/rewards/role-permission-grid';
import {sql} from 'drizzle-orm';
import {withRewardsTenant} from '@/core/module-gate';
import {effectiveRewardLevel,rewardCellKey,rewardLevelRank,type RewardLevel} from '@/packs/rewards/access-policy-model';
import {rewardRulesPage} from '@/packs/rewards/limit-controls';
import {REWARD_MATRIX_CODES,REWARD_MATRIX_SEATS,REWARD_MATRIX_TONE,rewardApprovalMatrix,type RewardMatrixCycle} from '@/packs/rewards/approval-matrix-model';
import {HomePill} from '../../../rewards/home/pills';

const CYCLE_DOT:Record<RewardMatrixCycle,string>={yearEnd:'bg-primary',midYear:'bg-violet-500',adhoc:'bg-amber-500'};

/** Boards efe64e48 + f156ce40 — Reward Desk › Configuration › Approval Matrix (new), as v42's approvalMatrix(): the legend,
 * one row per recommendation by cycle (year-end, mid-year, ad hoc) with what each seat does, v42's notes, and "Applies to
 * every cycle". Read-only by design: the cells are derived from the routes the system enforces
 * (packs/rewards/approval-matrix-model.ts), so the page always shows the route that actually runs and no step can be
 * removed or reordered here. "Can override" follows the live Role permissions grid; access types are changed on
 * Access › Role permissions, and steps, due dates and returns on the approval route. Visible to whoever may read the Role
 * permissions grid (Group Rewards, and the CTRO and HR Admin readers that grid already admits); everyone else sees
 * "You don't have access". */
export default async function ApprovalMatrixPage(){
 await requireModule('rewards');const {s}=await scopedSession(),t=await getTranslations('rewardDeskApprovalMatrix'),roles=await getTranslations('rewardDeskApprovalMatrix.seats');
 let grid;
 try{grid=await rewardRolePermissionGrid(s);}
 catch(e){if(!(e instanceof RewardRolePermissionError))throw e;return<div className="space-y-3"><PageHeader title={t('title')}/><Card className="space-y-2 p-5"><h2 className="font-semibold">{t('noAccess')}</h2><p className="text-sm text-muted-foreground">{t('noAccessHelp')}</p></Card></div>;}
 // Board f156ce40 (8000): the page follows its own Role permissions row; Group Rewards holds it by default.
 const [own]=await withRewardsTenant(s,tx=>tx.execute<{level:string}>(sql`select app.reward_actor_page_level('approvalmatrix.view') as level`));
 if(rewardLevelRank((own?.level??'none') as RewardLevel)<1)return<div className="space-y-3"><PageHeader title={t('title')}/><Card className="space-y-2 p-5"><h2 className="font-semibold">{t('noAccess')}</h2><p className="text-sm text-muted-foreground">{t('noAccessHelp')}</p></Card></div>;
 const on=(role:'ctro'|'ec',capability:'override.annual'|'override.midyear')=>effectiveRewardLevel(role,capability,grid.matrix[rewardCellKey(role,capability)])==='full';
 const rows=rewardApprovalMatrix({annual:{ctro:on('ctro','override.annual'),ec:on('ec','override.annual')},offcycle:{ctro:on('ctro','override.midyear'),ec:on('ec','override.midyear')}});
 const rules=await rewardRulesPage(s,null),locale=await getLocale(),tag=locale==='en'?'en-GB':locale;
 const pct=(bp:number|null|undefined,fallback:number)=>((bp??fallback)/100).toLocaleString(tag,{maximumFractionDigits:2});
 const without=pct(rules?.values['increase.withoutPromotion'].value,1000),withPromotion=pct(rules?.values['increase.withPromotion'].value,3000);
 return<div className="w-full space-y-4">
  <PageHeader title={t('title')} description={t('description')}/>
  <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
   {REWARD_MATRIX_CODES.map(code=><HomePill key={code} tone={REWARD_MATRIX_TONE[code]}>{t(`codes.${code}`)}</HomePill>)}
   <span className="ml-auto">{t('visibleTo')}</span></div>
  <div className={`${tableWrapCls} bg-card`}><table className="w-full min-w-[980px] text-sm">
   <thead className={theadCls}><tr><th scope="col" className={`${thCls} w-[230px]`}>{t('columns.recommendation')}</th>
    {REWARD_MATRIX_SEATS.map(seat=><th key={seat} scope="col" className={thCls}>{roles(seat)}</th>)}<th scope="col" className={`${thCls} w-[250px]`}>{t('columns.notes')}</th></tr></thead>
   <tbody className={tbodyCls}>{(['yearEnd','midYear','adhoc'] as const).map(cycle=>[
    <tr key={cycle} className="bg-muted/60"><th colSpan={7} scope="colgroup" className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-[0.08em]">
     <span aria-hidden className={`mr-2 inline-block size-2 rounded-full align-middle ${CYCLE_DOT[cycle]}`}/>{t(`cycles.${cycle}`)}</th></tr>,
    ...rows.filter(r=>r.cycle===cycle).map(row=><tr key={`${cycle}:${row.key}`} className="align-top">
     <th scope="row" className="px-3 py-3 text-left font-bold">{t(`rows.${cycle}.${row.key}.label`)}</th>
     {REWARD_MATRIX_SEATS.map(seat=><td key={seat} className="px-3 py-3">{row.cells[seat].length
      ?<span className="flex flex-wrap gap-1">{row.cells[seat].map(code=><HomePill key={code} tone={REWARD_MATRIX_TONE[code]}>{t(`codes.${code}`)}</HomePill>)}</span>
      :<span className="text-muted-foreground">—</span>}</td>)}
     <td className="px-3 py-3 text-[12.5px] text-muted-foreground">{t(`rows.${cycle}.${row.key}.note`)}</td>
    </tr>)])}</tbody></table></div>
  {/* Board 44c00a5d: Full on this row (Group Rewards, CTRO, HR Admin) changes everything that is not fixed: the
      override switches and access types on Access › Role permissions. The approval order stays fixed. */}
  {own?.level==='full'&&<p role="note" className="rounded-lg border border-border px-3.5 py-3 text-sm">{t('editable')} <Link href="/admin/rewards/access?tab=roles" className="font-semibold text-primary hover:underline">{t('editLink')} ›</Link></p>}
  <p className="text-[12.5px] text-muted-foreground">{t('fixed')} <Link href="/admin/rewards/access?tab=roles" className="font-semibold text-primary hover:underline">{t('accessLink')} ›</Link> {t('routeNote')}</p>
  <div className="flex flex-wrap items-baseline justify-between gap-2 px-1 pt-2 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground"><h2>{t('governance.title')}</h2></div>
  <Card className="divide-y divide-border px-5 py-1 text-sm">
   {(['own','reason','override','exceptions','logged'] as const).map(k=><p key={k} className="py-3">{t(`governance.${k}`,{without,with:withPromotion})}</p>)}
  </Card>
 </div>;
}

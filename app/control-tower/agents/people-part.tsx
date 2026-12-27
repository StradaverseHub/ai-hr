import type { ReactNode } from 'react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { bulkAssistantDepartments, previewBulkAssistantAccess, type AiAllowanceUse, type AiManagementAllowanceUser, type BulkAssistantPreview } from '@/core/ai-management';
import { AI_FEATURES } from '@/lib/ai/features';
import { ActionButton } from '@/components/ui/action-button';
import { Card, SectionHeader, btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { Fold } from '@/components/ai-centre/fold';
import { applyBulkAssistantAction, clearGroupAllowanceAction, clearUserAllowanceAction, setAiAllowanceAction, setAiFeatureCapAction, setAssistantPermissionAction, setGroupAllowanceAction } from './actions';
import { AI_SETTINGS_PAGE, aiSettingsHref } from './sections';
import { foldOpen, formGrid, type PartInput } from './parts';

/** AI settings › Who can use AI. The people who can use Ask, a search for anyone else, and one press to give or remove it.
 * Limits wait behind headings, and a list of companies or features shows only the ones with a limit, near one, or chosen:
 * a group of 70 companies opens as a short page. A company administrator sees the limits of the companies they administer. */
export async function PeoplePart({session:s,view,search:sp,words}:PartInput) {
  if(view.section!=='allowances')return null;
  const {t,ts,numbers,meters,limitFields} = words;
  const query = sp.q??'';
  const capFeatures = view.mayWriteUsers ? AI_FEATURES.filter(feature=>feature.setting===null) : [];
  const capLevel = (used:number,limit:number|null) => limit==null?null:used>=limit?'at' as const:used>=limit*0.8?'near' as const:null;
  const featureCapRow = (feature:typeof capFeatures[number]) => {
    const policy = view.policies.find(p=>p.scopeKey===`feature:${feature.id}`), activity = view.usage.find(u=>u.feature_id===feature.id);
    const daily = Number(activity?.daily_requests??0), recorded = Number(activity?.monthly_tokens??0), held = Number(activity?.held_tokens??0);
    const use:AiAllowanceUse = {daily:{used:daily,limit:policy?.dailyRequests??null,level:capLevel(daily,policy?.dailyRequests??null)},tokens:{used:recorded+held,limit:policy?.monthlyTokens??null,level:capLevel(recorded+held,policy?.monthlyTokens??null)},recorded,held,enabled:policy?.enabled!==false,maxConcurrent:policy?.maxConcurrent??null};
    const label = t(`features.${feature.id}`);
    return <li key={feature.id} id={`ai-feature-cap-${feature.id}`} className="scroll-mt-24 py-3">
      <form action={setAiFeatureCapAction} className={formGrid}>
        <input type="hidden" name="feature" value={feature.id}/>
        <div className="min-w-0 md:col-span-2 xl:col-span-1"><p className="break-words font-medium">{label}</p>{meters(use)}</div>
        <label className="text-xs">{t('daily')}<input aria-label={`${label} · ${t('daily')}`} className={`${inputCls} mt-1`} type="number" min="0" max="1000000" step="1" name="dailyRequests" defaultValue={use.daily.limit??''} placeholder={t('unlimited')}/></label>
        <label className="text-xs">{t('monthly')}<input aria-label={`${label} · ${t('monthly')}`} className={`${inputCls} mt-1`} type="number" min="0" max="1000000000000" step="1" name="monthlyTokens" defaultValue={use.tokens.limit??''} placeholder={t('unlimited')}/></label>
        <label className="text-xs">{t('concurrent')}<input aria-label={`${label} · ${t('concurrent')}`} className={`${inputCls} mt-1`} type="number" min="0" max="1000000" step="1" name="maxConcurrent" defaultValue={use.maxConcurrent??''} placeholder={t('unlimited')}/></label>
        <span aria-hidden className="hidden xl:block"/>
        <ActionButton className={btnPrimary} type="submit">{t('save')}</ActionButton>
      </form>
    </li>;
  };
  const companyRow = (c:typeof view.companies[number]) => <li key={c.id} id={`ai-company-${c.id}`} className="scroll-mt-24 py-3">
    <form action={setAiAllowanceAction} className={formGrid}>
      <input type="hidden" name="q" value={query}/><input type="hidden" name="kind" value="company"/><input type="hidden" name="subjectId" value={c.id}/>
      <div className="min-w-0 md:col-span-2 xl:col-span-1"><p className="break-words font-medium">{c.label}</p>{meters(c)}{(c.blocked>0||c.failed>0)&&<p className="text-xs text-muted-foreground">{t('exceptions',{blocked:numbers(c.blocked),failed:numbers(c.failed)})}</p>}</div>
      {limitFields(c.label,c)}
    </form>
  </li>;
  const userRow = (u:AiManagementAllowanceUser) => <li key={u.id} id={`ai-user-${u.id}`} className="flex scroll-mt-24 flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
    <label className="flex min-w-0 flex-1 basis-40 items-center gap-3 pointer-coarse:min-h-11"><input type="checkbox" form="ai-bulk-selected" name="bulkUser" value={u.id} aria-label={t('bulkSelect',{name:u.label})} className="size-4 shrink-0"/><span className="min-w-0 break-words font-medium">{u.label}</span></label>
    <form action={setAssistantPermissionAction} className="ml-auto flex items-center gap-3">
      {/* Someone whose access is removed leaves this list, so the page returns searching for them: one press gives it back. */}
      <input type="hidden" name="userId" value={u.id}/><input type="hidden" name="q" value={query||(u.assistantGranted?u.label:'')}/><input type="hidden" name="enabled" value={String(!u.assistantGranted)}/>
      {/* Without a search everyone here can use Ask, as the heading says. */}
      {query&&<span className={u.assistantGranted?'text-emerald-700 dark:text-emerald-300':'text-muted-foreground'}>{ts(u.assistantGranted?'people.can':'people.cannot')}</span>}
      <ActionButton type="submit" className={btnGhost} aria-label={`${u.label} · ${ts(u.assistantGranted?'people.remove':'people.give')}`}>{ts(u.assistantGranted?'people.remove':'people.give')}</ActionButton>
    </form>
    <details className="basis-full pl-7" open={sp.person===u.id}>
      <summary className="w-fit cursor-pointer text-xs text-muted-foreground pointer-coarse:min-h-11 pointer-coarse:py-3">{ts('people.limits')}{u.source&&<> · {u.source==='group'&&u.group?t('sourceGroup',{group:groupLabel(u.group.scopeKey)}):t(u.source==='individual'?'sourceIndividual':'sourceDefault')}</>}</summary>
      {meters(u)}
      {/* A login following the default is prefilled with the default's values: saving it creates an individual copy, never an accidental "no cap". */}
      <form action={setAiAllowanceAction} className={`mt-2 ${formGrid}`}>
        <input type="hidden" name="q" value={query}/><input type="hidden" name="kind" value="user"/><input type="hidden" name="subjectId" value={u.id}/>
        {limitFields(u.label,u)}
      </form>
      {u.source==='individual'&&<form action={clearUserAllowanceAction} className="mt-1">
        <input type="hidden" name="userId" value={u.id}/><input type="hidden" name="q" value={query}/>
        <ActionButton type="submit" className="min-h-9 text-xs font-medium text-primary hover:underline" aria-label={`${u.label} · ${t('useDefault')}`}>{t('useDefault')}</ActionButton>
      </form>}
    </details>
  </li>;
  // Bulk access (group administrators): a GET review shows the count first; only the confirmed POST writes. The scope comes
  // from closed controls and is re-derived by the owner.
  const bulkEnabled = sp.bulk==='grant' ? true : sp.bulk==='revoke' ? false : null;
  const bulkUsers = (Array.isArray(sp.bulkUser) ? sp.bulkUser : sp.bulkUser ? [sp.bulkUser] : []).slice(0,50);
  const [whoKind, whoId] = (sp.bulkWho ?? '').split(':');
  const bulkScope = whoKind==='company' ? {kind:'company',companyId:whoId} : whoKind==='department' ? {kind:'department',departmentId:whoId}
    : whoKind==='role' ? {kind:'role',role:whoId} : whoKind==='search' ? {kind:'search',q:sp.q??''} : bulkUsers.length ? {kind:'users',userIds:bulkUsers} : null;
  let bulkPreview: BulkAssistantPreview | 'invalid' | null = null;
  if (view.mayWriteUsers && bulkEnabled!==null && bulkScope) {
    try { bulkPreview = await previewBulkAssistantAccess(s, bulkScope, bulkEnabled); } catch { bulkPreview = 'invalid'; }
  }
  const departments = view.mayWriteUsers ? await bulkAssistantDepartments(s).catch(()=>[]) : [];
  const roleLabels = await getTranslations('reports.permRole');
  const ROLES = ['employee','manager','hr_admin','super_admin','payroll_partner','performance_comp_partner','performance_partner'] as const;
  const groupLabel = (scopeKey:string) => {
    const [kind, subject] = [scopeKey.slice(0, scopeKey.indexOf(':')), scopeKey.slice(scopeKey.indexOf(':') + 1)];
    if (kind==='group_role') return t('groupRole',{name:(ROLES as readonly string[]).includes(subject)?roleLabels(subject as typeof ROLES[number]):subject});
    if (kind==='group_company') return t('groupCompany',{name:view.companies.find(c=>c.id===subject)?.label??t('groupUnknown')});
    return t('groupDepartment',{name:departments.find(d=>d.id===subject)?.label??t('groupUnknown')});
  };
  const defaultUse = {daily:{used:0,limit:view.userDefault?.dailyRequests??null,level:null},tokens:{used:0,limit:view.userDefault?.monthlyTokens??null,level:null},enabled:view.userDefault?.enabled!==false,maxConcurrent:view.userDefault?.maxConcurrent??null};
  const {users,moreUsers,matching} = view.allowances, attention = view.attention;
  // A company or feature is listed when it has a limit, is near one, or was chosen in the picker below the list.
  const limited = (c:typeof view.companies[number]) => view.policies.some(p=>p.scopeKey===`company:${c.id}`)||attention.companies.some(a=>a.id===c.id)||c.id===sp.company;
  const few = view.companies.length<=5, companies = few ? view.companies : view.companies.filter(limited), otherCompanies = view.companies.filter(c=>!companies.includes(c));
  const caps = capFeatures.filter(feature=>view.policies.some(p=>p.scopeKey===`feature:${feature.id}`&&(p.dailyRequests!==null||p.monthlyTokens!==null||p.maxConcurrent!==null))||feature.id===sp.cap), otherCaps = capFeatures.filter(feature=>!caps.includes(feature));
  const personLimits = view.groups.length+(view.userDefault?1:0);
  const picker = (name:'company'|'cap',fold:'company-limits'|'feature-limits',label:string,options:readonly {id:string;label:string}[]) => options.length>0&&<form method="get" action={`${AI_SETTINGS_PAGE}#${fold}`} className="flex flex-wrap items-end gap-3 py-3" data-limit-picker={name}>
    <input type="hidden" name="show" value="people"/><input type="hidden" name="open" value={fold}/>{query&&<input type="hidden" name="q" value={query}/>}
    <label className="min-w-0 text-xs">{label}<select name={name} required defaultValue="" className={`${inputCls} mt-1 min-w-56`}><option value="" disabled>{ts('people.choose')}</option>{options.map(o=><option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
    <ActionButton type="submit" className={btnGhost}>{ts('people.open')}</ActionButton>
  </form>;
  // The whole list is on the page and the administrator reading it is not on it.
  const withoutAccess = !!s.userId&&!query&&!moreUsers&&!users.some(u=>u.id===s.userId);
  const overall = view.allowances.legacyBudget;
  const attentionRow = (key:string,label:string,href:string,why:ReactNode) => <li key={key} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2"><Link href={href} className="min-w-0 break-words text-primary hover:underline">{label}</Link>{why}</li>;
  const attentionRows = [...attention.companies.map(c=>attentionRow('company-'+c.id,c.label,aiSettingsHref('people',{anchor:`#ai-company-${c.id}`}),meters(c))),
    ...attention.users.map(u=>attentionRow('user-'+u.id,u.label,aiSettingsHref('people',{q:u.label,anchor:'#user-limits'}),meters(u))),
    ...attention.blocked.map(b=>attentionRow('blocked-'+b.id,b.label,aiSettingsHref('people',{q:b.label,anchor:'#user-limits'}),<p className="text-xs text-muted-foreground">{t('blockedToday',{count:b.count})}{b.reason&&` · ${t(`reasons.${b.reason}`)}`}</p>))];
  return <div className="space-y-4" data-settings-part="people">
    {attentionRows.length>0&&<Card id="ai-attention" className="p-4 text-sm"><h2 className="font-semibold">{t('attention')}</h2>
      <ul className="mt-1 divide-y divide-border">{attentionRows.slice(0,5)}</ul>
      {attentionRows.length>5&&<details><summary className="w-fit cursor-pointer text-xs text-muted-foreground pointer-coarse:min-h-11 pointer-coarse:py-3">{ts('people.attentionMore',{count:attentionRows.length-5})}</summary><ul className="divide-y divide-border border-t border-border">{attentionRows.slice(5)}</ul></details>}
    </Card>}
    {view.mayWriteUsers&&<Card id="user-limits" className="scroll-mt-24 p-4">
      <SectionHeader title={ts('people.title')}/>
      <p className="mt-1 text-sm text-muted-foreground" data-people-count>{query?ts('people.found',{count:matching,q:query}):ts('people.count',{count:matching})}</p>
      <form method="get" action={`${AI_SETTINGS_PAGE}#user-limits`} className="mt-3 flex max-w-lg flex-wrap items-center gap-2"><input type="hidden" name="show" value="people"/>
        <label className="min-w-40 flex-1"><span className="sr-only">{ts('people.search')}</span><input name="q" defaultValue={query} placeholder={ts('people.search')} className={inputCls}/></label><ActionButton className={btnGhost}>{t('search')}</ActionButton>
        {query&&<Link href={aiSettingsHref('people')} className="inline-flex min-h-11 items-center px-2 text-sm text-primary hover:underline">{ts('people.clear')}</Link>}</form>
      {withoutAccess&&<form action={setAssistantPermissionAction} className="mt-3 flex flex-wrap items-center gap-3 text-sm" data-give-self>
        <input type="hidden" name="userId" value={s.userId??''}/><input type="hidden" name="enabled" value="true"/>
        <span>{ts('people.self')}</span><ActionButton type="submit" className={btnGhost}>{ts('people.giveSelf')}</ActionButton>
      </form>}
      {users.length>0&&<ul className="mt-2 divide-y divide-border">{users.map(userRow)}</ul>}
      {moreUsers&&<p className="text-xs text-muted-foreground">{ts('people.more')}</p>}
      {users.length>1&&<form id="ai-bulk-selected" method="get" action={`${AI_SETTINGS_PAGE}#ai-bulk`} className="mt-3 flex flex-wrap items-end gap-3 text-xs">
        <input type="hidden" name="show" value="people"/><input type="hidden" name="open" value="ai-bulk"/>{query&&<input type="hidden" name="q" value={query}/>}
        <label>{ts('people.ticked')}<select name="bulk" defaultValue={query?'grant':'revoke'} className={`${inputCls} mt-1`}><option value="grant">{ts('people.give')}</option><option value="revoke">{ts('people.remove')}</option></select></label>
        <ActionButton type="submit" className={btnGhost}>{t('bulkReviewButton')}</ActionButton>
        {query&&<ActionButton type="submit" name="bulkWho" value="search" className={btnGhost}>{t('bulkAllMatching',{q:query})}</ActionButton>}
      </form>}
    </Card>}
    {view.mayWriteUsers&&<Fold id="ai-bulk" className="scroll-mt-24" heading={ts('people.many')} open={foldOpen(sp,'ai-bulk')}><div className="p-4">
        {bulkPreview && bulkEnabled!==null && bulkScope && <div role="region" aria-label={t('bulkReview')} className="mb-4 rounded-md border border-primary/40 bg-primary/5 p-3 text-sm">
          {bulkPreview==='invalid' ? <p role="alert">{t('bulkInvalid')}</p> : <>
            <p className="font-medium">{bulkPreview.changing===0 ? t('bulkNothing') : t(bulkEnabled?'bulkConfirmGrant':'bulkConfirmRevoke',{count:bulkPreview.changing})}</p>
            <p className="mt-1 text-xs text-muted-foreground">{t('bulkMatched',{matched:bulkPreview.matched,changing:bulkPreview.changing})}</p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              {bulkPreview.changing>0&&<form action={applyBulkAssistantAction}><input type="hidden" name="scope" value={JSON.stringify(bulkScope)}/><input type="hidden" name="enabled" value={String(bulkEnabled)}/><input type="hidden" name="confirmed" value={bulkPreview.changing}/><ActionButton type="submit" className={btnPrimary}>{t(bulkEnabled?'bulkConfirmGrantButton':'bulkConfirmRevokeButton',{count:bulkPreview.changing})}</ActionButton></form>}
              <Link href={aiSettingsHref('people',{q:query,anchor:'#ai-bulk'})} className="py-2 text-sm font-medium text-primary hover:underline">{t('bulkCancel')}</Link>
            </div></>}
        </div>}
        <form method="get" action={`${AI_SETTINGS_PAGE}#ai-bulk`} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="show" value="people"/><input type="hidden" name="open" value="ai-bulk"/>{query&&<input type="hidden" name="q" value={query}/>}
          <label className="text-xs">{t('bulkWho')}<select name="bulkWho" required defaultValue="" className={`${inputCls} mt-1 min-w-56`}>
            <option value="" disabled>{t('bulkChoose')}</option>
            <optgroup label={t('bulkCompany')}>{view.companies.map(c=><option key={c.id} value={`company:${c.id}`}>{c.label}</option>)}</optgroup>
            {departments.length>0&&<optgroup label={t('bulkDepartment')}>{departments.map(d=><option key={d.id} value={`department:${d.id}`}>{d.label}</option>)}</optgroup>}
            <optgroup label={t('bulkRole')}>{ROLES.map(r=><option key={r} value={`role:${r}`}>{roleLabels(r)}</option>)}</optgroup>
          </select></label>
          <label className="text-xs">{t('bulkChange')}<select name="bulk" defaultValue="grant" className={`${inputCls} mt-1`}><option value="grant">{ts('people.give')}</option><option value="revoke">{ts('people.remove')}</option></select></label>
          <ActionButton type="submit" className={btnGhost}>{t('bulkReviewButton')}</ActionButton>
        </form>
    </div></Fold>}
    {view.mayWriteUsers&&<Fold id="person-limits" className="scroll-mt-24" heading={ts('people.eachPerson')} note={personLimits?ts('people.set',{count:personLimits}):ts('people.noLimit')} open={foldOpen(sp,'person-limits')}><div className="divide-y divide-border px-4">
      <section aria-labelledby="ai-user-default" className="py-4">
        <h3 id="ai-user-default" className="scroll-mt-24 text-sm font-medium">{t('defaultAllowance')}</h3>
        <form action={setAiAllowanceAction} className={`mt-2 ${formGrid}`}>
          <input type="hidden" name="q" value={query}/><input type="hidden" name="kind" value="user_default"/>
          {limitFields(t('defaultAllowance'),defaultUse)}
        </form>
      </section>
      <section id="ai-groups" aria-labelledby="ai-groups-heading" className="scroll-mt-24 py-4">
        <h3 id="ai-groups-heading" className="text-sm font-medium">{t('groupsTitle')}</h3>
        {view.groups.length>0&&<ul className="mt-2 divide-y divide-border">{view.groups.map(g=>{const key=`${g.kind}|${g.kind==='group_role'?g.scopeKey.slice('group_role:'.length):g.subjectId}`;const label=groupLabel(g.scopeKey);return <li key={g.scopeKey} id={`ai-group-${g.scopeKey.replace(/[^a-z0-9_-]/gi,'-')}`} className="scroll-mt-24 py-3">
          <form action={setGroupAllowanceAction} className={formGrid}>
            <input type="hidden" name="group" value={key}/>
            <div className="min-w-0 md:col-span-2 xl:col-span-1"><p className="break-words text-sm font-medium">{label}</p></div>
            {limitFields(label,{daily:{used:0,limit:g.dailyRequests,level:null},tokens:{used:0,limit:g.monthlyTokens,level:null},enabled:g.enabled,maxConcurrent:g.maxConcurrent??null})}
          </form>
          <form action={clearGroupAllowanceAction} className="mt-2"><input type="hidden" name="group" value={key}/><ActionButton type="submit" className="text-xs font-medium text-primary hover:underline" aria-label={`${label} · ${t('groupRemove')}`}>{t('groupRemove')}</ActionButton></form>
        </li>;})}</ul>}
        <form action={setGroupAllowanceAction} className={`mt-3 ${formGrid}`}>
          <label className="min-w-0 text-xs md:col-span-2 xl:col-span-1">{t('groupAdd')}<select name="group" required defaultValue="" className={`${inputCls} mt-1 w-full`}>
            <option value="" disabled>{t('bulkChoose')}</option>
            {departments.length>0&&<optgroup label={t('bulkDepartment')}>{departments.map(d=><option key={d.id} value={`group_department|${d.id}`}>{d.label}</option>)}</optgroup>}
            <optgroup label={t('bulkCompany')}>{view.companies.map(c=><option key={c.id} value={`group_company|${c.id}`}>{c.label}</option>)}</optgroup>
            <optgroup label={t('bulkRole')}>{ROLES.map(r=><option key={r} value={`group_role|${r}`}>{roleLabels(r)}</option>)}</optgroup>
          </select></label>
          {limitFields(t('groupAdd'),{daily:{used:0,limit:null,level:null},tokens:{used:0,limit:null,level:null},enabled:true,maxConcurrent:null})}
        </form>
        <p className="mt-2 text-xs text-muted-foreground">{ts('people.order')}</p>
      </section>
    </div></Fold>}
    <Fold id="company-limits" className="scroll-mt-24" heading={ts('people.company')} note={ts('people.set',{count:view.companies.filter(c=>view.policies.some(p=>p.scopeKey===`company:${c.id}`)).length})} open={foldOpen(sp,'company-limits')||!view.mayWriteUsers}><div className="px-4 py-1">
      {view.companies.length===0&&<p className="py-3 text-sm text-muted-foreground">{t('noCompanies')}</p>}
      {companies.length>0&&<ul className="divide-y divide-border">{companies.map(companyRow)}</ul>}
      {picker('company','company-limits',ts('people.pickCompany'),otherCompanies)}
      <p className="pb-3 text-xs text-muted-foreground" data-shared-use>{ts('people.shared')} {ts('people.reserved')}</p>
    </div></Fold>
    {capFeatures.length>0&&<Fold id="feature-limits" className="scroll-mt-24" heading={ts('people.feature')} note={ts('people.set',{count:caps.filter(feature=>view.policies.some(p=>p.scopeKey===`feature:${feature.id}`)).length})} open={foldOpen(sp,'feature-limits')}><div className="px-4 py-1">
      {caps.length>0&&<ul className="divide-y divide-border">{caps.map(featureCapRow)}</ul>}
      {picker('cap','feature-limits',ts('people.pickFeature'),otherCaps.map(feature=>({id:feature.id,label:t(`features.${feature.id}`)})))}
    </div></Fold>}
    {overall&&<p className="text-sm" data-overall-limit>{ts('people.overall',{daily:numbers(overall.daily),tokens:numbers(overall.monthly)})}</p>}
    <p className="text-xs text-muted-foreground">{ts('people.note')} {ts('people.scope')}</p>
  </div>;
}

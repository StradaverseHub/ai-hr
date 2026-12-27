import { getFormatter, getTranslations } from 'next-intl/server';
import type { SessionContext } from '@/db/client';
import type { AiAllowanceUse, AiManagementPageView, AiUsageSummary } from '@/core/ai-management';
import { isZeroCapped } from '@/core/ai-zero-cap';
import { ActionButton } from '@/components/ui/action-button';
import { Badge, btnPrimary, inputCls } from '@/components/ui';
import { usdDisplay } from './usd-display';
import type { SettingsFold } from './sections';

export type AiManagementSearch = {show?:string;open?:string;company?:string;cap?:string;person?:string;refused?:string;saved?:string;q?:string;refresh?:string;runs?:string;feature?:string;planning?:string;bulk?:string;bulkWho?:string;bulkUser?:string|string[];from?:string;to?:string;page?:string;worker?:string;
  /** AI-native S7: the helper runs list on History (./helpers-section.tsx): its company filter and keyset cursor. */
  helperCompany?:string|string[];helpersBefore?:string|string[];helpersBeforeId?:string|string[]};

/** What every part of AI settings is given: who asks, what the address says, and the one read of the page. */
export type PartInput = Readonly<{session:SessionContext;view:AiManagementPageView;search:AiManagementSearch;words:SettingsWords}>;
export type SettingsWords = Awaited<ReturnType<typeof settingsWords>>;

/** The words, amounts and limit fields the parts share. */
export async function settingsWords() {
  const [t, ts, f] = await Promise.all([getTranslations('aiManagement'), getTranslations('aiCentre.settings'), getFormatter()]);
  const numbers = (value:unknown) => f.number(Number(value??0));
  const compact = (value:number) => f.number(value,{notation:'compact',maximumFractionDigits:1});
  // Display only: stored nano-USD stays exact. Unknown is never shown as zero; a non-zero amount is never shown as US$0.00.
  const usd = (nanos:string|null) => { const d = usdDisplay(nanos); return d.kind==='unknown'?t('spendUnknown'):d.kind==='belowCent'?t('spendBelowCent'):t('spendUsd',{amount:f.number(d.value,{minimumFractionDigits:2,maximumFractionDigits:2})}); };
  /** Usage against the cap that admission applies: requests today, and recorded plus reserved tokens this month. */
  const meters = (u:AiAllowanceUse) => {
    const level = u.daily.level==='at'||u.tokens.level==='at'?'at':u.daily.level??u.tokens.level;
    return <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <span>{u.daily.limit==null?t('requestsNoCap',{used:numbers(u.daily.used)}):t('requestsOfLimit',{used:numbers(u.daily.used),limit:numbers(u.daily.limit)})}</span>
      <span aria-hidden>·</span>
      <span>{u.tokens.limit==null?t('tokensNoCap',{used:compact(u.tokens.used)}):t('tokensOfLimit',{used:compact(u.tokens.used),limit:compact(u.tokens.limit)})}{u.held>0&&` (${t('heldIncluded',{held:compact(u.held)})})`}</span>
      {!u.enabled?<Badge>{t('paused')}</Badge>:isZeroCapped(u)?<Badge variant="danger">{t('zeroCapPaused')}</Badge>:level&&<Badge variant={level==='at'?'danger':'warning'}>{t(`levels.${level}`)}</Badge>}
    </p>;
  };
  const limitFields = (label:string,u:Pick<AiAllowanceUse,'daily'|'tokens'|'enabled'|'maxConcurrent'>) => <>
    <label className="text-xs">{t('daily')}<input aria-label={`${label} · ${t('daily')}`} className={`${inputCls} mt-1`} type="number" min="0" max="1000000" step="1" name="dailyRequests" defaultValue={u.daily.limit??''} placeholder={t('unlimited')}/></label>
    <label className="text-xs">{t('monthly')}<input aria-label={`${label} · ${t('monthly')}`} className={`${inputCls} mt-1`} type="number" min="0" max="1000000000000" step="1" name="monthlyTokens" defaultValue={u.tokens.limit??''} placeholder={t('unlimited')}/></label>
    <label className="text-xs">{t('concurrent')}<input aria-label={`${label} · ${t('concurrent')}`} className={`${inputCls} mt-1`} type="number" min="0" max="1000000" step="1" name="maxConcurrent" defaultValue={u.maxConcurrent??''} placeholder={t('unlimited')}/></label>
    <label className="text-xs">{t('access')}<select aria-label={`${label} · ${t('access')}`} name="enabled" defaultValue={String(u.enabled)} className={`${inputCls} mt-1`}><option value="true">{t('allowed')}</option><option value="false">{t('paused')}</option></select></label>
    <ActionButton actionKind="saving" className={btnPrimary} type="submit">{t('save')}</ActionButton>
  </>;
  const use = (row?:Partial<AiUsageSummary>) => <span className="text-xs text-muted-foreground">{ts('on.used',{count:Number(row?.daily_requests??0),tokens:compact(Number(row?.monthly_tokens??0))})}</span>;
  return {t,ts,f,numbers,compact,usd,meters,limitFields,use};
}
export const formGrid = 'grid items-end gap-3 md:grid-cols-2 xl:grid-cols-[minmax(10rem,1fr)_minmax(7rem,10rem)_minmax(8rem,12rem)_minmax(7rem,10rem)_minmax(6rem,8rem)_auto]';
/** One row of limits outside a card: a heading's rows are lists inside its fold. */
export const foldOpen = (search:AiManagementSearch,fold:SettingsFold) => search.open===fold;

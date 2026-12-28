import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import {Card} from '@/components/ui';

/** AI v2 W11 — where administrators find the protected case route (ADR-0173). A static link: the card reads no case,
 * no handler and nothing else, so it can sit on a page every administrator opens. My Profile offered a second card for
 * a person's own cases until 28 Dec 2026 (07c1e459). */
const linkCls='inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline';

/** Data privacy: the administrators' designation of case handlers. */
export async function PrivateCaseHandlersCard(){
 const t=await getTranslations('privateCases');
 return <Card className="flex flex-wrap items-center justify-between gap-3 p-4"><div className="min-w-0"><h2 className="text-sm font-semibold">{t('privacyCard.title')}</h2>
  <p className="mt-1 text-sm text-muted-foreground">{t('privacyCard.help')}</p></div><Link href="/admin/privacy/case-handlers" className={linkCls}>{t('privacyCard.link')}</Link></Card>;
}

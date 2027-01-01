import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { SessionContext } from '@/db/client';
import { opensJoiners } from '@/packs/performance/onehr/joiners-service';
import { isSuperSession } from '@/packs/performance/onehr/role-admin-service';

/** The admin pages with no other door on Home or Setup. A link opens nothing: each page checks its own access. */
export async function AdminPageLinks({ session }: { session: SessionContext }) {
  const [joinersOpen, t, joiners, dataCheck] = await Promise.all([opensJoiners(session), getTranslations('onehrSetup'), getTranslations('onehr.joiners'), getTranslations('onehr.dataCheck')]);
  const links = [
    ...(joinersOpen ? [{ href: '/performance/people/joiners', title: joiners('title') }] : []),
    ...(isSuperSession(session) ? [
      { href: '/performance/people/data-check', title: dataCheck('title') },
      { href: '/performance/onehr/imports', title: t('pages.imports') },
      { href: '/performance/onehr/imports/check', title: t('pages.importCheck') },
      { href: '/performance/emails', title: t('pages.emails') },
    ] : []),
  ];
  return links.map((link) => (
    <Link key={link.href} href={link.href} className="flex min-h-11 items-center rounded-lg border border-border px-5 py-4 font-medium text-primary">{link.title}</Link>
  ));
}

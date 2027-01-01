import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { SessionContext } from '@/db/client';
import { isAdmin } from '@/lib/authz';
import { gradehAdminTab } from '@/packs/performance/onehr/gradeh-people-service';
import { mayReadFeedback } from '@/packs/performance/onehr/journey-feedback-report';
import { opensJoiners } from '@/packs/performance/onehr/joiners-service';
import { isSuperSession } from '@/packs/performance/onehr/role-admin-service';

/** The admin pages with no other door on Home or Setup. A link opens nothing: each page checks its own access. */
export async function AdminPageLinks({ session }: { session: SessionContext }) {
  const [joinersOpen, gradeh, readsFeedback, audit, t, joiners, dataCheck, signinHelp] = await Promise.all([opensJoiners(session), gradehAdminTab(session),
    isAdmin(session) ? mayReadFeedback(session) : false, getTranslations('admin.audit'), getTranslations('onehrSetup'), getTranslations('onehr.joiners'), getTranslations('onehr.dataCheck'), getTranslations('signinHelp')]);
  const links = [
    ...(joinersOpen ? [{ href: '/performance/people/joiners', title: joiners('title') }] : []),
    ...(gradeh ? [{ href: '/performance/gradeh', title: t('pages.gradehPeople') }] : []),
    ...(readsFeedback ? [{ href: '/admin/audit/feedback', title: audit('feedback.link') }] : []),
    ...(isSuperSession(session) ? [
      { href: '/performance/people/data-check', title: dataCheck('title') },
      { href: '/performance/onehr/imports', title: t('pages.imports') },
      { href: '/performance/onehr/imports/check', title: t('pages.importCheck') },
      { href: '/performance/emails', title: t('pages.emails') },
      { href: '/performance/onehr/signin-help', title: signinHelp('admin.title') },
      { href: '/admin/audit/usage', title: audit('usage.link') },
      { href: '/admin/audit/ai-use', title: audit('aiUse.link') },
    ] : []),
  ];
  return links.map((link) => (
    <Link key={link.href} href={link.href} className="flex min-h-11 items-center rounded-lg border border-border px-5 py-4 font-medium text-primary">{link.title}</Link>
  ));
}

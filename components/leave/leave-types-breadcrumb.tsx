'use client';
/**
 * 5bd47b9c stage 1 — the breadcrumb (Leave / Settings / Leave Types) in the leave type screen's compact top line on
 * large screens. It reads the same trail the shell's breadcrumb does (lib/navigation/breadcrumbs), from the same nav
 * index, so the two can never name the page differently. The Atelier theme already draws that trail in the shell,
 * so it is not repeated there.
 */
import { Fragment } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { resolveBreadcrumbTrail } from '@/lib/navigation/breadcrumbs';
import { useNavIndex } from '@/components/nav-index-context';
import { useUiTheme } from '@/components/ui-theme-context';

/**
 * The page passes its own address. It is mounted on one server page only, which knows its route and search
 * parameters, so this needs no URL hooks (and renders wherever that page renders, without a navigation context).
 */
export function LeaveTypesBreadcrumb({ pathname, search = '' }: { pathname: string; search?: string }) {
  const { active, entries } = useNavIndex();
  const t = useTranslations();
  const tTop = useTranslations('topbar');
  const atelier = useUiTheme() === 'atelier';
  const trail = pathname ? resolveBreadcrumbTrail(pathname, search, entries, active, (key) => t(key)) : null;
  if (atelier || !trail || trail.parts.length === 0) return null;
  return (
    <nav aria-label={tTop('breadcrumb')} data-testid="leave-types-breadcrumb" className="hidden min-w-0 shrink items-center gap-1 overflow-hidden whitespace-nowrap text-sm text-muted-foreground lg:flex">
      {trail.parts.map((part, index) => (
        <Fragment key={index}>
          {index > 0 ? <span aria-hidden>/</span> : null}
          {index === trail.parts.length - 1 ? (
            <span className="min-w-0 truncate font-medium text-foreground" aria-current="page">{part.label}</span>
          ) : part.href ? (
            <Link href={part.href} className="hover:text-foreground hover:underline">{part.label}</Link>
          ) : (
            <span>{part.label}</span>
          )}
        </Fragment>
      ))}
    </nav>
  );
}

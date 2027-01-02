'use client';

import { useCallback, useEffect, useRef } from 'react';
import { hasPendingLegacyScheduleRedirect, legacyScheduleDestinationHash } from '@/lib/legacy-schedule-redirect';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { useDatabaseErrorText } from '@/components/database-error-text';

/**
 * Fires a toast when a server action redirects with `?toast=` (success) or `?error=`,
 * then strips the param so it doesn't re-fire. Pair with redirects in server actions.
 */
/**
 * c7655244 — the in-app pages a success message may link to, by name (`?toastLink=`). Any other name is no link. The link's
 * words ride the address beside the message (`?toastLinkLabel=`), already in the reader's language, as the message does.
 */
const TOAST_LINKS: Readonly<Record<string, string>> = Object.freeze({ leaveApprovalStatus: '/leave/approval-status' });
export function toastLinkOf(params: URLSearchParams): { href: string; label: string } | null {
  const name = params.get('toastLink') ?? '';
  const label = params.get('toastLinkLabel')?.trim().slice(0, 80) ?? '';
  return Object.hasOwn(TOAST_LINKS, name) && label ? { href: TOAST_LINKS[name], label } : null;
}

/**
 * Shows the feedback of `?toast=`, `?error=` and `?approvalSeal=1`, with the link of `?toastLink=`. Returns whether there was any. Shared by
 * ToastFromQuery and <ActionNavigateForm>, which shows it before navigating so the page is not drawn twice.
 */
export function useActionFeedbackToast(): (params: URLSearchParams) => boolean {
  // Stable across renders (ToastFromQuery's effect depends on it): the latest copy is read through a ref.
  const databaseErrorText = useDatabaseErrorText();
  const approvedLabel = useTranslations('approvals')('dateStatus.approved');
  const copy = useRef({ databaseErrorText, approved: approvedLabel });
  useEffect(() => { copy.current = { databaseErrorText, approved: approvedLabel }; });
  return useCallback((params: URLSearchParams) => {
    const { databaseErrorText, approved } = copy.current;
    const ok = params.get('toast');
    const err = params.get('error');
    const seal = params.get('approvalSeal') === '1';
    if (!ok && !err && !seal) return false;
    const link = ok ? toastLinkOf(params) : null;
    const message = link
      ? <span>{ok} <a href={link.href} className="font-medium underline underline-offset-2">{link.label}</a></span>
      : ok;
    if (ok) toast.success(seal && !err && document.documentElement.dataset.uiTheme === 'atelier'
      ? <span>{message}<span aria-hidden="true" className="atelier-approval-seal">{approved}</span></span>
      : message);
    if (err) toast.error(databaseErrorText(err));
    return true;
  }, []);
}

export function ToastFromQuery() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const showFeedback = useActionFeedbackToast();

  useEffect(() => {
    // The legacy destination forwards these values. Consuming them here would race that redirect
    // with a replacement of the old pathname, and could emit the same feedback twice.
    if (hasPendingLegacyScheduleRedirect(pathname, window.location.hash)) return;
    if (!showFeedback(params)) return;
    const next = new URLSearchParams(params.toString());
    next.delete('toast');
    next.delete('error');
    next.delete('approvalSeal');
    next.delete('toastLink');
    next.delete('toastLinkLabel');
    const qs = next.toString();
    // 4a310717: `#select-<table>` opens that table's drawer at its employees once its page is there, which may be after this.
    const hash = legacyScheduleDestinationHash(pathname, window.location.hash) || (window.location.hash.startsWith('#select-') ? window.location.hash : '');
    router.replace(`${pathname}${qs ? `?${qs}` : ''}${hash}`, { scroll: false });
  }, [params, pathname, router, showFeedback]);

  return null;
}

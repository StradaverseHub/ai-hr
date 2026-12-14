'use server';
import {redirect} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {ErrorRecordAccessError, ErrorReviewInvalid, reviewErrorRecord} from '@/core/error-record-read';
import type {ErrorStatus} from '@/core/error-record';
import {requestsClientNavigation, type ActionNavigation} from '@/lib/action-navigation';
import {publicErrorMessage} from '@/lib/public-error';
import {getSession} from '@/lib/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Board a8305c22 — a group administrator adds an investigation note or resolution remark and/or changes the status of an
 * error record. Keeps the frame (ADR 0181 decision 4): returns where to go; a plain form submission redirects there.
 */
export async function reviewErrorRecordAction(form: FormData): Promise<ActionNavigation | void> {
  const id = String(form.get('recordId') ?? '');
  const t = await getTranslations('errorRecords.review');
  const base = UUID.test(id) ? `/admin/security-center/errors/${id}` : '/admin/security-center/errors';
  const go = (href: string): ActionNavigation => {
    if (requestsClientNavigation(form)) return {navigate: href};
    redirect(href);
  };
  const statusValue = String(form.get('status') ?? '');
  const body = String(form.get('body') ?? '');
  const noteKind = form.get('noteKind') === 'resolution' ? 'resolution' : 'note';
  let href: string;
  try {
    const changed = await reviewErrorRecord(await getSession(), {
      id, ...(statusValue ? {status: statusValue as ErrorStatus} : {}), ...(body.trim() ? {body, noteKind} : {}),
    });
    href = `${base}?${new URLSearchParams(changed ? {toast: t('saved')} : {error: t('notFound')})}`;
  } catch (error) {
    const message = error instanceof ErrorReviewInvalid ? t('invalid') : error instanceof ErrorRecordAccessError ? t('forbidden') : publicErrorMessage(error);
    href = `${base}?${new URLSearchParams({error: message})}`;
  }
  // Outside the try: redirect() works by throwing.
  return go(href);
}

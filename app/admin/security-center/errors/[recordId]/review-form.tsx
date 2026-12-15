'use client';
import {useTranslations} from 'next-intl';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Field, btnPrimary, inputCls} from '@/components/ui';
import {reviewErrorRecordAction} from '../actions';

const STATUSES = ['new', 'investigating', 'resolved', 'not_fault'] as const;

/** Board a8305c22 — change the investigation status and/or add a note or resolution remark (append-only). */
export function ErrorReviewForm({recordId, status}: {recordId: string; status: (typeof STATUSES)[number]}) {
  const t = useTranslations('errorRecords');
  return (
    <ActionNavigateForm action={reviewErrorRecordAction} className="grid gap-3 sm:grid-cols-2">
      <input type="hidden" name="recordId" value={recordId} />
      <Field label={t('review.status')}>
        <select name="status" defaultValue={status} className={inputCls}>
          {STATUSES.map(value => <option key={value} value={value}>{t(`statuses.${value}`)}</option>)}
        </select>
      </Field>
      <Field label={t('review.noteKind')}>
        <select name="noteKind" defaultValue="note" className={inputCls}>
          <option value="note">{t('noteKinds.note')}</option>
          <option value="resolution">{t('noteKinds.resolution')}</option>
        </select>
      </Field>
      <div className="sm:col-span-2">
        <Field label={t('review.body')}>
          <textarea name="body" maxLength={2000} rows={3} className={inputCls} placeholder={t('review.bodyHint')} />
        </Field>
      </div>
      <div className="sm:col-span-2"><button type="submit" className={btnPrimary}>{t('review.submit')}</button></div>
    </ActionNavigateForm>
  );
}

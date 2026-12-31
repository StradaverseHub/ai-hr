'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';
import { inputCls } from '@/components/ui';
import { cn } from '@/lib/utils';
import { ChoiceRow, DependentSettings, SETTING_CLS, SETTING_FIELDS_CLS, SettingField, TICK_CLS, TICK_ROW_CLS, useDrawnAfresh, useStoredChoice } from './dependent-settings';
import { LeaveReasonSettingField, useLeaveReasonSetting, type LeaveReasonSettingData } from './leave-reason-setting';
import type { Action } from './leave-type-sub-forms';
import { Note, TitleWithNote } from './policy-box';
import { LIST_ROOM_CLS } from './leave-type-workspace';
import { TabCardForm } from './tab-save';

export type LeaveTypeName = { id: string; name: string };

/** The id and the name every card of a leave type posts; the name is posted as it is, no form here edits it. */
export function OfLeaveType({ leaveType }: { leaveType: LeaveTypeName }) {
  return (
    <>
      <input type="hidden" name="id" value={leaveType.id} />
      <input type="hidden" name="name" value={leaveType.name} />
    </>
  );
}

/** The supporting document rules as stored. */
export type DocumentRules = {
  requiresDocument: boolean;
  mandatoryAfterDays: number | null;
  allowedMimeTypes: readonly string[] | null;
  maxDocBytes: number;
  hrRemarkRequired: boolean;
};

const FILE_TYPES = [
  { mime: 'application/pdf', label: 'fileTypePdf' },
  { mime: 'image/jpeg', label: 'fileTypeJpg' },
  { mime: 'image/png', label: 'fileTypePng' },
] as const;
const megabytes = (bytes: number) => bytes / (1024 * 1024);

/**
 * 0a9934e0, df384f3d, acf8325b — APPLICATION FIELDS: what stands on the application form besides the dates. Four cards of the tab's
 * one Save, in the order they are read: the attachment, its document rules, the reason, and the message above the form.
 *
 * A form cannot stand inside another, and the document rules stand between the attachment and the reason, so those two are cards of
 * their own. The action has always read them separately; a page from before this change posts both in one card and is saved whole.
 */
export function ApplicationFields({
  leaveType,
  documentRules,
  reason,
  reasonsHref,
  applyMessage,
  action,
}: {
  leaveType: LeaveTypeName;
  documentRules: DocumentRules;
  reason: LeaveReasonSettingData;
  reasonsHref: string;
  /** The message as stored, '' when there is none. */
  applyMessage: string;
  action: Action;
}) {
  return (
    <div className="space-y-4 [overflow-wrap:anywhere]">
      <AttachmentSetting leaveType={leaveType} stored={documentRules} action={action} />
      <ReasonForm
        // Opens again on what is stored after a save, as the other cards that hold a choice do.
        key={[reason.setting, ...reason.options.filter((option) => option.ticked).map((option) => option.id)].join('\u0001')}
        leaveType={leaveType}
        stored={reason}
        reasonsHref={reasonsHref}
        action={action}
      />
      <ApplyMessageForm leaveType={leaveType} stored={applyMessage} action={action} />
    </div>
  );
}

/**
 * The attachment (`applicationFields=1`), and for Required the document rules under it (`document=1`): after how many days, how large
 * and which files, and the HR remark, which nothing reads yet. The server checks the size and the type of every file, also of one
 * an employee adds where the attachment is Optional, so then one line says what is stored.
 *
 * While the attachment is Optional the document card is out of use: what HR typed in it is neither counted as a change nor saved.
 */
function AttachmentSetting({ leaveType, stored, action }: { leaveType: LeaveTypeName; stored: DocumentRules; action: Action }) {
  const t = useTranslations('admin.leave');
  const tRules = useTranslations('admin.leaveConfigTypes.step1Rules');
  const id = useId();
  const [required, setRequired] = useStoredChoice<boolean>(stored.requiresDocument);
  const drawn = useDrawnAfresh(JSON.stringify(stored), required);
  const types = FILE_TYPES.filter((type) => stored.allowedMimeTypes?.includes(type.mime)).map((type) => t(type.label));
  return (
    <div className={SETTING_CLS}>
      {/* Opens again on what is stored, as it did before it was a card of its own: then it is no change that somebody else saved it. */}
      <TabCardForm kind="type" action={action} key={String(stored.requiresDocument)} className="flex flex-col gap-2 rounded-lg">
        <OfLeaveType leaveType={leaveType} />
        {/* marker: tells the action to touch requires_document (tri-state) */}
        <input type="hidden" name="applicationFields" value="1" />
        <TitleWithNote id={`${id}-attachment`} title={tRules('attachmentLabel')} more={[tRules('fieldsHelp', { required: tRules('required'), optional: tRules('optional') })]} />
        <ChoiceRow
          labelledBy={`${id}-attachment`}
          describedBy={required ? undefined : `${id}-optional`}
          name="requiresDocumentValue"
          value={required ? 'required' : 'optional'}
          options={[
            { value: 'required', label: tRules('required') },
            { value: 'optional', label: tRules('optional') },
          ]}
          opens={{ by: 'required', id: `${id}-document` }}
          onChoose={(choice) => setRequired(choice === 'required')}
        />
      </TabCardForm>
      {required ? null : (
        <p id={`${id}-optional`} data-testid="attachment-optional" className="text-xs text-muted-foreground">
          {tRules('attachmentOptional', {
            size: Math.round(megabytes(stored.maxDocBytes) * 100) / 100,
            kinds: types.length > 0 ? 'named' : 'any',
            types: types.join(', '),
          })}
        </p>
      )}
      <DependentSettings key={drawn} id={`${id}-document`} shown={required} labelledBy={`${id}-document-title`}>
        <TitleWithNote id={`${id}-document-title`} title={t('documentSectionTitle')} />
        <TabCardForm kind="type" action={action} outOfUse={!required} className="space-y-3 rounded-lg">
          <OfLeaveType leaveType={leaveType} />
          {/* marker: tells the action to touch the document columns (tri-state guard) */}
          <input type="hidden" name="document" value="1" />
          <div className={SETTING_FIELDS_CLS}>
            <SettingField id={`${id}-after`} label={t('mandatoryAfterDaysLabel')}>
              <input
                id={`${id}-after`}
                name="mandatoryAfterDays"
                type="number"
                min="0"
                step="1"
                defaultValue={stored.mandatoryAfterDays ?? ''}
                className={inputCls}
              />
            </SettingField>
            <SettingField id={`${id}-size`} label={t('maxFileSizeLabel')}>
              <input
                id={`${id}-size`}
                name="maxFileSizeMb"
                type="number"
                min="1"
                max="10"
                step="1"
                defaultValue={Math.round(megabytes(stored.maxDocBytes))}
                className={inputCls}
              />
            </SettingField>
          </div>
          <div role="group" aria-labelledby={`${id}-types`} className="space-y-1">
            <TitleWithNote id={`${id}-types`} title={t('allowedFileTypesLabel')} />
            <div className="flex flex-wrap gap-x-5 gap-y-1">
              {FILE_TYPES.map((type) => (
                <label key={type.mime} className={TICK_ROW_CLS}>
                  <input
                    type="checkbox"
                    name="allowedMimeType"
                    value={type.mime}
                    defaultChecked={stored.allowedMimeTypes?.includes(type.mime) ?? false}
                    className={TICK_CLS}
                  />
                  {t(type.label)}
                </label>
              ))}
            </div>
          </div>
          <label className={TICK_ROW_CLS}>
            <input type="checkbox" name="hrRemarkRequired" defaultChecked={stored.hrRemarkRequired} className={TICK_CLS} />
            {t('hrRemarkRequiredLabel')}
          </label>
        </TabCardForm>
      </DependentSettings>
    </div>
  );
}

/** The Reason setting with the reasons employees can choose (leave-reason-setting.tsx); its own marker is the setting itself. The card
 *  asks for a reason to be ticked before the tab is saved. */
function ReasonForm({ leaveType, stored, reasonsHref, action }: { leaveType: LeaveTypeName; stored: LeaveReasonSettingData; reasonsHref: string; action: Action }) {
  const reason = useLeaveReasonSetting(stored);
  return (
    <TabCardForm kind="type" action={action} check={reason.check} className={SETTING_CLS}>
      <OfLeaveType leaveType={leaveType} />
      <LeaveReasonSettingField state={reason} reasonsHref={reasonsHref} />
    </TabCardForm>
  );
}

/** F29 — the message an employee sees on the application form. `applyNotice=1`; off, the text is not posted and the action removes it. */
function ApplyMessageForm({ leaveType, stored, action }: { leaveType: LeaveTypeName; stored: string; action: Action }) {
  const t = useTranslations('admin.leave');
  const id = useId();
  const [enabled, setEnabled] = useStoredChoice<boolean>(stored !== '');
  const drawn = useDrawnAfresh(stored, enabled);
  return (
    <TabCardForm kind="type" action={action} className={SETTING_CLS}>
      <OfLeaveType leaveType={leaveType} />
      {/* marker: tells the action to touch the applyNotice custom-message key (tri-state) */}
      <input type="hidden" name="applyNotice" value="1" />
      <TitleWithNote id={`${id}-title`} title={t('applyNoticeSectionTitle')} more={[t('applyNoticeHelp')]} />
      <label className={TICK_ROW_CLS}>
        <input
          type="checkbox"
          name="enableApplyNotice"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          aria-controls={`${id}-settings`}
          className={TICK_CLS}
        />
        {t('applyNoticeEnableLabel')}
      </label>
      <DependentSettings key={drawn} id={`${id}-settings`} shown={enabled} labelledBy={`${id}-title`}>
        <SettingField id={`${id}-message`} label={t('applyNoticeMessageLabel')}>
          <textarea
            id={`${id}-message`}
            name="customMessageApplyNotice"
            maxLength={500}
            rows={3}
            defaultValue={stored}
            placeholder={t('applyNoticePlaceholder')}
            className={inputCls}
          />
        </SettingField>
      </DependentSettings>
    </TabCardForm>
  );
}

export type CancelApprovedRules = { allowed: boolean; noticeDays: number; autoApprove: boolean; notify: boolean };

/**
 * r301 (board 83511d3b) — CANCEL APPROVED LEAVE. `cancelApproved=1`, its own card like every card here. The three settings under the
 * switch are posted ONLY while it is ticked, so switching it off leaves them as they were (dormant) and switching it back on
 * restores them.
 */
export function CancelApprovedLeaveForm({ leaveType, stored, replacement, action }: { leaveType: LeaveTypeName; stored: CancelApprovedRules; replacement: boolean; action: Action }) {
  const t = useTranslations('admin.leave');
  const tTabs = useTranslations('admin.leaveConfigTypes');
  const id = useId();
  const [allowed, setAllowed] = useStoredChoice<boolean>(stored.allowed);
  const drawn = useDrawnAfresh(JSON.stringify(stored), allowed);
  const about = (title: string) => tTabs('moreAbout', { title });
  return (
    <TabCardForm kind="type" action={action} className="flex flex-col gap-2 rounded-lg [overflow-wrap:anywhere]">
      <OfLeaveType leaveType={leaveType} />
      {/* marker: tells the action to touch the four cancel-approved columns (tri-state guard) */}
      <input type="hidden" name="cancelApproved" value="1" />
      <div className="flex min-h-7 items-center gap-0.5">
        <label className={TICK_ROW_CLS}>
          <input
            type="checkbox"
            name="employeeCancelApproved"
            checked={allowed}
            onChange={(e) => setAllowed(e.target.checked)}
            aria-controls={`${id}-settings`}
            className={TICK_CLS}
          />
          <span id={`${id}-allow`}>{t('cancelApprovedAllowLabel')}</span>
        </label>
        {/* The name of the section is the heading that folds it, which cannot hold a button. */}
        <Note label={about(t('cancelApprovedSectionTitle'))} more={[t('cancelApprovedSectionHelp'), t('cancelApprovedOffNote')]} />
      </div>
      <DependentSettings key={drawn} id={`${id}-settings`} shown={allowed} labelledBy={`${id}-allow`}>
        <div className="flex items-center gap-0.5">
          <label className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-foreground">
            {t('cancelApprovedNoticeBefore')}
            <input
              name="cancelNoticeDays"
              type="number"
              min="0"
              max="365"
              step="1"
              defaultValue={stored.noticeDays}
              aria-describedby={`${id}-notice-help`}
              className={cn(inputCls, 'w-20')}
            />
            {t('cancelApprovedNoticeAfter')}
          </label>
          <Note label={about(t('cancelApprovedNoticeBefore'))} more={[t('cancelApprovedNoticeHelp')]} />
          <span id={`${id}-notice-help`} hidden>{t('cancelApprovedNoticeHelp')}</span>
        </div>
        <SettingField id={`${id}-approval`} label={t('cancelApprovedApprovalLabel')} more={[!replacement && t('cancelApprovedApprovalHelp')]}>
          <span className={LIST_ROOM_CLS}>
            <select
              id={`${id}-approval`}
              name="cancelApproval"
              defaultValue={stored.autoApprove && !replacement ? 'auto' : 'reapproval'}
              className={inputCls}
            >
              <option value="reapproval">{t('cancelApprovedApprovalReapprove')}</option>
              {/* Replacement Leave refuses automatic approval (core/admin.ts updateLeaveType) —
                  said here instead of offered and then refused after Save. */}
              {!replacement && <option value="auto">{t('cancelApprovedApprovalAuto')}</option>}
            </select>
          </span>
          {/* Why there is nothing to choose stays on the page. */}
          {replacement ? <p className="text-xs text-muted-foreground">{t('cancelApprovedReplacementNote')}</p> : null}
        </SettingField>
        <div className="flex items-center gap-0.5">
          <label className={TICK_ROW_CLS}>
            <input type="checkbox" name="cancelNotify" defaultChecked={stored.notify} className={TICK_CLS} />
            {t('cancelApprovedNotifyLabel')}
          </label>
          <Note label={about(t('cancelApprovedNotifyLabel'))} more={[t('cancelApprovedNotifyHelp')]} />
        </div>
      </DependentSettings>
    </TabCardForm>
  );
}

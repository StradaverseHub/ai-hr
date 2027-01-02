'use client';

import {useCallback, useId, useState} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {AttendanceUnlock} from '@/components/attendance-unlock';
import {Button} from '@/components/ui';
import {ModalDialog} from '@/components/ui/modal-dialog';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';

/** Board 77cc26d7, step 2 — Unlock Attendance for one employee: the closed dates of the month, or some of them. `opened` holds them as they were
 * when the window opened, so that it can say what it did; for the same reason the button keeps its place when no date is closed any more. */
export function UnlockAttendanceButton({person, closed}: {person: {id: string; name: string; code?: string | null}; closed: readonly string[]}) {
  const t = useTranslations('attendance.closing'), router = useRouter(), titleId = useId(), [opened, setOpened] = useState<{dates: readonly string[]; by: Element | null} | null>(null);
  const changed = useCallback(() => redrawPageKeepingFrame(router), [router]), leave = () => setOpened(null);
  return (
    <>
      <Button type="button" variant="outline" size="sm" aria-haspopup="dialog" disabled={!closed.length} className={closed.length ? '' : 'invisible'} onClick={() => setOpened({dates: closed, by: document.activeElement})}>{t('button.unlock')}</Button>
      <ModalDialog open={!!opened} opener={opened?.by ?? null} onCancel={leave} labelledBy={titleId} className="max-w-lg" data-unlock-attendance="">
        {opened && <div className="max-h-[92dvh] overflow-y-auto p-5"><h2 id={titleId} className="text-base font-semibold">{t('button.unlock')}</h2><AttendanceUnlock people={[person]} closed={opened.dates} leave={leave} changed={changed} /></div>}
      </ModalDialog>
    </>
  );
}

'use client';

import { useTranslations } from 'next-intl';
import { ConfirmDialog } from './confirm-submit';

/**
 * a32e894e revision 4 — WHAT A DELETE DOES TO THE RECORD:
 *   'erased'      — it is gone, with everything that belonged to it.
 *   'recordsKept' — it leaves the screens and the lists; its past records stay.
 */
export type DeleteEffect = 'erased' | 'recordsKept';

/**
 * a32e894e revision 4 — THE ONE DELETE PROMPT: "Delete {name}?", one sentence, Cancel and Delete.
 *
 * `effect` is required and it alone picks the sentence. There is no description prop, on purpose: a caller cannot write
 * its own version of "this can't be undone", so the same words always mean the same thing. A delete that needs to say
 * more is refused with a reason instead (`NoticeDialog`), or is not a delete.
 *
 * Controlled, like the `ConfirmDialog` it wraps: a screen asks the server whether the delete is allowed first, and opens
 * this only when it is. Render it conditionally.
 */
export function DeleteConfirm({
  name,
  effect,
  onConfirm,
  onCancel,
  onCloseAutoFocus,
}: {
  name: string;
  effect: DeleteEffect;
  onConfirm: () => void;
  onCancel: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const t = useTranslations('components.deleteConfirm');
  return (
    <ConfirmDialog
      variant="destructive"
      title={t('title', { name })}
      description={t(effect)}
      confirmLabel={t('confirm')}
      cancelLabel={t('cancel')}
      onConfirm={onConfirm}
      onCancel={onCancel}
      onCloseAutoFocus={onCloseAutoFocus}
    />
  );
}

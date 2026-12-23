'use client';

import type { ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useTranslations } from 'next-intl';
import { Button } from './ui';

/**
 * The Add New Leave pop-up of Leave config > Leave types (8cc268c4).
 *
 * A controlled dialog: the host owns `open`. `form` is the host's SERVER-rendered create form (a self-contained
 * <form> with its server action); it places <AddLeaveTypeCancel> for its Cancel button, which resolves the dialog at
 * runtime because the form mounts inside this dialog's content.
 *
 * a32e894e Stage 1 (owner-approved plan) — the list is one A–Z list with ONE "+ Add New Leave", so the dialog no
 * longer asks for, or carries, a category (030d6d8d's chooser and hidden `category` field are gone). The database
 * fills the stored category when the type is created (trigger leave_type_category_fill); nothing on screen reads it.
 */

/** The create form's Cancel button: closes the dialog without saving. */
export function AddLeaveTypeCancel({ children }: { children: ReactNode }) {
  return (
    <Dialog.Close asChild>
      <Button type="button" variant="outline">
        {children}
      </Button>
    </Dialog.Close>
  );
}

export function LeaveTypeAddDialog({
  open,
  onOpenChange,
  form,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  form: ReactNode;
}) {
  const t = useTranslations('admin.leave');
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100vh-4rem)] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-popover p-6 text-popover-foreground shadow-lg"
        >
          <div className="flex items-start justify-between gap-4">
            <Dialog.Title className="text-base font-semibold">{t('addNewLeaveChooserTitle')}</Dialog.Title>
            <Dialog.Close asChild>
              <Button type="button" variant="ghost" size="sm" aria-label={t('cancel')}>
                ✕
              </Button>
            </Dialog.Close>
          </div>
          <div className="mt-4">{form}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

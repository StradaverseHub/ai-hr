'use client';

import { createContext, useContext, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useTranslations } from 'next-intl';
import { LEAVE_CATEGORIES, LEAVE_CATEGORY_LABEL_KEYS, type LeaveCategory } from '@/lib/leave-category';
import { Button } from './ui';

/**
 * The Add New Leave pop-up of Leave config > Leave types (8cc268c4, categories 030d6d8d).
 *
 * A controlled dialog: the host owns `open` and `category`. `category` is the category the new leave type will be
 * created in — the one whose "+ Add New Leave" opened the dialog. While it is null (the phone's single Add button)
 * the dialog first asks which of the four categories to add to; the form is not mounted until one is chosen, so it
 * can never post without one.
 *
 * `form` is the host's SERVER-rendered create form (a self-contained <form> with its server action). The dialog
 * hands it the category through context: the form places <AddLeaveTypeCategoryField /> inside itself, which renders
 * the hidden `category` input, and <AddLeaveTypeCancel> for its Cancel button. Both resolve their context at
 * runtime because the form mounts inside this dialog's content. The service checks the posted value
 * (core/admin.ts createLeaveType), so the field is a carrier, not a guard.
 */
const AddLeaveTypeCategoryContext = createContext<LeaveCategory | null>(null);

/** The hidden `category` input of the create form: the dialog's category, or nothing outside a dialog. */
export function AddLeaveTypeCategoryField() {
  const category = useContext(AddLeaveTypeCategoryContext);
  return category ? <input type="hidden" name="category" value={category} /> : null;
}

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
  category,
  onChooseCategory,
  form,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The category the new type is created in; null asks for one first. */
  category: LeaveCategory | null;
  /** Called with the category picked on the first step (category null). */
  onChooseCategory: (category: LeaveCategory) => void;
  form: ReactNode;
}) {
  const t = useTranslations('admin.leave');
  const label = (c: LeaveCategory) => t(LEAVE_CATEGORY_LABEL_KEYS[c]);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100vh-4rem)] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-popover p-6 text-popover-foreground shadow-lg"
        >
          <div className="flex items-start justify-between gap-4">
            <Dialog.Title className="text-base font-semibold">
              {category ? t('addNewLeaveDialogTitle', { category: label(category) }) : t('addNewLeaveChooserTitle')}
            </Dialog.Title>
            <Dialog.Close asChild>
              <Button type="button" variant="ghost" size="sm" aria-label={t('cancel')}>
                ✕
              </Button>
            </Dialog.Close>
          </div>
          {category ? (
            <AddLeaveTypeCategoryContext.Provider value={category}>
              <div className="mt-4">{form}</div>
            </AddLeaveTypeCategoryContext.Provider>
          ) : (
            <div className="mt-4 space-y-3">
              <p className="text-sm text-muted-foreground">{t('addNewLeaveChooserHint')}</p>
              <div role="group" aria-label={t('addNewLeaveChooserTitle')} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {LEAVE_CATEGORIES.map((c) => (
                  <Button key={c} type="button" variant="outline" className="justify-start" onClick={() => onChooseCategory(c)}>
                    {label(c)}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

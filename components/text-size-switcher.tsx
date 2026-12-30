'use client';

import { useId, useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { setTextSize } from '@/app/text-size-actions';
import { DEFAULT_TEXT_SIZE, TEXT_SIZES, TEXT_SIZE_ATTRIBUTE, isTextSize, resolveTextSize, type TextSize } from '@/lib/text-size';

/** Text size in the account menu, above the theme. Reads the size the server wrote on <html>. */
export function TextSizeSwitcher() {
  const t = useTranslations('components.textSize');
  const id = useId();
  // The menu only mounts on the client, after a click, so <html> is there to read.
  const [size, setSize] = useState<TextSize>(() =>
    typeof document === 'undefined'
      ? DEFAULT_TEXT_SIZE
      : resolveTextSize(document.documentElement.getAttribute(TEXT_SIZE_ATTRIBUTE)),
  );
  const [pending, startTransition] = useTransition();

  const onChange = (value: string) => {
    if (!isTextSize(value)) return;
    setSize(value);
    document.documentElement.setAttribute(TEXT_SIZE_ATTRIBUTE, value);
    startTransition(async () => {
      await setTextSize(value);
    });
  };

  return (
    <div className="flex items-center justify-between gap-2 px-2 py-1.5">
      <label htmlFor={id} className="text-sm font-medium text-foreground">
        {t('label')}
      </label>
      <select
        id={id}
        value={size}
        disabled={pending}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 min-w-0 rounded-md border border-input bg-background px-2 text-sm text-foreground"
      >
        {TEXT_SIZES.map((name) => (
          <option key={name} value={name}>
            {t(name)}
          </option>
        ))}
      </select>
    </div>
  );
}

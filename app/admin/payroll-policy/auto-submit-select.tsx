'use client';

import type { SelectHTMLAttributes } from 'react';

/**
 * 2b4ef17c — a filter <select> that applies itself: changing it submits its own GET form, so the Payroll Policies
 * toolbar needs no Apply button. The form, the field names and the server-side matching are unchanged.
 */
export function AutoSubmitSelect(props: SelectHTMLAttributes<HTMLSelectElement>) {
  const { onChange, ...rest } = props;
  return (
    <select
      {...rest}
      onChange={(e) => {
        onChange?.(e);
        e.currentTarget.form?.requestSubmit();
      }}
    />
  );
}

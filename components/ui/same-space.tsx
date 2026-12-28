import type { ReactNode } from 'react';

/**
 * Shows one of several words or sentences in the space the largest of them needs, so nothing around it moves when the one
 * shown changes (`center`: in the middle of it, as on a button). The others are neither visible nor read out. No state and no browser API: a server page may use it too.
 */
export function SameSpace<K extends string>({ show, options, center = false }: { show: K; options: readonly { key: K; text: ReactNode }[]; center?: boolean }) {
  return (
    <span className={`inline-grid max-w-full ${center ? 'justify-items-center' : 'justify-items-start'}`}>
      {options.map((option) => (
        <span key={option.key} aria-hidden={option.key !== show || undefined} className={`col-start-1 row-start-1 ${option.key === show ? '' : 'invisible'}`}>{option.text}</span>
      ))}
    </span>
  );
}

import type { ComponentProps, ReactNode } from 'react';
import { Card } from '@/components/ui';

/** A card whose content waits behind its heading (owner, 27 December 2026: the AI pages show too much at once). A native
 * details element: it opens without a script, by keyboard, and when the browser finds text inside it. `note` is what a
 * person needs to know without opening it. */
export function Fold({ heading, note, children, ...details }: Readonly<{ heading: ReactNode; note?: ReactNode; children: ReactNode }> & ComponentProps<'details'>) {
  return (
    <Card className="overflow-hidden">
      <details {...details}>
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-11">
          {heading}{note && <span className="font-normal text-muted-foreground"> · {note}</span>}
        </summary>
        <div className="border-t border-border">{children}</div>
      </details>
    </Card>
  );
}

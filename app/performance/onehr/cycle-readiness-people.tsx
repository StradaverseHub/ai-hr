'use client';

import { useState } from 'react';
import { Drawer } from '@/components/ui/drawer';

/** A count that opens the people behind it in a list panel. */
export function ReadinessPeople({ label, title, names }: { label: string; title: string; names: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="text-sm text-primary" onClick={() => setOpen(true)}>
        {label}
      </button>
      {open ? (
        <Drawer open onOpenChange={setOpen} title={title}>
          <ul className="divide-y text-sm">
            {names.map((name, i) => (
              <li key={i} className="py-1.5">
                {name}
              </li>
            ))}
          </ul>
        </Drawer>
      ) : null}
    </>
  );
}

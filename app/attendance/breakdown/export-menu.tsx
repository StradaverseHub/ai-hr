'use client';

import { useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';

/** Where the All employees choice may send the person: this screen (with its Prepared files list) and nothing else. */
const SCREEN = '/attendance/breakdown?';

/**
 * Board 383bf151 — the Attendance Breakdown's Export button and its two choices.
 *
 * "Selected employee" is a plain download link to the screen's own export route (same employee and dates). "All
 * employees" queues a background file through the server action, which returns this screen's address; router.push
 * keeps the navigation in-app (see app/payroll/transaction-view/workbook-export-form.tsx). Every caption arrives
 * pre-translated from the server page: a translator closure cannot cross into a client component.
 */
export function AttendanceBreakdownExportMenu({
  action, selectedHref, emp, from, to, labels,
}: {
  action: (formData: FormData) => Promise<string>;
  /** Null when no employee is selected or the range is refused: the choice is shown disabled. */
  selectedHref: string | null;
  emp: string | null; from: string; to: string;
  labels: { button: string; selected: string; all: string; allHint: string };
}) {
  const router = useRouter();
  return (
    <details className="relative">
      <summary className="inline-flex cursor-pointer list-none items-center rounded-md border border-border bg-card px-3 py-2 text-sm font-medium hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
        {labels.button}
      </summary>
      <div className="absolute right-0 z-20 mt-1 w-72 rounded-md border border-border bg-card p-1 text-sm shadow-lg">
        {selectedHref ? (
          <a href={selectedHref} download className="block rounded px-3 py-2 hover:bg-muted">{labels.selected}</a>
        ) : (
          <span aria-disabled="true" className="block cursor-not-allowed rounded px-3 py-2 text-muted-foreground">{labels.selected}</span>
        )}
        <form action={async (formData) => {
          const href = await action(formData);
          if (href.startsWith(SCREEN)) router.push(href);
        }}>
          {emp && <input type="hidden" name="emp" value={emp} />}
          <input type="hidden" name="from" value={from} />
          <input type="hidden" name="to" value={to} />
          <AllEmployees label={labels.all} hint={labels.allHint} />
        </form>
      </div>
    </details>
  );
}

/** One submission at a time: a second click while the first is queuing would only meet "already running". */
function AllEmployees({ label, hint }: { label: string; hint: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-busy={pending} className="block w-full rounded px-3 py-2 text-left hover:bg-muted disabled:opacity-60">
      <span className="block">{label}</span>
      <span className="block text-xs text-muted-foreground">{hint}</span>
    </button>
  );
}

import Link from 'next/link';
import type { RaterColleague } from '@/packs/performance/onehr/rater-service';

/** The colleagues to rate, those still to do first. */
export function RaterList({ colleagues, current }: { colleagues: RaterColleague[]; current: string }) {
  const done = colleagues.filter((c) => c.submitted).length;
  const shown = colleagues.find((c) => c.requestId === current);
  return (
    <nav aria-label="360 Feedback" className="space-y-2">
      <p className="text-sm font-medium">
        {shown ? `360 Feedback — ${shown.name} (${shown.answered}/${shown.total}) · ` : ''}
        {done} of {colleagues.length} colleagues done
      </p>
      {colleagues.length === 0 && <p className="text-sm text-muted-foreground">No colleagues to give feedback on.</p>}
      <ul className="flex flex-wrap gap-2">
        {colleagues.map((c) => (
          <li key={c.requestId}>
            <Link
              href={`/performance/assessment/feedback/${c.requestId}`}
              aria-current={c.requestId === current ? 'page' : undefined}
              title={`${c.relationship}${c.submitted ? ' · submitted' : c.total > 0 && c.answered === c.total ? ' · done' : ''}`}
              className={`inline-block rounded-full border px-3 py-1 text-sm ${c.requestId === current ? 'border-primary font-semibold' : 'border-border'}`}
            >
              {c.name} ({c.answered}/{c.total})
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

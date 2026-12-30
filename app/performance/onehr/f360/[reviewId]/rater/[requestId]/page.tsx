import Link from 'next/link';
import { Card, PageHeader } from '@/components/ui';
import { scopedSession } from '@/lib/scope';
import { getF360Rater } from '@/packs/performance/onehr/f360-result-service';

export default async function Page({ params }: { params: Promise<{ reviewId: string; requestId: string }> }) {
  const { s } = await scopedSession();
  const { reviewId, requestId } = await params;
  const r = await getF360Rater(s, reviewId, requestId);
  const principles = [...new Set(r.statements.map((x) => x.principle))];
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <PageHeader title={`Rater ${r.number} · ${r.name} - ${r.subject}`} />
      <p><Link href={`/performance/onehr/f360/${reviewId}`}>Back to 360 Results</Link></p>
      {principles.map((principle) => (
        <Card key={principle}>
          <h2 className="font-semibold">{principle}</h2>
          <ul>
            {r.statements.filter((x) => x.principle === principle).map((x) => (
              <li key={x.id} className="flex justify-between gap-4">
                <span>{x.text}</span>
                <span>{r.answers[x.id] === 'yes' ? 'Demonstrated' : r.answers[x.id] === 'no' ? 'Developing' : '—'}</span>
              </li>
            ))}
          </ul>
          {r.comments[principle]?.trim() && <p className="mt-2">{r.comments[principle]}</p>}
        </Card>
      ))}
      {r.remark && (
        <Card>
          <h2 className="font-semibold">Overall remark</h2>
          <p>{r.remark}</p>
        </Card>
      )}
    </div>
  );
}

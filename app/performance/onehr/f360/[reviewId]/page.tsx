import Link from 'next/link';
import { Card, PageHeader } from '@/components/ui';
import { scopedSession } from '@/lib/scope';
import { getF360Result, type F360Result } from '@/packs/performance/onehr/f360-result-service';

export default async function Page({ params }: { params: Promise<{ reviewId: string }> }) {
  const { s } = await scopedSession();
  const { reviewId } = await params;
  const r = await getF360Result(s, reviewId);
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <PageHeader title={`360 Results - ${r.subject}`} />
      <Panel r={r} reviewId={reviewId} />
      {r.hidden === null ? <Shown r={r} /> : <Card><p>{r.hidden}</p></Card>}
    </div>
  );
}

const label = (relationship: string) => relationship.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** Who is on the panel and whether they submitted, never when. Shown even while the feedback is hidden. */
function Panel({ r, reviewId }: { r: F360Result; reviewId: string }) {
  return (
    <Card>
      <h2 className="font-semibold">Assessor panel</h2>
      <p>{r.panel.filter((p) => p.submitted).length} / {r.panel.length} submitted</p>
      {r.panel.length === 0 ? <p>Nobody gives them feedback yet. Add people on their page.</p> : (
        <table className="w-full text-left">
          <thead><tr><th>Assessor</th><th>Relationship</th><th>Status</th>{r.isSuper && <th />}</tr></thead>
          <tbody>
            {r.panel.map((p) => (
              <tr key={p.requestId}>
                <td>{p.name}</td>
                <td>{label(p.relationship)}</td>
                <td>{p.submitted ? 'Submitted' : p.resubmit ? 'Pending · resubmit' : 'Pending'}</td>
                {r.isSuper && (
                  <td className="text-right">
                    {p.submitted && <Link href={`/performance/onehr/f360/${reviewId}/rater/${p.requestId}`}>Answers</Link>}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function Shown({ r }: { r: Extract<F360Result, { hidden: null }> }) {
  const submitted = r.panel.filter((p) => p.submitted).length;
  const principles = r.report.principles ?? [];
  const comments = r.notes.flatMap((n) => Object.entries(n.comments)
    .filter(([, text]) => text.trim()).map(([principle, text]) => ({ who: n.who, principle, text })));
  const remarks = r.notes.filter((n) => n.remark);
  return (
    <>
      <Card>
        <h2 className="font-semibold">Behaviour agreement</h2>
        {submitted === 0 ? <p>No submitted feedback yet.</p> : (
          <>
            <p>How many of the {submitted} submitted assessor(s) saw each behaviour as Demonstrated.</p>
            {principles.map((p, i) => (
              <section key={p.principle} className="mt-3">
                <h3 className="font-medium">
                  {i + 1}. {p.principle}{p.agreementPct === null ? '' : ` · ${p.agreementPct}%`}
                </h3>
                <ul>
                  {r.report.statements.filter((s) => s.principle === p.principle).map((s) => (
                    <li key={s.id} className="flex justify-between gap-4">
                      <span>{s.text}</span>
                      <span>{s.agreementPct === null ? '—' : `${s.agreementPct}%`}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}
      </Card>
      {comments.length > 0 && (
        <Card>
          <h2 className="font-semibold">Assessor comments ({comments.length})</h2>
          {principles.map((p) => comments.filter((c) => c.principle === p.principle).map((c) => (
            <p key={`${p.principle}:${c.who}`}><strong>{c.who}</strong> · {p.principle}: {c.text}</p>
          )))}
        </Card>
      )}
      {remarks.length > 0 && (
        <Card>
          <h2 className="font-semibold">Assessors&apos; overall remarks ({remarks.length})</h2>
          {remarks.map((n, i) => <p key={i}><strong>{n.who}</strong>: {n.remark}</p>)}
        </Card>
      )}
    </>
  );
}

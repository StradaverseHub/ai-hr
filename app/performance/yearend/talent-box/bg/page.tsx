import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireModule } from '@/lib/authz';
import { withBgBoxDeps } from '@/packs/performance/onehr/yearend-bg-box-host';
import { loadTalentBox } from '@/packs/performance/onehr/yearend-talent-box-service';
import { BgTalentBoxScreen } from './screen';

/** The BG CEO's Talent Box: the whole group but its BG CEO. Anyone without that seat gets not found. */
export default async function YearendBgTalentBoxPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireModule('performance');
  const q = await searchParams;
  const bg = typeof q.bg === 'string' ? q.bg : undefined;
  const view = await withBgBoxDeps({ seat: 'bg', bg }, {}, async (tx, deps, options) => ({
    box: await loadTalentBox(tx, deps), options, scopeKey: deps.scopeKey,
  }));
  if (!view) notFound();
  const chosen = view.options.find((o) => o.key === view.scopeKey);
  if (!chosen) notFound();
  const nav = view.options.length > 1 ? (
    <nav className="mt-3 flex flex-wrap items-center gap-2 overflow-x-auto text-sm">
      <span className="text-muted-foreground">BG</span>
      {view.options.map((o) => (
        <Link key={o.key} href={`?bg=${encodeURIComponent(o.key)}`} aria-current={o.key === chosen.key ? 'page' : undefined}
          className={`rounded-full border px-3 py-1 ${o.key === chosen.key ? 'bg-primary text-primary-foreground' : ''}`}>{o.label}</Link>
      ))}
    </nav>
  ) : null;
  return <BgTalentBoxScreen key={chosen.key} pick={chosen.pick} unit={chosen.label} nav={nav} box={view.box} />;
}

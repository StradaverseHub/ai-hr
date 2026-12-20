'use client';
import { useRouter } from 'next/navigation';
import type { RewardAccessAdministration } from '@/packs/rewards/service';
import { rewardCycleLabel } from '@/packs/rewards/cycle-label';
import { CopyAccess } from './batch-access';

/** f38e5d8e — Copy from an earlier cycle (the one remaining button, board b47378d2), as an all-or-nothing reviewed batch.
 * Closing or saving returns to the Users table and redraws only the page (the frame stays). */
export function RewardAccessCopyPanel({ value }: { value: RewardAccessAdministration }) {
  const router = useRouter(), back = () => router.replace('/admin/rewards/access?tab=users', { scroll: false });
  const name = (id: string) => { const a = value.users.find(x => x.id === id) ?? value.members.find(x => x.userId === id); return a?.name ?? a?.email ?? id; };
  const scope = (id: string) => { const r = value.reviews.find(x => x.id === id); return r ? `${r.company} / ${r.unit} · ${rewardCycleLabel(r.cycle, r.year)}` : ''; };
  return <CopyAccess value={value} labels={{ name, scope }} onSaved={back} onCancel={back}/>;
}

'use server';
/** The BG CEO's Talent Box move and lock. Every call works out the viewer's seat again on the server. */
import { requireModule } from '@/lib/authz';
import { withBgBoxDeps, type BgSeatPick } from '@/packs/performance/onehr/yearend-bg-box-host';
import { lockBgTalentBox } from '@/packs/performance/onehr/yearend-talent-box-lock';
import { moveTalentBox } from '@/packs/performance/onehr/yearend-talent-box-service';

export async function moveOnBgTalentBox(pick: BgSeatPick, subjectId: number, perf: string, potential: string, remark: string): Promise<string> {
  await requireModule('performance');
  try {
    // The host asks the one part-dates reader.
    const res = await withBgBoxDeps({ seat: 'bg', bg: pick.bg === undefined ? undefined : String(pick.bg) }, {},
      (tx, deps) => moveTalentBox(tx, deps, Number(subjectId), String(perf), String(potential), String(remark)));
    if (!res) return "You can't do this.";
    return res.ok ? res.message : res.error;
  } catch {
    return "That change wasn't saved. Refresh the page and try again.";
  }
}

export async function lockOnBgTalentBox(pick: BgSeatPick, seen: string): Promise<string> {
  await requireModule('performance');
  try {
    // The host's dates, Round 2 and talent status ratio decide.
    const res = await withBgBoxDeps({ seat: 'bg', bg: pick.bg === undefined ? undefined : String(pick.bg) }, {},
      (tx, deps) => lockBgTalentBox(tx, deps, String(seen)));
    if (!res) return "You can't do this.";
    return res.ok ? res.message : res.error;
  } catch {
    return "The Talent Box wasn't locked. Refresh the page and try again.";
  }
}

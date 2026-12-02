/** Board 5785648f: a review shows the reward year of its cycle, whatever name was typed when the cycle was set up
 *  ("2025 Annual Compensation Review" in a 2026 cycle reads "2026 · Annual Compensation Review"). Saved names are
 *  unchanged; only the display drops a leading four-digit year and puts the cycle's own year in front. */
export function rewardCycleLabel(name: string | null | undefined, year: number): string {
  const rest = (name ?? '').replace(/^\s*\d{4}(?=\D|$)\s*[·:\-–—]?\s*/, '').trim();
  return rest ? `${year} · ${rest}` : String(year);
}

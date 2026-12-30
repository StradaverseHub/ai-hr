/** What the page showed when Lock was pressed: a box that has changed since is not locked. */
export function boxStamp(people: readonly { id: number; pm: { band: string | null }; pot: { band: string | null } }[]): string {
  return people.map((p) => `${p.id}:${p.pm.band ?? ''}:${p.pot.band ?? ''}`).sort().join('|');
}

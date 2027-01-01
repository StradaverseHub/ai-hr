/**
 * The one rule from Personnel's company tree to OneHR's business group: the root of the company's tree (a unit under a
 * unit still belongs to the group at the top); a cycle stops the walk. The unit is the company itself.
 */
export function businessGroupOf(companies: ReadonlyMap<string, { parentId: string | null }>, companyId: string): string {
  let id = companyId;
  const seen = new Set<string>();
  for (let parent = companies.get(id)?.parentId; parent && companies.has(parent) && !seen.has(parent); parent = companies.get(id)?.parentId) {
    seen.add(id);
    id = parent;
  }
  return id;
}

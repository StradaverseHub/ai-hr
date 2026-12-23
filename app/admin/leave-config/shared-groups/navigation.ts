/** 0fad018e — the Shared Leave Groups addresses. The list keeps the screen's registered href. */
export const sharedGroupsRoot = '/admin/leave-config/shared-groups';
export const newSharedGroupHref = `${sharedGroupsRoot}/new`;
export const editSharedGroupHref = (id: string) => `${sharedGroupsRoot}/${id}/edit`;

/** How the list is searched, sorted and paged. Everything is in the address, so Back and a shared link keep it. */
export type SharedGroupsView = { search: string; sort: string; descending: boolean; after?: string; before?: string };

export function sharedGroupsHref(view: Partial<SharedGroupsView> & { saved?: string }): string {
  const query = new URLSearchParams();
  if (view.search) query.set('q', view.search);
  if (view.sort && view.sort !== 'name') query.set('sort', view.sort);
  if (view.descending) query.set('dir', 'desc');
  if (view.after) query.set('after', view.after);
  else if (view.before) query.set('before', view.before);
  if (view.saved) query.set('saved', view.saved);
  const text = query.toString();
  return text ? `${sharedGroupsRoot}?${text}` : sharedGroupsRoot;
}

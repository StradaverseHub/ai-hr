/** Board 59c30760: the addresses of the Auto Email Address Generator. The form opens under the list, on the same page. */
export const workEmailHref = '/admin/settings/work-email';
/** `place` is the list's own part of the address (search, page), so closing the form comes back to the same rows. */
export const workEmailListHref = (place: string) => (place ? `${workEmailHref}?${place}` : workEmailHref);
const opening = (what: string, place: string) => `${workEmailHref}?${what}${place ? `&${place}` : ''}#template-form`;
export const newWorkEmailTemplateHref = (place: string) => opening('new=1', place);
export const editWorkEmailTemplateHref = (id: string, place: string) => opening(`edit=${id}`, place);
export const copyWorkEmailTemplateHref = (id: string, place: string) => opening(`new=1&from=${id}`, place);

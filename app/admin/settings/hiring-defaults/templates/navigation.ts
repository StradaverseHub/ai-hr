/** Board 85115f2d: the Hiring Default Template addresses. The list is a card on the Hiring Defaults page. */
export const hiringDefaultsHref = '/admin/settings/hiring-defaults';
export const newHiringTemplateHref = `${hiringDefaultsHref}/templates/new`;
export const viewHiringTemplateHref = (id: string) => `${hiringDefaultsHref}/templates/${id}`;
export const editHiringTemplateHref = (id: string) => `${hiringDefaultsHref}/templates/${id}/edit`;

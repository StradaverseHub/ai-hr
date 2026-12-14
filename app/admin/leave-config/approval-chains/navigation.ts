/** d2736b4c — the Approval Workflow pages' addresses (the list keeps the screen's registered href). */
export const approvalTemplatesRoot = '/admin/leave-config/approval-chains';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isTemplateId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
export const templateHref = (id: string) => `${approvalTemplatesRoot}/${id}`;
export const editTemplateHref = (id: string) => `${approvalTemplatesRoot}/${id}/edit`;
export const copyTemplateHref = (id: string) => `${approvalTemplatesRoot}/new?copyFrom=${id}`;
export const previewTemplateHref = (id: string) => `${approvalTemplatesRoot}/${id}#template-preview`;

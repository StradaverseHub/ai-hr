import 'server-only';
import { getTranslations } from 'next-intl/server';
import { API_FIELDS } from '@/lib/outbound/api-fields';
import { personnelFieldLabel } from '@/lib/personnel-field-label';
import { PERSONNEL_FIELDS } from '@/lib/personnel-field-registry';
import type { ConnectionSummary } from '@/core/api-builder/connections';
import type { EditorConnection, EditorField } from './action-editor';

/** Board 4972accf — the fields an API action may offer (the explicit allow-list, lib/outbound/api-fields.ts), labelled
 * as Personnel labels them, in the registry's order. No employee data: field names only. */
export async function apiEditorFields(): Promise<EditorField[]> {
  const all = await getTranslations();
  const allowed = new Map(API_FIELDS.map(field => [field.id, field]));
  return PERSONNEL_FIELDS.flatMap(field => {
    const entry = allowed.get(field.id);
    if (!entry) return [];
    return [{ id: field.id, label: personnelFieldLabel(field, (key, fallback) => all.has(key) ? all(key) : fallback), section: `${field.tab} · ${field.section}`, sensitive: entry.class === 'sensitive', key: entry.key }];
  });
}

export const editorConnections = (rows: readonly ConnectionSummary[]): EditorConnection[] =>
  rows.filter(row => !row.archived).map(row => ({ id: row.id, name: row.name, receiverName: row.currentVersion.receiverName, companyIds: row.companyIds }));

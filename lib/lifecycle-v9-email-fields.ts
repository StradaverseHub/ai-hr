import { personnelMergeGroups } from './lifecycle-v9-personnel-merge-fields';
import { ORGANISATION_NAME_DEFAULTS } from './organisation-names';

const allowed = new Set([
  'employee.empNo', 'employee.name', 'nationality', 'gender', 'marital',
  'email', 'mobile', 'homePhone', 'personalEmail', 'address',
  'company.name', 'employee.department', 'employee.position', 'employee.supervisor',
  'joiner.joinDate', 'leaver.lastDay',
]);

export const lifecycleEmailFieldGroups = personnelMergeGroups.flatMap(group => {
  const fields = group.fields.filter(field => allowed.has(field.key));
  if (group.label === 'Employment › Organisation') {
    // Board 3c752416: the business_unit level reads as the default organisation name (Business Group).
    fields.splice(1, 0, { key: 'employee.businessUnit', label: ORGANISATION_NAME_DEFAULTS.en['businessGroup.one'] });
  }
  return fields.length ? [{ label: group.label, fields }] : [];
});

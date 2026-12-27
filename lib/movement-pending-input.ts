import { MOVEMENT_EMPLOYMENT_PERIOD_FIELDS } from './movement-employment-periods';
/** Client-safe field vocabulary shared by canonical Movement and its form projections. */
export const MOVEMENT_FLAT_FIELDS = [
  'orgDivision','employmentCategory','orgRegion','orgBranch','orgTeam','orgSection','orgLine','orgBase',
] as const;
export type MovementFlatField = (typeof MOVEMENT_FLAT_FIELDS)[number];
/** 2260a06b — the Employee Type end dates a comparison movement may maintain (flat employment columns). */
export const MOVEMENT_END_DATE_FIELDS = ['contractEndDate','internshipEndDate'] as const;
export type MovementEndDateField = (typeof MOVEMENT_END_DATE_FIELDS)[number];
/** The end date the given Employee Type keeps; Full-Time and Part-Time keep none. */
export const movementEndDateFieldFor = (employmentType: string | null | undefined): MovementEndDateField | null =>
  employmentType === 'contract' ? 'contractEndDate' : employmentType === 'intern' ? 'internshipEndDate' : null;

/** Names of saved scheduling inputs; absence stays distinct from an explicit clear. */
export const MOVEMENT_PENDING_COMPARISON_FIELDS = [
  'companyId','departmentId','positionId','businessUnitId','locationId','gradeId',
  'employmentType','managerEmploymentId','basicSalary','currency','payMode','paymentTerm','rateAmount','paymentMethod',
  ...MOVEMENT_FLAT_FIELDS,...MOVEMENT_END_DATE_FIELDS,...MOVEMENT_EMPLOYMENT_PERIOD_FIELDS,'confirmationDate',
] as const;
export const MOVEMENT_PENDING_INPUT_FIELDS = [...MOVEMENT_PENDING_COMPARISON_FIELDS,
  'blacklisted','terminationReasonCode','terminationNoticeDays','resignationDate','tenderResignationDate','resignationEffectiveDate',
] as const;
/** Board af21d85f — the input fields that carry pay. A record of a movement kept for reading never copies their values. */
const MOVEMENT_PAY_INPUT_FIELDS: ReadonlySet<string> = new Set(['basicSalary','currency','payMode','paymentTerm','rateAmount','paymentMethod']);
export const isMovementPayField = (field: string) => MOVEMENT_PAY_INPUT_FIELDS.has(field);
export type MovementPendingFormValues = Partial<Record<typeof MOVEMENT_PENDING_INPUT_FIELDS[number],string|null>>;
/** A presentation projection of explicitly recorded scalar values, never current/default facts. */
export function movementPendingFormValues(raw:unknown):MovementPendingFormValues {
  const values:MovementPendingFormValues={};
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return values;
  for(const key of MOVEMENT_PENDING_INPUT_FIELDS){
    if(!Object.prototype.hasOwnProperty.call(raw,key))continue;
    const value:unknown=Reflect.get(raw,key);
    if(value===null||typeof value==='string'||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value))values[key]=value===null?null:String(value);
  }
  return values;
}

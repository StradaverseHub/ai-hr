/** AI-native S6b (migration 9500): what "existing types keep today's behaviour" means, frozen for the tests.
 *
 * Before 9500 the AI disclosure step decided whether a type's name reached the model with one fixed word list,
 * SENSITIVE_LABEL in core/harness/disclosure.ts (retired by part B, spec v33: the mark decides there now). 9500 copies that decision into a stored mark: an existing type is
 * marked sensitive exactly when a name the application shows for it matches the list (coordinator ruling 1,
 * 14 December 2026). The list below is that expression as it stood on 14 December 2026. It is frozen here on purpose:
 * part B retires the live list, and the populated-upgrade fixtures must keep proving the backfill against the
 * behaviour the owner preserved, not against whatever the harness says later.
 *
 * The names "as the code reads them": a leave type's name and each localized name (i18n.<locale>.name, string values
 * only); a claim type's and a claim item's name; a pay item's name and its payslip label. Fictional data only. */

export const LEGACY_SENSITIVE_LABEL=/\b(?:medical|sick|ill(?:ness)?|hospital(?:i[sz]ation)?|outpatient|inpatient|clinic|dental|optical|health|surgery|quarantine|covid|cancer|chemo\w*|mental|counsell?ing|rehab\w*|disab\w*|maternity|paternity|pregnan\w*|prenatal|antenatal|miscarriage|fertility|ivf|hajj?|haji|umrah|pilgrim\w*|zakat|fitrah|religio\w*|baptism|union|court|garnish\w*|sakit|perubatan|rawatan|bersalin|kesihatan|kesatuan|mahkamah)\b/i;

export const AI_SENSITIVE_TABLES=['leave_type','claim_type','claim_item','pay_component'] as const;
export type AiSensitiveTable=(typeof AI_SENSITIVE_TABLES)[number];

type Row=Record<string,unknown>;
const isObject=(value:unknown):value is Row=>!!value&&typeof value==='object'&&!Array.isArray(value);

/** The names the application shows for one row of `table` (snake_case columns, as to_jsonb gives them). */
export function legacyTypeNames(table:AiSensitiveTable,row:Row):string[]{
 const names:unknown[]=[row.name];
 if(table==='leave_type'&&isObject(row.i18n))for(const value of Object.values(row.i18n))if(isObject(value))names.push(value.name);
 if(table==='pay_component')names.push(row.label);
 return names.filter((name):name is string=>typeof name==='string');
}

/** Whether 9500 marks this pre-existing row sensitive. */
export function legacyAiSensitive(table:AiSensitiveTable,row:Row,label:RegExp=LEGACY_SENSITIVE_LABEL):boolean{
 return legacyTypeNames(table,row).some(name=>label.test(name));
}

/** One name and whether today's list matches it, decided by hand (not by running the expression). English, Malay,
 * mixed case and near misses: a listed word inside a longer word, joined by an underscore or a digit, or spelt with a
 * non-ASCII letter that only a locale-aware lower() would fold to ASCII. */
export const NAME_FIXTURES:readonly (readonly [string,boolean])[]=Object.freeze([
 ['Annual Leave',false],
 ['Medical Leave',true],
 ['MEDICAL',true],
 ['mEdIcAl claim',true],
 ['Sick Leave',true],
 ['Sickness Leave',false],
 ['Sick_Leave',false],
 ['Sick-Leave',true],
 ['2Medical',false],
 ['Cuti Sakit',true],
 ['CUTI BERSALIN',true],
 ['Cuti Tahunan',false],
 ['Rawatan Pergigian',true],
 ['Elaun Perubatan',true],
 ['Kesihatan Mental',true],
 ['Yuran Kesatuan',true],
 ['Perintah Mahkamah',true],
 ['Hajj Leave',true],
 ['Haj',true],
 ['Haji',true],
 ['Umrah',true],
 ['Pilgrimage Leave',true],
 ['Hospitalisation',true],
 ['Hospitalization',true],
 ['Hospitality Allowance',false],
 ['Dental',true],
 ['Optical Claim',true],
 ['Union Dues',true],
 ['Unionised Staff Bonus',false],
 ['Court Order Deduction',true],
 ['Courtesy Allowance',false],
 ['Wage Garnishment',true],
 ['Chemotherapy',true],
 ['Rehabilitation',true],
 ['Disability Allowance',true],
 ['Pregnancy Check-up',true],
 ['Mental Health Day',true],
 ['Covid-19 Test',true],
 ['COVID19',false],
 ['COVID19 Quarantine',true],
 ['Religious Holiday',true],
 ['Zakat',true],
 ['Fitrah',true],
 ['Clinic Visit',true],
 ['Clinical Trial Stipend',false],
 ['Ill',true],
 ['Illness',true],
 ['Bill Payment',false],
 ['Illegal Parking Fine',false],
 ['Inpatient',true],
 ['Outpatient',true],
 ['Surgery',true],
 ['IVF',true],
 ['IVFX',false],
 ['Fertility',true],
 ['Maternity Leave',true],
 ['Paternity Leave',true],
 ['Fraternity Dinner',false],
 ['Antenatal',true],
 ['Prenatal Class',true],
 ['Miscarriage Leave',true],
 ['Baptism',true],
 ['Counselling',true],
 ['Counseling',true],
 ['Cancer Screening',true],
 ['Healthy Meals',false],
 ['Health',true],
 ['Annual\nSick',true],
 ['Médical',false],
 ['SAKİT',false],
 ['SICK LEAVE',false],
 ['Transport',false],
 ['Housing Allowance',false],
 ['',false],
]);

import {employmentPaymentMethodOnSql} from '../../core/employment-payment-method';
import {DEFAULT_MAYBANK_PAYMENT_SETTINGS} from '../../lib/maybank-payment-settings';
import {assertModuleEnabled} from '../../core/entitlements';
/** Authorised OCBC export snapshots; never payroll calculations or bank submission. */
import {createHash} from 'node:crypto';
import {and,asc,desc,eq,inArray,isNull,sql} from 'drizzle-orm';
import {type SessionContext,type Tx} from '../../db/client';
import {withPayrollHistoryTenant} from '../../packs/payroll/history';
import {myBankLabel} from '../../lib/my-banks';
import {appendEvent,actorOf} from '../../db/events';
import {company,companyBankProfile,companyStatutoryMy,companyStatutoryAuthority,employeeStatutoryMy,employment,payrollBatch,payslip,person,bankPaymentExport,payrollCycle,payPeriod} from '../../db/schema';
import {BANK_PAYMENT_BINARY_TYPES,BankPaymentFileError,type BankPaymentCategory,type BankPaymentDownload,type BankPaymentFiles,type BankPaymentOptions,type BankPaymentRequest} from '../country-pack';
import {buildOcbcFile,ocbcLhdnTaxIdentity,OcbcFileError,type OcbcFormat,type OcbcInput,type OcbcRow} from './ocbc-file';
import {buildMaybankV74File,type MaybankInput,type MaybankRow} from './maybank-v74-file';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {savedAllianceSettings} from '../../lib/alliance-payment-settings';
import {AllianceFileError,buildAllianceFile,type AllianceBuilt,type AllianceEisRow,type AllianceEmploymentChange,type AllianceInput,type AllianceKwspRow,type AllianceLhdnRow,
 type AllianceSalaryRow,type AllianceSocsoRow,type AllianceZakatRow} from './alliance-file';
import type {AllianceWorkbook} from './alliance-workbook';
import {monthWagesFrom,monthWageFor} from './statutory-month-wage';
import {borang8AStatusFor} from './borang-8a';
import {employmentInformationAt} from '../../core/information-correction-history';
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const requestFingerprint=(p:BankPaymentRequest)=>hash({companyId:p.companyId,bankProfileId:p.bankProfileId,formatId:p.formatId,periodKey:p.periodKey,paymentDate:p.paymentDate,runSeq:p.runSeq??null,testFile:p.testFile,reference:p.reference});
/** Board 6b7f4edf — every Alliance BizSmart layout, Text and Excel (`_excel`), and the category it pays. */
const ALLIANCE_LAYOUTS={salary_bp:'salary',salary_sbp:'salary',kwsp:'kwsp',socso:'socso',eis:'eis',lhdn:'lhdn',zakat:'zakat'} as const;
type AllianceLayout=keyof typeof ALLIANCE_LAYOUTS;
const FORMATS={'my.ocbc.salary':'salary','my.ocbc.kwsp':'kwsp','my.ocbc.socso':'socso','my.ocbc.lhdn':'lhdn','my.ocbc.zakat':'zakat','my.maybank74.salary':'salary','my.maybank74.kwsp':'kwsp','my.maybank74.socso':'socso','my.maybank74.lhdn':'lhdn','my.maybank74.zakat':'zakat',
 ...Object.fromEntries(Object.entries(ALLIANCE_LAYOUTS).flatMap(([layout,category])=>[['my.alliance.'+layout,category],['my.alliance.'+layout+'_excel',category]])) as Record<`my.alliance.${AllianceLayout}${''|'_excel'}`,BankPaymentCategory>} as const;
/** The Alliance layout and output a format id names, or null for any other bank's format. */
function allianceFormatOf(formatId:string):{layout:AllianceLayout;excel:boolean}|null{
 const match=/^my\.alliance\.([a-z_]+?)(_excel)?$/.exec(formatId);
 return match&&Object.hasOwn(ALLIANCE_LAYOUTS,match[1])?{layout:match[1] as AllianceLayout,excel:!!match[2]}:null;
}
/** Board 6b7f4edf — the Alliance format an account offers for a category: exactly the output its saved settings
 *  chose for that category (Text or Excel), or none when the category is off. */
function allianceFormatId(profile:typeof companyBankProfile.$inferSelect,category:BankPaymentCategory):string|null{
 const settings=savedAllianceSettings(profile.alliancePaymentSettings);
 const output=settings?.formats[category];
 if(!settings||!output)return null;
 return 'my.alliance.'+(category==='salary'?'salary_'+settings.salaryFileType:category)+(output==='excel'?'_excel':'');
}
function cents(value:unknown,label:string){const raw=String(value??'');if(!/^\d+(\.\d{1,2})?$/.test(raw))throw new OcbcFileError(`${label}: saved payroll amount is missing, negative or invalid.`);const [whole,fraction='']=raw.split('.');const amount=Number(whole)*100+Number(fraction.padEnd(2,'0'));if(!Number.isSafeInteger(amount))throw new OcbcFileError(`${label}: amount exceeds supported precision.`);return amount;}
async function authorize(tx:Tx,ctx:SessionContext,companyId:string,submission=false){
 assertModuleEnabled(ctx,'payroll',companyId);
 if(!ctx.userId)throw new BankPaymentFileError('Not found',404);
 const [row]=await tx.execute<{ok:boolean}>(sql`select app.is_admin_for(${companyId}::uuid) and (not ${submission} or app.can_admin_payroll_for(${companyId}::uuid)) as ok`);
 if(row?.ok!==true)throw new BankPaymentFileError('Not found',404);
}
/** The stored statutory payer wins over the company-wide primary account. Maybank
 * statutory files require that explicit mapping even when the primary is Maybank. */
async function submissionAccounts(
  tx: Tx, ctx: SessionContext, companyId: string, category: BankPaymentCategory, lock = false,
) {
  const scope = and(eq(companyBankProfile.tenantId, ctx.tenantId), eq(companyBankProfile.companyId, companyId));
  const query = tx.select().from(companyBankProfile).where(scope).orderBy(asc(companyBankProfile.id));
  const profiles = await (lock ? query.for('share') : query);
  const authority = category === 'kwsp' ? 'epf' : category;
  const mappingQuery = tx.select({
    bankProfileId: companyStatutoryAuthority.bankProfileId, accountNo: companyStatutoryAuthority.accountNo,
  }).from(companyStatutoryAuthority).where(and(
    eq(companyStatutoryAuthority.tenantId, ctx.tenantId),
    eq(companyStatutoryAuthority.companyId, companyId),
    eq(companyStatutoryAuthority.authority, authority),
  ));
  const [mapping] = category === 'salary' ? [] : await (lock ? mappingQuery.for('share') : mappingQuery);
  const mappedId = mapping?.bankProfileId ?? null;
  const primaries = profiles.filter(profile => profile.isPrimary);
  const configuredAccountId = mappedId ?? primaries[0]?.id ?? null;
  const candidates = configuredAccountId ? profiles.filter(profile => profile.id === configuredAccountId) : profiles;
  const accounts = candidates.flatMap(profile => {
    if (profile.currency !== 'MYR' || !profile.debitAccountNo.trim()) return [];
    // 6b7f4edf — only Alliance has an EIS / SIP file; OCBC and Maybank offer nothing for it (their files are unchanged).
    if (category === 'eis' && profile.bank !== 'alliance_bank') return [];
    if (profile.bank === 'ocbc_bank') return [{ profile, formatId: 'my.ocbc.' + category }];
    if (profile.bank === 'alliance_bank') { const formatId = allianceFormatId(profile, category); return formatId ? [{ profile, formatId }] : []; }
    if (profile.bank !== 'maybank' || (profile.maybankPaymentSettings ?? DEFAULT_MAYBANK_PAYMENT_SETTINGS).version !== '7.4') return [];
    if (category === 'salary' ? profile.txnType !== 'IBG' : profile.id !== mappedId) return [];
    return [{ profile, formatId: 'my.maybank74.' + category }];
  });
  const accountIssue: BankPaymentOptions['accountIssue'] =
    !profiles.length ? 'missing' :
    primaries.length > 1 ? 'multiple-primary' :
    accounts.length ? null :
    mappedId || (category !== 'salary' && category !== 'eis' && candidates.some(profile => profile.bank === 'maybank')) ? 'statutory-account' :
    'incompatible';
  return {
    accounts: accountIssue ? [] : accounts,
    configuredAccountId: accountIssue ? null : configuredAccountId,
    usesStatutoryAccount: mappedId !== null,
    accountIssue,
    employerReference: mapping?.accountNo?.trim() || undefined,
  };
}

/** One contributing-run definition for the picker, preview and locked generation. */
async function submissionRuns(
  tx: Tx, ctx: SessionContext, companyId: string, selection?: { periodKey: string; runSeq?: number },
) {
  const query = tx.select({
    id: payrollBatch.id,
    periodKey: payrollBatch.payPeriod,
    runSeq: payrollBatch.runSeq,
    runType: payrollBatch.runType,
    cycleName: payrollCycle.name,
    status: payrollBatch.status,
    monthStatus: payPeriod.status,
    stale: payrollBatch.needsRecalcAt,
    employeeCount: payrollBatch.employeeCount,
    payslipCount: sql<number>`(select count(*)::int from ${payslip} where ${payslip.batchId} = ${payrollBatch.id})`,
  }).from(payrollBatch).leftJoin(payrollCycle, and(
    eq(payrollCycle.id, payrollBatch.payrollCycleId), eq(payrollCycle.tenantId, payrollBatch.tenantId),
  )).innerJoin(payPeriod, and(
    eq(payPeriod.id, payrollBatch.payPeriodId), eq(payPeriod.tenantId, payrollBatch.tenantId),
    eq(payPeriod.companyId, payrollBatch.companyId), eq(payPeriod.period, payrollBatch.payPeriod),
  )).where(and(
    eq(payrollBatch.tenantId, ctx.tenantId), eq(payrollBatch.companyId, companyId),
    inArray(payrollBatch.status, ['processed', 'closed']), isNull(payrollBatch.historyImportAttemptId),
    selection ? eq(payrollBatch.payPeriod, selection.periodKey) : undefined,
    selection?.runSeq === undefined ? undefined : eq(payrollBatch.runSeq, selection.runSeq),
  )).orderBy(desc(payrollBatch.payPeriod), asc(payrollBatch.runSeq));
  return selection ? query.for('share', { of: payrollBatch }) : query;
}

type PaymentRun = Awaited<ReturnType<typeof submissionRuns>>[number];
function isClosedPaymentRun(run: PaymentRun) {
  return run.status === 'closed' && !run.stale && run.payslipCount > 0 && run.payslipCount === run.employeeCount;
}
function isClosedStatutoryMonth(runs: PaymentRun[]) {
  return runs.length > 0 && runs.every(run => run.monthStatus === 'closed' && isClosedPaymentRun(run));
}

async function source(tx:Tx,ctx:SessionContext,p:BankPaymentRequest){
 await authorize(tx,ctx,p.companyId,p.closedPayrollOnly);
 const format = Object.hasOwn(FORMATS, p.formatId) ? FORMATS[p.formatId as keyof typeof FORMATS] : undefined;
 if(!format)throw new OcbcFileError('Unknown bank payment format.');
 const maybank=p.formatId.startsWith('my.maybank74.'),allianceFormat=allianceFormatOf(p.formatId),alliance=allianceFormat!==null;let maybankEmployerReference:string|undefined;
 // 6b7f4edf stages 2 and 3 — Alliance KWSP, SOCSO, EIS and Zakat read their own fields into their own rows, so the
 // OCBC and Maybank rows (and files) are exactly what they were.
 const allianceStatutory=alliance&&(format==='kwsp'||format==='socso'||format==='eis'||format==='zakat');
 const allianceChanges=alliance&&(format==='socso'||format==='eis'),allianceZakat=alliance&&format==='zakat';
 // 6b7f4edf — an Alliance file names every problem of every employee at once; the other banks stop at the first.
 const problems:string[]=[];
 if(format==='salary'&&(!Number.isInteger(p.runSeq)||p.runSeq!<1||p.runSeq!>9999))throw new OcbcFileError('Choose exactly one ready payroll run for salary payment.');
 if(format!=='salary'&&p.runSeq!==undefined)throw new OcbcFileError('Statutory bank files cover the whole month. Remove the payroll run selection.');
 if(format==='salary'&&p.testFile)throw new OcbcFileError('Salary files cannot use the statutory test indicator.');
 if(p.closedPayrollOnly){
  const { lockPayrollPeriodsTx } = await import('../../packs/payroll/service');
  await lockPayrollPeriodsTx(tx, ctx, [{ companyId: p.companyId, payPeriod: p.periodKey }]);
 }
 const [co]=await tx.select({name:company.legalName,country:company.country,registrationNo:company.registrationNo,addressLine1:company.addressLine1,addressLine2:company.addressLine2,
  addressLine3:company.addressLine3,postcode:company.postcode,city:company.city,state:company.state,phone:company.phone}).from(company).where(and(eq(company.id,p.companyId),eq(company.tenantId,ctx.tenantId),p.closedPayrollOnly?isNull(company.archivedAt):undefined));
 if(!co||co.country!=='MY')throw new BankPaymentFileError('Not found',404);
 let bank: typeof companyBankProfile.$inferSelect | undefined;
 if (p.closedPayrollOnly) {
  const options = await submissionAccounts(tx, ctx, p.companyId, format, true);
  bank = options.accounts.find(account => account.profile.id === p.bankProfileId && account.formatId === p.formatId)?.profile;
  if (!bank) throw new BankPaymentFileError('The bank account or payment setup changed. Choose an eligible account again.', 409);
  maybankEmployerReference = options.employerReference;
 } else {
  [bank]=await tx.select().from(companyBankProfile).where(and(eq(companyBankProfile.id,p.bankProfileId),eq(companyBankProfile.companyId,p.companyId),eq(companyBankProfile.tenantId,ctx.tenantId))).for('share');
  if(!bank||bank.bank!==(maybank?'maybank':alliance?'alliance_bank':'ocbc_bank')||bank.currency!=='MYR'||alliance&&allianceFormatId(bank,format)!==p.formatId)throw new OcbcFileError('Choose a configured MYR bank account matching this file format and company.');
  if(maybank){
   const [mapping]=format==='salary'?[]:await tx.select({bankProfileId:companyStatutoryAuthority.bankProfileId,accountNo:companyStatutoryAuthority.accountNo}).from(companyStatutoryAuthority).where(and(eq(companyStatutoryAuthority.companyId,p.companyId),eq(companyStatutoryAuthority.tenantId,ctx.tenantId),eq(companyStatutoryAuthority.authority,format==='kwsp'?'epf':format)));
   maybankEmployerReference=mapping?.accountNo?.trim()||undefined;
   if(format==='salary'?!bank.isPrimary:mapping?.bankProfileId!==bank.id)throw new OcbcFileError('Configure this company payment category to use this bank account before generating a file.');
  }
 }
 if(maybank){
  if(format==='salary'&&bank.txnType!=='IBG')throw new OcbcFileError('This Maybank salary arrangement supports book transfers and IBG. A RENTAS arrangement requires its additional bank fields.');
  const today=todayInKualaLumpur(),days=(Date.parse(p.paymentDate+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000;if(days<0||days>90)throw new OcbcFileError('Maybank value date must be today or within the next 90 days.');
 }
 const batches = await submissionRuns(tx, ctx, p.companyId, { periodKey: p.periodKey, runSeq: p.runSeq });
 if(p.closedPayrollOnly && !(format === 'salary' ? batches.length === 1 && isClosedPaymentRun(batches[0]) : isClosedStatutoryMonth(batches))) {
  throw new BankPaymentFileError('Only complete, closed payroll runs are available. Refresh the payroll selection.', 409);
 }
 if(!batches.length)throw new OcbcFileError('No ready payroll runs exist for this selection. Imported history cannot initiate a bank payment.');
 if(batches.some(b=>b.stale))throw new OcbcFileError('Recalculate the selected payroll before generating its bank file.');
 const rows=await tx.select({employmentId:employment.id,personId:person.id,name:person.fullName,code:employment.employeeCode,method:employmentPaymentMethodOnSql(sql`${employment.id}`),net:payslip.netPay,statutory:payslip.statutory,runSeq:payrollBatch.runSeq,
  bank:employeeStatutoryMy.bankName,account:employeeStatutoryMy.bankAccountNo,ic:employeeStatutoryMy.icNumber,passport:employeeStatutoryMy.passportNumber,oldIc:employeeStatutoryMy.oldIcNumber,countryCode:employeeStatutoryMy.passportIssuingCountryCode,taxNumber:employeeStatutoryMy.taxNumber,socsoNumber:employeeStatutoryMy.socsoNumber,epfNumber:employeeStatutoryMy.epfNumber,
  resident:employeeStatutoryMy.bankPayeeResidency,citizenship:employeeStatutoryMy.epfCitizenship,
  customNameEnabled:employeeStatutoryMy.enableCustomHolderName,customName:employeeStatutoryMy.customHolderName,customIdEnabled:employeeStatutoryMy.enableCustomHolderId,customId:employeeStatutoryMy.customHolderId,
  // 6b7f4edf — read only for the Alliance file that needs them. Join and leave dates as of the month, as Borang 8A
  // reads them (corrections in force then); the zakat state, home address and phone for the Zakat file.
  joinDate:allianceChanges?employmentInformationAt('joinDate',sql`${payrollBatch.payPeriod} || '-01'`,sql`${employment.joinDate}`):sql<string|null>`null`,
  hiredOn:allianceChanges?employmentInformationAt('hiredOn',sql`${payrollBatch.payPeriod} || '-01'`,sql`${employment.hiredOn}`):sql<string|null>`null`,
  terminatedOn:allianceChanges?employment.terminatedOn:sql<string|null>`null`,
  // A death in the month is M, as Borang 8A reads it (borang8AStatusFor, the one owner of B, H and M).
  terminationType:allianceChanges?employment.terminationType:sql<string|null>`null`,
  zakatState:allianceZakat?employeeStatutoryMy.zakatState:sql<string|null>`null`,
  homeAddress1:allianceZakat?person.permanentAddressLine1:sql<string|null>`null`,homeAddress2:allianceZakat?person.permanentAddressLine2:sql<string|null>`null`,
  homeAddress3:allianceZakat?person.permanentAddressLine3:sql<string|null>`null`,homeCity:allianceZakat?person.permanentCity:sql<string|null>`null`,
  homeState:allianceZakat?person.permanentState:sql<string|null>`null`,homePostcode:allianceZakat?person.permanentPostcode:sql<string|null>`null`,
  mobilePhone:allianceZakat?person.phone:sql<string|null>`null`,
 }).from(payslip).innerJoin(payrollBatch,eq(payrollBatch.id,payslip.batchId)).innerJoin(employment,eq(employment.id,payslip.employmentId)).innerJoin(person,eq(person.id,employment.personId)).leftJoin(employeeStatutoryMy,eq(employeeStatutoryMy.personId,person.id))
 .where(inArray(payslip.batchId,batches.map(b=>b.id))).orderBy(asc(employment.employeeCode),asc(employment.id),asc(payrollBatch.runSeq));
 if(rows.length>100000)throw new OcbcFileError('Selection exceeds the bank file record limit.');
 const wages=monthWagesFrom(rows),grouped=new Map<string,MaybankRow>();
 const kwspRows=new Map<string,AllianceKwspRow>(),socsoRows=new Map<string,AllianceSocsoRow>(),eisRows=new Map<string,AllianceEisRow>(),zakatRows=new Map<string,AllianceZakatRow>();
 for(const r of rows){
  const key=r.code||r.employmentId,st=r.statutory as Record<string,unknown>|null;
  try{
  if(allianceStatutory){
   const ic=r.ic?.trim().replace(/[-\s]/g,'')||'';
   if(format==='kwsp'){
    const ee=cents(st?.epfEmployee,key+' employee EPF'),er=cents(st?.epfEmployer,key+' employer EPF');if(!ee&&!er)continue;
    const wage=monthWageFor(wages,r.employmentId);if(!wage.epfRecorded||wage.epfInconsistent)throw new OcbcFileError(`${key}: EPFable wages are missing or inconsistent across runs. Review the payroll before downloading.`);
    const prior=kwspRows.get(r.employmentId);
    kwspRows.set(r.employmentId,{key,name:r.name,employeeCode:r.code??'',memberNumber:r.epfNumber??'',identity:ic,oldIdentity:r.oldIc??'',
     employerCents:(prior?.employerCents??0)+er,employeeCents:(prior?.employeeCents??0)+ee,wageCents:cents(wage.epf,key+' EPFable wage')});
   }else if(format==='socso'||format==='eis'){
    // B for a join, M for a death, H for every other leaving: Borang 8A's own rule, written as the bank's guides list it
    // (owner decision 15 December 2026, ADR alliance-bank-files).
    const status=borang8AStatusFor({startIso:r.joinDate??r.hiredOn,stopIso:r.terminatedOn,terminationType:r.terminationType??null},p.periodKey);
    const change:AllianceEmploymentChange=status==='B'?{status,date:(r.joinDate??r.hiredOn)!}:status?{status,date:r.terminatedOn!}:{status:'',date:''};
    if(format==='socso'){
     const ee=cents(st?.socsoEmployee,key+' employee SOCSO'),er=cents(st?.socsoEmployer,key+' employer SOCSO'),skbbk=cents(st?.socsoSkbbk??0,key+' SKBBK');if(!ee&&!er&&!skbbk)continue;
     const wage=monthWageFor(wages,r.employmentId),prior=socsoRows.get(r.employmentId);
     socsoRows.set(r.employmentId,{key,name:r.name,identity:ic,socsoNumber:r.socsoNumber??'',employerCents:(prior?.employerCents??0)+er,employeeCents:(prior?.employeeCents??0)+ee,
      skbbkCents:(prior?.skbbkCents??0)+skbbk,wageCents:wage.socsoEis===null||wage.socsoEisInconsistent?null:cents(wage.socsoEis,key+' SOCSO wage'),change});
    }else{
     const ee=cents(st?.eisEmployee??0,key+' employee EIS'),er=cents(st?.eisEmployer??0,key+' employer EIS');if(!ee&&!er)continue;
     const prior=eisRows.get(r.employmentId);
     eisRows.set(r.employmentId,{key,name:r.name,identity:ic,oldIdentity:r.oldIc??'',socsoNumber:r.socsoNumber??'',employerCents:(prior?.employerCents??0)+er,employeeCents:(prior?.employeeCents??0)+ee,change});
    }
   }else{
    const amount=cents(st?.zakat??0,key+' salary-deducted Zakat');if(!amount)continue;const prior=zakatRows.get(r.employmentId);
    zakatRows.set(r.employmentId,{key,name:r.name,identity:ic,oldIdentity:r.oldIc??'',passport:r.passport??'',zakatState:r.zakatState,
     addressLines:[r.homeAddress1??'',r.homeAddress2??'',r.homeAddress3??''],city:r.homeCity??'',state:r.homeState??'',postcode:r.homePostcode??'',phone:r.mobilePhone??'',
     amountCents:(prior?.amountCents??0)+amount});
   }
   continue;
  }
  if(format==='salary'){
   if(r.method==='cash'||r.method==='cheque')continue;
   if(r.method!=='bank_transfer')throw new OcbcFileError(`${key}: set the employee payment method before generating a bank file.`);
   const amount=cents(r.net,key);if(!amount)continue;
   if(r.customNameEnabled&&!r.customName?.trim()||r.customIdEnabled&&!r.customId?.trim())throw new OcbcFileError(`${key}: complete the enabled custom account-holder details.`);
   grouped.set(r.employmentId,{key,name:r.customNameEnabled?r.customName!:r.name,employeeCode:r.code??'',bank:r.bank??'',account:r.account??'',identity:r.customIdEnabled?r.customId!:r.ic?.trim().replace(/[-\s]/g,'')||r.passport?.trim()||'',amountCents:amount,...(maybank?{resident:r.resident}:{})});
  }else if(format==='kwsp'){
   const ee=cents(st?.epfEmployee,key+' employee EPF'),er=cents(st?.epfEmployer,key+' employer EPF');if(!ee&&!er)continue;
   const wage=monthWageFor(wages,r.employmentId);if(!wage.epfRecorded||wage.epfInconsistent)throw new OcbcFileError(`${key}: EPFable wages are missing or inconsistent across runs. Review the payroll before downloading.`);
   const prior=grouped.get(r.employmentId);grouped.set(r.employmentId,{key,name:r.name,employeeCode:r.code??'',identity:r.ic?.trim().replace(/[-\s]/g,'')||(maybank?'':r.passport?.trim()||''),epfNumber:r.epfNumber??'',amountCents:0,wageCents:cents(wage.epf,key+' EPFable wage'),employeeCents:(prior?.employeeCents??0)+ee,employerCents:(prior?.employerCents??0)+er,...(maybank?{citizen:r.citizenship==='citizen',passport:r.passport??'',countryCode:r.countryCode??'',oldIdentity:r.oldIc??''}:{})});
  }else if(format==='socso'){
   const ee=cents(st?.socsoEmployee,key+' employee SOCSO'),er=cents(st?.socsoEmployer,key+' employer SOCSO'),skbbk=maybank?cents(st?.socsoSkbbk??0,key+' Lindung 24 Jam'):0,amount=ee+er+skbbk;if(!amount)continue;
   const prior=grouped.get(r.employmentId);grouped.set(r.employmentId,{key,name:r.name,identity:r.ic?.trim().replace(/[-\s]/g,'')||(maybank?'':r.socsoNumber?.trim()||''),amountCents:(prior?.amountCents??0)+amount,...(maybank?{employeeCents:(prior?.employeeCents??0)+ee,employerCents:(prior?.employerCents??0)+er,skbbkCents:(prior?.skbbkCents??0)+skbbk,socialSecurityNumber:r.socsoNumber??''}:{})});
  }else if(format==='lhdn'){
   const pcb=cents(st?.pcb??0,key+' PCB'),cp38=cents(st?.cp38??0,key+' CP38');if(!pcb&&!cp38)continue;
   let taxIdentity;try{taxIdentity=alliance?{taxNumber:r.taxNumber??'',wifeCode:''}:maybank?{taxNumber:(r.taxNumber??'').replace(/[-\s()]/g,''),wifeCode:(r.taxNumber??'').replace(/[-\s()]/g,'').slice(-1)}:ocbcLhdnTaxIdentity(r.taxNumber);}catch(error){if(error instanceof OcbcFileError)throw new OcbcFileError(`${key}: ${error.message}`);throw error;}
   const prior=grouped.get(r.employmentId);grouped.set(r.employmentId,{key,name:r.name,employeeCode:r.code??'',...taxIdentity,identity:r.ic?.trim().replace(/[-\s]/g,'')||'',oldIdentity:r.oldIc??'',passport:r.passport??'',countryCode:r.countryCode??'',pcbCents:(prior?.pcbCents??0)+pcb,cp38Cents:(prior?.cp38Cents??0)+cp38,amountCents:0,...(maybank?{citizen:r.citizenship==='citizen'}:{})});
  }else if(format==='zakat'){
   const amount=cents(st?.zakat??0,key+' salary-deducted Zakat');if(!amount)continue;const prior=grouped.get(r.employmentId);
   grouped.set(r.employmentId,{key,name:r.name,identity:r.ic?.trim().replace(/[-\s]/g,'')||'',oldIdentity:r.oldIc??'',passport:r.passport??'',paymentType:'PENDAPATAN',amountCents:(prior?.amountCents??0)+amount});
  }
  }catch(error){if(alliance&&error instanceof OcbcFileError&&!problems.includes(error.message)){problems.push(error.message);continue;}throw error;}
 }
 if(problems.length)throw new AllianceFileError(problems);
 const [statutory]=await tx.select().from(companyStatutoryMy).where(eq(companyStatutoryMy.companyId,p.companyId));
 const [zakatAuthority]=format==='zakat'?await tx.select({accountNo:companyStatutoryAuthority.accountNo}).from(companyStatutoryAuthority).where(and(eq(companyStatutoryAuthority.companyId,p.companyId),eq(companyStatutoryAuthority.tenantId,ctx.tenantId),eq(companyStatutoryAuthority.authority,'zakat'))):[];
 const bankFormat:OcbcFormat|null=format==='eis'?null:format;
 const input:OcbcInput|null=bankFormat&&{format:bankFormat,payer:{name:bank.orgName?.trim()||bank.accountName?.trim()||co.name,corporateId:bank.corporateId,account:bank.debitAccountNo,branch:bank.branch??'',employerReference:format==='kwsp'?statutory?.epfEmployerNo??'':format==='lhdn'?(statutory?.lhdnEmployerNo??'').replace(/\D/g,''):format==='zakat'?zakatAuthority?.accountNo??'':statutory?.socsoEmployerCode??'',settings:{contactName:bank.fileContactName??'',contactPhone:bank.fileContactPhone??'',stateCode:bank.fileStateCode??'',requireIdCheck:bank.requirePayeeIdCheck}},paymentDate:p.paymentDate,periodKey:p.periodKey,tapeId:1,testFile:p.testFile,reference:p.reference,rows:[...grouped.values()]};
 const maybankInput:MaybankInput|null=maybank&&bankFormat?{format:bankFormat,payer:{name:bank.orgName?.trim()||bank.accountName?.trim()||co.name,corporateId:bank.corporateId,account:bank.debitAccountNo,employerReference:maybankEmployerReference??'',registrationNo:co.registrationNo??'',settings:bank.maybankPaymentSettings??DEFAULT_MAYBANK_PAYMENT_SETTINGS,contactName:bank.fileContactName??'',contactPhone:bank.fileContactPhone??'',stateCode:bank.fileStateCode??''},paymentDate:p.paymentDate,periodKey:p.periodKey,tapeId:1,testFile:p.testFile,reference:p.reference,rows:[...grouped.values()]}:null;
 const allianceInput=allianceFormat&&allianceInputOf(allianceFormat,{p,bank,co,statutory,rows:[...grouped.values()],kwspRows,socsoRows,eisRows,zakatRows});
 const built=await buildFile({input,maybankInput,allianceInput,allianceExcel:allianceFormat?.excel??false},1);
 return {input,maybankInput,allianceInput,allianceExcel:allianceFormat?.excel??false,built,digest:hash({selection:{companyId:p.companyId,bankProfileId:p.bankProfileId,formatId:p.formatId,periodKey:p.periodKey,runSeq:p.runSeq??null},input,...(maybankInput?{maybankInput}:{}),...(allianceInput?{allianceInput}:{})}),companyName:co.name};
}
type AllianceSource={p:BankPaymentRequest;bank:typeof companyBankProfile.$inferSelect;co:{name:string;addressLine1:string|null;addressLine2:string|null;addressLine3:string|null;postcode:string|null;city:string|null;state:string|null;phone:string|null};
 statutory:typeof companyStatutoryMy.$inferSelect|undefined;rows:MaybankRow[];kwspRows:Map<string,AllianceKwspRow>;socsoRows:Map<string,AllianceSocsoRow>;eisRows:Map<string,AllianceEisRow>;zakatRows:Map<string,AllianceZakatRow>};
/** The Alliance writer input of one layout. Text and Excel of a layout take the same input, except that the LHDN Excel
 *  template also carries the employer block (company, SSM number, address, phone, officer). */
function allianceInputOf(f:{layout:AllianceLayout;excel:boolean},a:AllianceSource):AllianceInput{
 // Key order is the digest's: `format` first, as stage 1 wrote it, so a stage 1 file's preview digest is unchanged.
 const {p,bank,co,statutory}=a,dated={paymentDate:p.paymentDate,periodKey:p.periodKey,tapeId:1};
 switch(f.layout){
  case 'salary_bp':case 'salary_sbp':return {format:f.layout,...dated,description:savedAllianceSettings(bank.alliancePaymentSettings)?.description??null,idCheck:bank.requirePayeeIdCheck,
   rows:a.rows.map((row):AllianceSalaryRow=>({key:row.key,name:row.name,employeeCode:row.employeeCode??'',bank:row.bank??'',account:row.account??'',amountCents:row.amountCents,identity:row.identity??''}))};
  case 'lhdn':{
   const place=[[co.postcode,co.city].filter(Boolean).join(' '),co.state].filter(Boolean).join(', ');
   return {format:'lhdn',...dated,employerNumber:(statutory?.lhdnEmployerNo??'').replace(/\D/g,''),
    ...(f.excel?{employer:{name:co.name,registrationNo:statutory?.ssmRegistrationNo?.trim()??'',address:[co.addressLine1,co.addressLine2,co.addressLine3,place].map(part=>(part??'').trim()).filter(Boolean).join(', '),
     phone:co.phone?.trim()??'',officer:bank.fileContactName?.trim()??''}}:{}),
    rows:a.rows.map((row):AllianceLhdnRow=>({key:row.key,name:row.name,employeeCode:row.employeeCode??'',taxNumber:row.taxNumber??null,identity:row.identity??'',oldIdentity:row.oldIdentity??'',passport:row.passport??'',countryCode:row.countryCode??'',pcbCents:row.pcbCents??0,cp38Cents:row.cp38Cents??0}))};
  }
  case 'kwsp':return {format:'kwsp',...dated,employerNumber:statutory?.epfEmployerNo??'',officer:bank.fileContactName??'',contactPhone:bank.fileContactPhone??'',rows:[...a.kwspRows.values()]};
  case 'socso':return {format:'socso',...dated,employerCode:statutory?.socsoEmployerCode??'',registrationNo:statutory?.ssmRegistrationNo??'',rows:[...a.socsoRows.values()]};
  // EIS files under the same PERKESO employer code as SOCSO (lib/statutory-authority-display.ts).
  case 'eis':return {format:'eis',...dated,employerCode:statutory?.socsoEmployerCode??'',registrationNo:statutory?.ssmRegistrationNo??'',rows:[...a.eisRows.values()]};
  case 'zakat':return {format:'zakat',...dated,rows:[...a.zakatRows.values()]};
 }
}
type SourceInputs={input:OcbcInput|null;maybankInput:MaybankInput|null;allianceInput:AllianceInput|null;allianceExcel:boolean};
/** One file from a source's inputs and its Tape ID. An Alliance Excel file loads its workbook writer (and SheetJS) only
 *  when one is asked for. */
async function buildFile(v:SourceInputs,tapeId:number):Promise<AllianceBuilt|AllianceWorkbook>{
 if(v.allianceInput){
  if(!v.allianceExcel)return buildAllianceFile({...v.allianceInput,tapeId});
  const {buildAllianceWorkbook}=await import('./alliance-workbook');
  return buildAllianceWorkbook({...v.allianceInput,tapeId});
 }
 if(v.maybankInput)return buildMaybankV74File({...v.maybankInput,tapeId});
 if(!v.input)throw new OcbcFileError('Unknown bank payment format.');
 return buildOcbcFile({...v.input,tapeId});
}
/** 6b7f4edf — a refused Alliance file leaves a record of who tried what, and how many problems stopped it, in its own
 *  transaction after the refusing one has rolled back. No file and no row detail are stored: the problems name
 *  employees and the person who asked already sees them. Recording never hides the refusal itself. */
async function recordAllianceRefusal(ctx:SessionContext,p:BankPaymentRequest,error:unknown){
 if(!(error instanceof AllianceFileError)||!p.formatId.startsWith('my.alliance.'))return;
 try{
  await withPayrollHistoryTenant(ctx,tx=>appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'company-bank-profile',aggregateId:p.bankProfileId,eventType:'bank-payment-file.refused',actor:actorOf(ctx),
   payload:{companyId:p.companyId,bankProfileId:p.bankProfileId,format:p.formatId,periodKey:p.periodKey,runSeq:p.runSeq??null,problemCount:error.problems.length}}));
 }catch(recordError){console.error('[alliance-file] refusal record failed',recordError instanceof Error?recordError.message:recordError);}
}
async function refusalRecorded<T>(ctx:SessionContext,p:BankPaymentRequest,run:()=>Promise<T>):Promise<T>{
 try{return await run();}catch(error){await recordAllianceRefusal(ctx,p,error);throw error;}
}
const previewOf=(value:Awaited<ReturnType<typeof source>>,p:{paymentDate:string;periodKey:string})=>({digest:value.digest,recordCount:value.built.recordCount,totalCents:value.built.totalCents,companyName:value.companyName,paymentDate:p.paymentDate,periodKey:p.periodKey,
 // 6b7f4edf — employees a file leaves out for a stated reason (Zakat paid to another state), named for the operator.
 ...('notices' in value.built&&value.built.notices?.length?{notices:value.built.notices.map(notice=>({kind:'zakat-state' as const,...notice}))}:{})});
export const ocbcBankPaymentFiles:BankPaymentFiles={
 submissionOptions: (ctx, p) => withPayrollHistoryTenant(ctx, async tx => {
  await authorize(tx, ctx, p.companyId, true);
  const [owner] = await tx.select({ id: company.id }).from(company).where(and(
    eq(company.id, p.companyId), eq(company.tenantId, ctx.tenantId), eq(company.country, 'MY'), isNull(company.archivedAt),
  )).limit(1);
  if (!owner) throw new BankPaymentFileError('Not found', 404);
  const { accounts, configuredAccountId, accountIssue, usesStatutoryAccount } = await submissionAccounts(tx, ctx, p.companyId, p.category);
  const runs = await submissionRuns(tx, ctx, p.companyId);
  const byPeriod = new Map<string, typeof runs>();
  for (const run of runs) {
   const group = byPeriod.get(run.periodKey);
   if (group) group.push(run);
   else byPeriod.set(run.periodKey, [run]);
  }
  const periods = [...byPeriod].flatMap(([periodKey, group]) => {
   const closed = group.filter(isClosedPaymentRun);
   if (!closed.length || p.category !== 'salary' && !isClosedStatutoryMonth(group)) return [];
   return [{ periodKey, runs: p.category === 'salary' ? closed.map(({ runSeq, cycleName, runType }) => ({ runSeq, cycleName, runType })) : [] }];
  });
  return {
   accountIssue, configuredAccountId, usesStatutoryAccount, periods,
   accounts: accounts.map(({ profile, formatId }) => ({
    id: profile.id, bankName: myBankLabel(profile.bank), label: profile.accountLabel ?? '',
    accountNumber: profile.debitAccountNo, formatId,
   })),
  };
 }),
 preview:(ctx,p)=>refusalRecorded(ctx,p,()=>withPayrollHistoryTenant(ctx,async tx=>previewOf(await source(tx,ctx,p),p))),
 // AI v2 P2-2a: the Salary payroll loop's bank check. The company's first OCBC MYR account (the bank file screen
 // offers the same accounts) and the salary format; a preview only, so no Tape ID is used and nothing is recorded.
 salaryRunPreview:(ctx,p)=>withPayrollHistoryTenant(ctx,async tx=>{
  await authorize(tx,ctx,p.companyId);
  const [account]=await tx.select({id:companyBankProfile.id}).from(companyBankProfile).where(and(eq(companyBankProfile.companyId,p.companyId),eq(companyBankProfile.tenantId,ctx.tenantId),
   eq(companyBankProfile.bank,'ocbc_bank'),eq(companyBankProfile.currency,'MYR'))).orderBy(asc(companyBankProfile.createdAt),asc(companyBankProfile.id)).limit(1);
  if(!account)return null;
  const request={companyId:p.companyId,bankProfileId:account.id,formatId:'my.ocbc.salary',periodKey:p.periodKey,paymentDate:p.paymentDate,runSeq:p.runSeq,testFile:false,reference:'PAYROLL CHECK'};
  return previewOf(await source(tx,ctx,request),request);
 }),
 download:(ctx,p)=>refusalRecorded(ctx,p,()=>withPayrollHistoryTenant(ctx,async tx=>{
  await authorize(tx,ctx,p.companyId,p.closedPayrollOnly);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'bank-file-request:'+ctx.tenantId+':'+ctx.userId+':'+p.requestKey},0))`);
  const [existing]=await tx.select().from(bankPaymentExport).where(and(eq(bankPaymentExport.tenantId,ctx.tenantId),eq(bankPaymentExport.actorUserId,ctx.userId!),eq(bankPaymentExport.requestKey,p.requestKey)));
  if(existing){if(existing.companyId!==p.companyId||existing.bankProfileId!==p.bankProfileId||existing.sourceDigest!==p.expectedDigest||existing.requestFingerprint!==requestFingerprint(p))throw new BankPaymentFileError('This download request changed. Preview it again.',409);return storedFile(existing);}
  // Drop transport-only confirmation fields before hashing the canonical request.
  const {expectedDigest,requestKey,...request}=p,value=await source(tx,ctx,request);
  if(value.digest!==expectedDigest)throw new BankPaymentFileError('Payroll or bank details changed after preview. Preview the file again.',409);
  const [sequence]=await tx.execute<{tape_id:number}>(sql`select app.next_bank_payment_tape(${p.companyId}::uuid,${p.paymentDate}::date) as tape_id`);
  const tapeId=Number(sequence.tape_id);
  if(!Number.isInteger(tapeId)||tapeId<1||tapeId>999)throw new OcbcFileError('All 999 bank Tape IDs for this value date have been used. Choose another payment date.');
  const built=await buildFile(value,tapeId);
  // 9560 — a text file is stored as its characters, an Excel file as its bytes with its media type: exactly one of the two.
  const body=typeof built.content==='string'?{content:built.content}:{content:null,contentBytes:Buffer.from(built.content),contentType:(built as AllianceWorkbook).contentType};
  const [saved]=await tx.insert(bankPaymentExport).values({tenantId:ctx.tenantId,companyId:p.companyId,bankProfileId:p.bankProfileId,actorUserId:ctx.userId!,requestKey,requestFingerprint:requestFingerprint(request),valueDate:p.paymentDate,tapeId,format:p.formatId,sourceDigest:value.digest,filename:built.filename,...body,recordCount:built.recordCount,totalCents:built.totalCents}).returning({id:bankPaymentExport.id});
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'bank-payment-export',aggregateId:saved.id,eventType:'bank-payment-file.generated',actor:actorOf(ctx),payload:{companyId:p.companyId,bankProfileId:p.bankProfileId,format:p.formatId,periodKey:p.periodKey,recordCount:built.recordCount,totalCents:built.totalCents,testFile:p.testFile}});
  return storedFile({filename:built.filename,...body});
 })),
};
/** The file as stored: its text, or its Excel bytes and media type (the 9560 check keeps exactly one). */
function storedFile(row:{filename:string;content:string|null;contentBytes?:Buffer|null;contentType?:string|null}):BankPaymentDownload{
 if(row.content!==null)return {content:row.content,filename:row.filename};
 if(!row.contentBytes?.length||!isBinaryType(row.contentType))throw new Error('Stored bank file has no content.');
 return {content:new Uint8Array(row.contentBytes),filename:row.filename,contentType:row.contentType};
}
const isBinaryType=(value:string|null|undefined):value is (typeof BANK_PAYMENT_BINARY_TYPES)[number]=>(BANK_PAYMENT_BINARY_TYPES as readonly unknown[]).includes(value);

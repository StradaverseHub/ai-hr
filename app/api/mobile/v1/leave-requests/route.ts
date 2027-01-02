import { listLeaveRequestsPage,listEligibleLeaveTypesFor,pickName } from '@/core/read';
import { submitMobileLeave,MobileLeaveReplayConflict,MobileLeaveAbandoned } from '@/core/mobile-leave-command';
import * as leave from '@/packs/leave/service';
import { LeaveRequestsResponse,LeaveCommand,LeaveResult } from '@/lib/mobile-api/contract';
import { mobileRoute,MobileBadRequest } from '@/lib/mobile-api/handler';
import { mobileEmployment,mobileLocale } from '@/lib/mobile-api/request';
import { mobileTranslator } from '@/lib/mobile-api/server-text';
import { mobileForm } from '@/lib/mobile-api/body';
import { perEventOnWebText } from '@/lib/mobile-api/leave-routes';
import { replacementRefusalText } from '@/lib/leave-annual-replacement-words';
import { publicErrorMessage } from '@/lib/public-error';
export const GET = mobileRoute(LeaveRequestsResponse,async(s,req)=>{
  const employmentId=await mobileEmployment(s,req);
  const page=employmentId?await listLeaveRequestsPage(s,{employmentIds:[employmentId],limit:50,offset:0}):{total:0,rows:[]};
  return {employmentId,total:page.total,items:page.rows.map(r=>({id:r.id,type:r.leaveType,from:r.startDate,to:r.endDate,status:r.status,partial:!!r.hasRejectedDates}))};
});
export const POST = mobileRoute(LeaveResult,async(s,req)=>{
  const employmentId=await mobileEmployment(s,req);
  if(!employmentId)throw new MobileBadRequest('No own employment');
  const form=await mobileForm(req,['command','document'],11*1024*1024);
  let command:ReturnType<typeof LeaveCommand.parse>;
  try{command=LeaveCommand.parse(JSON.parse(String(form.get('command'))));}catch{throw new MobileBadRequest('Invalid command');}
  // a32e894e: a type HR made inactive while the form was open goes on to requestLeave, which refuses it with a sentence the
  // app can show (and an earlier submission of this very request still answers with its receipt).
  const chosen=(await listEligibleLeaveTypesFor(s,employmentId,mobileLocale(req))).find(t=>t.id===command.leaveTypeId);
  if(!chosen&&!(await leave.isLeaveTypeInactive(s,command.leaveTypeId)))throw new MobileBadRequest('Type not available');
  const file=form.get('document');
  if(file!=null&&(!(file instanceof File)||!file.size||file.name.length>200))throw new MobileBadRequest('Invalid document');
  try{
    return await submitMobileLeave(s,employmentId,command,file instanceof File?{fileName:file.name,mimeType:file.type,content:Buffer.from(await file.arrayBuffer())}:undefined);
  }catch(e){
    if(e instanceof leave.LeaveTypeNotOfferedError)return {outcome:'refused' as const,code:'leave_refused' as const,
      message:(await mobileTranslator(mobileLocale(req),'leave.errors'))('typeNotOffered')??e.message};
    // b3a88b4c — said in the employee's language, and before the class it extends.
    if(e instanceof leave.ReplacementLeaveNotAssignedError)return {outcome:'refused' as const,code:'leave_refused' as const,
      message:(await mobileTranslator(mobileLocale(req),'leave.errors'))('replacementNotAssigned')??e.message};
    // 559b2b0e — likewise: short notice is submitted as Emergency Leave here, and no active Emergency Leave is there to use.
    if(e instanceof leave.LeaveNoticeConversionUnavailableError)return {outcome:'refused' as const,code:'leave_refused' as const,
      message:(await mobileTranslator(mobileLocale(req),'leave.errors'))('convertUnavailable',{typeName:chosen?.name??e.typeName??''})??e.message};
    // 2bea4d8e — leave given per event, as itself or as what short notice made of the application: it is applied for on the web.
    if(e instanceof leave.EventDateRequiredError){
      const filedAs=leave.leaveTypeOfRefusal(e);
      return {outcome:'refused' as const,code:'leave_refused' as const,
        message:await perEventOnWebText(req,filedAs?pickName(filedAs.name,filedAs.i18n,mobileLocale(req)):chosen?.name??e.leaveTypeName,filedAs!=null)??e.message};
    }
    // a57a182b — half a day on a date with a full day of approved Annual Leave: which date, and what to apply for.
    const replacement=leave.annualReplacementRefusal(e,true);
    if(replacement){
      const locale=mobileLocale(req),t=await mobileTranslator(locale,'leave.annualReplacement');
      return {outcome:'refused' as const,code:'leave_refused' as const,
        message:replacementRefusalText(replacement,pickName(replacement.type.name,replacement.type.i18n,locale),locale,(key,values)=>t(key,values)??'')||publicErrorMessage(e)};
    }
    // Only explicit domain error constructors may send a message. Never database/driver/Error.message.
    const domain=Object.entries(leave).some(([name,value])=>/^(Leave|InsufficientLeave|NegativeLeave|CombinedLeave|UnpaidConsent|DuplicateLeave|MarriageLeave|HourlyLeave|MissingReject|AnnualLeave).*Error$/.test(name)&&typeof value==='function'&&e instanceof (value as typeof Error));
    if(domain||e instanceof MobileLeaveReplayConflict||e instanceof MobileLeaveAbandoned){
      const reason=publicErrorMessage(e),filedAs=leave.leaveTypeOfRefusal(e);
      // 559b2b0e — refused as the Emergency Leave it would be submitted as: said before that leave type's own reason.
      const message=filedAs?(await mobileTranslator(mobileLocale(req),'leave.errors'))('refusedAsConverted',{typeName:pickName(filedAs.name,filedAs.i18n,mobileLocale(req)),reason})??reason:reason;
      return {outcome:'refused' as const,code:'leave_refused' as const,message};
    }
    throw e;
  }
});

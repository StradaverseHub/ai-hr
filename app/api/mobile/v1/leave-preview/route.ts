import { listEligibleLeaveTypesFor } from '@/core/read';
import { HourlyLeaveTimeRangeError,previewLeaveDeduction } from '@/packs/leave/service';
import { LeaveCommand,LeavePreviewResponse } from '@/lib/mobile-api/contract';
import { mobileRoute,MobileBadRequest } from '@/lib/mobile-api/handler';
import { mobileEmployment,mobileLocale } from '@/lib/mobile-api/request';
import { mobileTranslator } from '@/lib/mobile-api/server-text';
import { annualReplacementPlain } from '@/lib/leave-annual-replacement-words';
import { mobileInput } from '@/lib/mobile-api/body';
import { perEventOnWebText } from '@/lib/mobile-api/leave-routes';
import { todayInKualaLumpur } from '@/lib/hr-date';
export const POST = mobileRoute(LeavePreviewResponse,async(s,req)=>{
  const employmentId=await mobileEmployment(s,req);
  const command=LeaveCommand.safeParse(await mobileInput(req));
  if(!employmentId||!command.success)throw new MobileBadRequest('Invalid preview');
  const locale=mobileLocale(req),chosen=(await listEligibleLeaveTypesFor(s,employmentId,locale)).find(t=>t.id===command.data.leaveTypeId);
  if(!chosen)throw new MobileBadRequest('Type not available');
  // Hourly: only a complete From/To window is previewed, through the rule requestLeave deducts by (core D5(c)
  // hourlyLeaveWindow/hourlyLeaveDays). An incomplete or malformed window keeps v1's original answer, days null:
  // a figure is never invented, and the submission refuses the window itself.
  const NO_FIGURE={days:null,unpaidDays:null,emergencySplit:false,overrides:[]};
  const hourly=command.data.durationType==='hourly';
  if(hourly&&(!command.data.fromTime||!command.data.toTime))return NO_FIGURE;
  let result:Awaited<ReturnType<typeof previewLeaveDeduction>>;
  try{result=await previewLeaveDeduction(s,{...command.data,employmentId,today:todayInKualaLumpur()});}
  catch(e){if(hourly&&e instanceof HourlyLeaveTimeRangeError)return NO_FIGURE;throw e;}
  // a57a182b: which approved Annual Leave the approval would replace, in the web form's own sentences.
  const annualReplacement=result.annualReplacement?annualReplacementPlain(result.annualReplacement,await mobileTranslator(locale,'leave.annualReplacement'),{typeName:chosen.name,audience:'own',last:false,locale}):null;
  // 2bea4d8e: leave given per event is refused when it is sent (leave-requests), so it is said before. Not while there is no leave type
  // to convert the application to: that stops it first, and the app says so from the override. Emergency Leave that is split has no event.
  const conversion=result.overrides?.find(o=>o.action==='convert_to_emergency');
  const refused=result.eventQuota&&!result.isEmergencySplit&&!(conversion&&!conversion.toTypeName)
    ?await perEventOnWebText(req,conversion?.toTypeName??chosen.name,!!conversion):null;
  return {annualReplacement,refused,days:result.days,unpaidDays:result.unpaidDays??null,emergencySplit:result.isEmergencySplit,overrides:(result.overrides??[]).map(o=>({consentToken:o.consentToken,needsConsent:o.needsConsent,action:o.action,fromTypeName:o.fromTypeName,toTypeName:o.toTypeName,daysInAdvance:o.daysInAdvance,minAdvanceDays:o.minAdvanceDays,minAdvanceDayType:o.minAdvanceDayType,paidDays:o.paidDays,unpaidDays:o.unpaidDays}))};
});

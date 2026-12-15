import {leaveCcTarget,type LeaveCcTarget} from '../../lib/leave-approval-cc';
import {notificationEmailLink,notificationSmtpFailure,type NotificationEmailOutcome,type NotificationEmailError} from '../../lib/notification-email-model';
import type {WorkflowMail,WorkflowMailTarget} from './notifications';
/** d2736b4c — leave approval CC, the same private sequence as Attendance CC (deploy/identity-email/attendance-cc.ts):
 * the database supplies the complete target, the login is verified, the target is re-read at start, then SMTP. */
export type LeaveCcDeliveryPorts={
 target(id:string,token:string):Promise<unknown>;
 start(id:string,token:string,target:LeaveCcTarget):Promise<boolean>;
 finish(id:string,token:string,outcome:NotificationEmailOutcome,error:NotificationEmailError|null):Promise<boolean>;
};
export async function deliverLeaveCc(id:string,token:string,d:{origin:string;ready():Promise<boolean>;verifyRecipient(target:WorkflowMailTarget):Promise<'verified'|'changed'|'unavailable'>;send(target:WorkflowMailTarget,mail:WorkflowMail):Promise<void>;leaveCc:LeaveCcDeliveryPorts}) {
 if(!await d.ready())return{outcome:'unavailable' as const};
 const parsed=leaveCcTarget.safeParse(await d.leaveCc.target(id,token));
 if(!parsed.success){await d.leaveCc.finish(id,token,'skipped','notEligible');return{outcome:'skipped' as const};}
 // The link opens the app's home: a copied person may not be allowed to open the request itself.
 const target=parsed.data,recipient:WorkflowMailTarget={user_id:target.userId,subject:target.subject,email:target.email,category:'leave',link_path:'/',severity:'info',locale:target.locale};
 const link=notificationEmailLink(d.origin,recipient.link_path);
 const verified=await d.verifyRecipient(recipient);
 if(verified==='unavailable')return{outcome:'unavailable' as const};
 if(verified!=='verified'){await d.leaveCc.finish(id,token,'skipped','recipientChanged');return{outcome:'skipped' as const};}
 if(!await d.leaveCc.start(id,token,target))return{outcome:'busy' as const};
 let outcome:NotificationEmailOutcome='sent',error:NotificationEmailError|null=null;
 try{await d.send(recipient,{category:'leave',locale:target.locale,link,action:false,messageId:`<leave-cc-${id}@${new URL(d.origin).hostname}>`,leaveCc:target.message});}
 catch(cause){({outcome,error}=notificationSmtpFailure(cause));}
 if(!await d.leaveCc.finish(id,token,outcome,error))throw new Error('Leave CC result could not be recorded');
 return{outcome};
}

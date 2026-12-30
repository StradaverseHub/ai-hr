import {renderEmailDesign} from '../../lib/email-design/render';
import {emailDesignEnvelope,type EmailKind} from '../../lib/email-design/model';
import en from '../../i18n/filled/en';
import ms from '../../i18n/filled/ms';
import zh from '../../i18n/filled/zh';
import vi from '../../i18n/filled/vi';
import ta from '../../i18n/filled/ta';
import th from '../../i18n/filled/th';
import {privateWorkflowMessageSchema,type WorkflowMail} from './notifications';
import {attendanceCcMessage} from '../../lib/attendance-cc-mail';
import {leaveCcMessage} from '../../lib/leave-approval-cc';
import {assessmentReminderMessage,assessmentReminderSystemMessage} from '../../lib/assessment-reminder-message';
const catalogues={en:en.workflowEmail,ms:ms.workflowEmail,zh:zh.workflowEmail,vi:vi.workflowEmail,ta:ta.workflowEmail,th:th.workflowEmail};
const categoryNames={en:en.supportTickets.category,ms:ms.supportTickets.category,zh:zh.supportTickets.category,vi:vi.supportTickets.category,ta:ta.supportTickets.category,th:th.supportTickets.category};
const escape=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
/** OneHR's closing email: greeting, the desk's reply and a footer, inside the platform's frame. One pass of placeholders,
 *  so braces in a name or a reply stay as typed. */
function onehrReplyMessage(parts:{name:string;ticketNo:string;topic:string;reply:string},mail:WorkflowMail){
  const copy=catalogues[mail.locale],words=copy.onehrReply,values:Record<string,string>={name:parts.name,ref:parts.ticketNo,topic:parts.topic,reply:parts.reply};
  const fill=(text:string)=>text.replace(/\{(name|ref|topic|reply)\}/g,(_,key:string)=>values[key]);
  const lines=[words.greeting,words.resolved,words.reply].map(fill),footer=fill(words.footer),heading=fill(words.heading),reference=fill(words.reference);
  const paragraph=(line:string)=>`<p>${escape(line).replace(/\n/g,'<br>')}</p>`;
  return{subject:fill(words.subject),text:[heading,reference,...lines].join('\n\n')+`\n\n${copy.openApp}: ${mail.link}\n\n${footer}\n`,
    html:`<!doctype html><html lang="${mail.locale}"><body><h2>${escape(heading)}</h2><p>${escape(reference)}</p>${lines.map(paragraph).join('')}<p><a href="${escape(mail.link)}">${escape(copy.openApp)}</a></p><p><small>${escape(footer)}</small></p></body></html>`};
}

/** OneHR's assignment email, in the platform's frame. The ticket taken back carries no link. */
function onehrTaskMessage(parts:{name:string;given:boolean;ticketNo:string;category:string;unit:string},mail:WorkflowMail){
  const copy=catalogues[mail.locale],words=copy.onehrTask,categories:Record<string,string>=categoryNames[mail.locale];
  const values:Record<string,string>={name:parts.name,ref:parts.ticketNo,category:categories[parts.category]??parts.category,unit:parts.unit};
  const fill=(text:string)=>text.replace(/\{(name|ref|category|unit)\}/g,(_,key:string)=>values[key]);
  const heading=fill(parts.given?words.givenHeading:words.takenHeading),footer=fill(words.footer);
  const lines=(parts.given?[words.greeting,words.given,words.private,words.ticket,words.about,...(parts.unit?[words.unit]:[])]:[words.greeting,words.taken]).map(fill);
  const link=parts.given?`\n\n${words.open}: ${mail.link}`:'';
  return{subject:fill(parts.given?words.givenSubject:words.takenSubject),text:[heading,...lines].join('\n\n')+`${link}\n\n${footer}\n`,
    html:`<!doctype html><html lang="${mail.locale}"><body><h2>${escape(heading)}</h2>${lines.map(line=>`<p>${escape(line)}</p>`).join('')}${parts.given?`<p><a href="${escape(mail.link)}">${escape(words.open)}</a></p>`:''}<p><small>${escape(footer)}</small></p></body></html>`};
}

/** Fixed alerts or validated assessment summaries; the isolated service owns delivery. */
export function workflowEmailSystemMessage(mail:WorkflowMail,openingInDesign=false) {
  const copy=catalogues[mail.locale],label=copy.categories[mail.category];
  if(mail.privateMessage){const message=privateWorkflowMessageSchema.parse(mail.privateMessage);if(message.onehrReply)return onehrReplyMessage(message.onehrReply,mail);if(message.onehrTask)return onehrTaskMessage(message.onehrTask,mail);return{subject:message.subject,text:message.body+`\n\n${copy.openApp}: ${mail.link}\n`,html:`<!doctype html><html lang="${mail.locale}"><body>${message.body.split('\n').map(line=>`<p>${escape(line)}</p>`).join('')}<p><a href="${escape(mail.link)}">${escape(copy.openApp)}</a></p></body></html>`};}
  if(mail.attendanceCc){
    const message=attendanceCcMessage.parse(mail.attendanceCc),labels=copy.attendanceCc;
    const date=new Intl.DateTimeFormat(mail.locale,{timeZone:'Asia/Kuala_Lumpur',dateStyle:'medium',timeStyle:'short'}).format(new Date(message.occurredAt));
    const lines=[`${labels.reference}: ${message.reference}`,`${labels.applicant}: ${message.applicant}`,`${labels.level}: ${message.level}`,`${labels.action}: ${labels.actions[message.action]}`,`${labels.actor}: ${message.actor}`,`${labels.when}: ${date}`,labels.notice];
    return{subject:copy.subject.replace('{category}',label),text:lines.join('\n')+`\n\n${copy.openApp}: ${mail.link}\n`,html:`<!doctype html><html lang="${mail.locale}"><body>${lines.map(line=>`<p>${escape(line)}</p>`).join('')}<p><a href="${escape(mail.link)}">${escape(copy.openApp)}</a></p></body></html>`};
  }
  if(mail.leaveCc){
    // d2736b4c — the fixed leave CC lines. Never the reason, remarks or attachments (the message schema has none).
    const message=leaveCcMessage.parse(mail.leaveCc),labels=copy.leaveCc;
    const date=new Intl.DateTimeFormat(mail.locale,{timeZone:'Asia/Kuala_Lumpur',dateStyle:'medium',timeStyle:'short'}).format(new Date(message.occurredAt));
    const dates=message.startDate===message.endDate?message.startDate:`${message.startDate} – ${message.endDate}`;
    const lines=[`${labels.applicant}: ${message.applicant}`,`${labels.leaveType}: ${message.leaveType}`,`${labels.dates}: ${dates}`,
      ...(message.level!==null?[`${labels.level}: ${message.level}`]:[]),`${labels.action}: ${labels.actions[message.action]}`,`${labels.actor}: ${message.actor}`,`${labels.when}: ${date}`,labels.notice];
    return{subject:labels.subject.replace('{action}',labels.actions[message.action]),text:lines.join('\n')+`\n\n${copy.openApp}: ${mail.link}\n`,html:`<!doctype html><html lang="${mail.locale}"><body>${lines.map(line=>`<p>${escape(line)}</p>`).join('')}<p><a href="${escape(mail.link)}">${escape(copy.openApp)}</a></p></body></html>`};
  }
  if(mail.assessmentTasks){
    return assessmentReminderSystemMessage({tasks:mail.assessmentTasks,words:mail.assessmentWords},mail.locale,mail.link,openingInDesign);
  }
  const subject=copy.subject.replace('{category}',label),alert=mail.action?copy.actionAlert:copy.alert;
  return {subject,text:`${alert}\n\n${copy.openApp}: ${mail.link}\n`,html:`<!doctype html><html lang="${mail.locale}"><body><p>${escape(alert)}</p><p><a href="${escape(mail.link)}">${escape(copy.openApp)}</a></p></body></html>`};
}

/** The isolated sender validates documents again; raw administrator HTML never crosses IPC. */
export function workflowEmailMessage(mail:WorkflowMail){
 const kind:EmailKind=mail.attendanceCc?'attendance_cc':mail.assessmentTasks?'assessment_reminder':`workflow.${mail.category}`;
 const design=mail.design?emailDesignEnvelope.parse(mail.design):null;
 if(design&&(design.kind!==kind||design.locale!==mail.locale))throw Error('Email design binding changed.');
 if(mail.assessmentTasks)return assessmentReminderMessage({tasks:mail.assessmentTasks,words:mail.assessmentWords},mail.locale,mail.link,design);
 const system=workflowEmailSystemMessage(mail);
 const rendered=renderEmailDesign(design?.document??null,kind,mail.locale,{subject:system.subject,text:system.text,link:mail.link},{...design?.data,category:mail.category});
 return mail.privateMessage?{...rendered,subject:system.subject}:rendered;
}

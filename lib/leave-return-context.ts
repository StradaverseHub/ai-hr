import { OWN_LEAVE_LIST_PATH } from './own-leave-list';

/** Return navigation is an allowlisted UI context, never an arbitrary client URL. */
export function withLeaveEmploymentContext(href:string,employmentId:string|undefined):string{
  if(!employmentId)return href;
  if(!/^\/leave\?/.test(href)||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(employmentId))throw Error('Invalid own leave return context.');
  return href+'&employmentId='+encodeURIComponent(employmentId);
}
/** What an action taken from the Leave Application History may carry back: the list's own view and the page's state. */
const RETURN_FIELDS = ['hStatus','hTab','hType','hFrom','hTo','hSort','hAfter','hBefore','leaveYear','year','state','loaded','warnHoliday','employmentId'];
/**
 * Where an action on one's own leave lands. From the Leave Application History (`leaveOrigin=history`) it goes back to
 * that list, on its own screen since c7655244 (Leave › Approval Status), with the view it was taken from. From anywhere
 * else (the leave calendar's pills, an older form) it goes to Leave Request, as before.
 */
export function leaveSelfReturnUrl(formData: FormData, key: 'error' | 'toast', value: string): string {
  const query = new URLSearchParams();
  const fromList = formData.get('leaveOrigin') === 'history';
  if (fromList) {
    const incoming = new URLSearchParams(String(formData.get('leaveContext') ?? ''));
    for (const name of RETURN_FIELDS) {
      for (const item of incoming.getAll(name)) if (item.length <= 200) query.append(name,item);
    }
  }
  query.set(key,value);
  return `${fromList ? OWN_LEAVE_LIST_PATH : '/leave'}?${query}`;
}

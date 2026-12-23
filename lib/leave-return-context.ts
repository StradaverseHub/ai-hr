/** Return navigation is an allowlisted UI context, never an arbitrary client URL. */
export function withLeaveEmploymentContext(href:string,employmentId:string|undefined):string{
  if(!employmentId)return href;
  if(!/^\/leave\?/.test(href)||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(employmentId))throw Error('Invalid own leave return context.');
  return href+'&employmentId='+encodeURIComponent(employmentId);
}
/** What an action taken from the Leave Application History may carry back: the list's own view and the page's state. */
const RETURN_FIELDS = ['hStatus','hTab','hType','hFrom','hTo','hSort','hAfter','hBefore','leaveYear','year','state','loaded','warnHoliday','employmentId'];
export function leaveSelfReturnUrl(formData: FormData, key: 'error' | 'toast', value: string): string {
  const query = new URLSearchParams();
  if (formData.get('leaveOrigin') === 'history') {
    const incoming = new URLSearchParams(String(formData.get('leaveContext') ?? ''));
    for (const name of RETURN_FIELDS) {
      for (const item of incoming.getAll(name)) if (item.length <= 200) query.append(name,item);
    }
  }
  query.set(key,value);
  return `/leave?${query}`;
}

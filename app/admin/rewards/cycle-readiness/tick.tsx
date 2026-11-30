'use client';
import {useFormStatus} from 'react-dom';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {signReadinessItemAction} from './actions';

/** v42 cfgReady's tick box: ticking signs the item off, unticking removes the sign-off. The change saves at once and the
 * page reopens at the same row (the save keeps the app frame). */
export function ReadinessTick({cycleId,code,signed,filter,label}:{cycleId:string;code:string;signed:boolean;filter:string;label:string}){
 return<ActionNavigateForm action={signReadinessItemAction}>
  <input type="hidden" name="cycleId" value={cycleId}/>
  <input type="hidden" name="code" value={code}/>
  <input type="hidden" name="signed" value={signed?'0':'1'}/>
  <input type="hidden" name="filter" value={filter}/>
  {/* Keyed by the saved state: the form is reset after its action (React 19), which returns a box to its default, so
      the default is the saved state and a changed state mounts a fresh box. */}
  <Box key={signed?'signed':'open'} code={code} signed={signed} label={label}/>
 </ActionNavigateForm>;
}
function Box({code,signed,label}:{code:string;signed:boolean;label:string}){
 const {pending}=useFormStatus();
 return<input type="checkbox" id={`rd-${code}`} defaultChecked={signed} disabled={pending} aria-label={label}
  onChange={event=>event.currentTarget.form?.requestSubmit()}
  className="size-[18px] cursor-pointer accent-primary disabled:cursor-wait disabled:opacity-60"/>;
}

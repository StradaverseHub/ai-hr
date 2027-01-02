'use client';
import type {ReactNode} from 'react';
import {useActionFeedbackLabels,type ActionKind} from '@/components/action-feedback';
import {SameSpace} from './same-space';

/** 274894d1 — a button of a client screen that keeps its size and the focus while its action runs. It stays pressable for the browser
 *  (a disabled button loses the focus), so the caller ignores a press while it is busy. For a form's submit button: SteadySubmit. */
export function SteadyButton({busy,kind='saving',brief=false,children,...props}:Omit<React.ButtonHTMLAttributes<HTMLButtonElement>,'type'|'children'>&{busy:boolean;/** The word shown while it runs. */kind?:Extract<ActionKind,'saving'|'processing'|'loading'>;
 /** 0c66303a — keeps its own word beside the spinner, and the word of `kind` is only read out: a small button has no room to keep for it in every language. */brief?:boolean;children:ReactNode}){
 const label=useActionFeedbackLabels()[kind];
 return <button {...props} type="button" aria-disabled={busy||props['aria-disabled']||undefined} aria-busy={busy||undefined}>
  <SameSpace center show={busy?'busy':'idle'} options={[{key:'idle',text:children},{key:'busy',text:<><span className="action-spinner" aria-hidden="true" style={busy?undefined:{animation:'none'}}/>{brief?<>{children}<span className="sr-only"> {label}</span></>:label}</>}]}/>
 </button>;
}

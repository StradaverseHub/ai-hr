import type { ReactNode } from 'react';
import { Sparkles } from 'lucide-react';

const TEXT = 'rounded-[14px] px-3.5 py-2.5 text-[0.97rem] leading-normal';

/** OneHR's chat bubble: the agent's grey one beside the red spark tile, the person's own filled one on the
 *  right. The label is for screen readers unless `shown` (a completed or draft message). `below` sits under the agent's bubble, in its column. The parent is a flex column. */
export function ChatBubble({ who, label, shown, children, below }: {
  who: 'agent' | 'user'; label: string; shown?: boolean; children: ReactNode; below?: ReactNode;
}) {
  if (who === 'user') {
    return <div data-bubble="user" className={`max-w-[80%] self-end whitespace-pre-wrap rounded-br-[4px] bg-primary text-primary-foreground ${TEXT}`}><span className="sr-only">{label}: </span>{children}</div>;
  }
  return (
    <div className="flex max-w-[80%] items-start gap-2 self-start">
      <span data-spark aria-hidden className="grid size-[26px] flex-none place-items-center rounded-lg bg-destructive"><Sparkles className="size-[15px] text-white!" fill="currentColor" /></span>
      <div className="min-w-0">
        <div data-bubble="agent" className={`whitespace-pre-wrap rounded-bl-[4px] bg-muted ${TEXT}`}><span className={shown ? 'block text-xs font-semibold text-muted-foreground' : 'sr-only'}>{shown ? label : `${label}: `}</span>{children}</div>
        {below}
      </div>
    </div>
  );
}

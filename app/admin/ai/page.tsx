import { redirect } from 'next/navigation';

/** Everything about AI is managed on AI settings, which also says who provides the AI. This address forwards there; it
 * reads no session and no data (the destination applies the requireAdmin guard). */
export default function AiConfigRedirect() {
  redirect('/control-tower/agents');
}

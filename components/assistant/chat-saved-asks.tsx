'use client';
import * as React from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { runSavedAskFromChatAction, savedAsksForChatAction, type ChatSavedAskRun, type ChatSavedAskTeam } from '@/app/assistant/launcher-actions';

type Ask = ChatSavedAskTeam['asks'][number];
type Answer = Readonly<{ kind: 'answered'; node: React.ReactNode }> | Readonly<{ kind: 'refused'; message: string }>;

/** AI-native P4-5 — the saved asks of the caller's own teams, in the floating chat (owner, 22 December 2026: group
 * administrators build saved asks on AI Centre › Operations › Teams; the team's people run them; "ship, members next").
 *
 * Read each time the window opens (savedAsksForChatAction): the teams the caller is on, as the database's row security
 * shows them. Nothing is drawn while there are none, while either setting is off for the chat's company, or when the read
 * fails or is slow: the chat works as before. Run is the Teams page's own Run: one Ask turn as this person, in the chat's
 * company, with only the ask's tools their own catalogue offers. Its answer is drawn below the ask as the chat draws a
 * reply, or as one plain line. It is not a turn of this chat: the conversation neither continues from it nor changes. */
export function ChatSavedAsks() {
  const t = useTranslations('aiCentre.teams.asks');
  const [teams, setTeams] = React.useState<readonly ChatSavedAskTeam[]>([]);
  React.useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const found = await savedAsksForChatAction();
        if (live && Array.isArray(found)) setTeams(found);
      } catch { /* No list: the chat is unchanged. */ }
    })();
    return () => { live = false; };
  }, []);
  if (!teams.length) return null;
  return (
    <details data-chat-saved-asks className="rounded-xl border border-border px-3">
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">{t('chat.title')}</summary>
      <div className="space-y-3 pb-3">
        <p className="text-xs text-muted-foreground">{t('chat.help')}</p>
        {teams.map(team => (
          <section key={team.teamId} data-chat-saved-ask-team={team.teamId} className="space-y-1">
            <h3 className="text-xs font-semibold text-muted-foreground">{team.teamName}</h3>
            <ul aria-label={t('listOf', { name: team.teamName })} className="list-none divide-y divide-border p-0">
              {team.asks.map(ask => <ChatSavedAsk key={ask.id} teamId={team.teamId} ask={ask} />)}
            </ul>
          </section>
        ))}
      </div>
    </details>
  );
}

function ChatSavedAsk({ teamId, ask }: { teamId: string; ask: Ask }) {
  const t = useTranslations('aiCentre.teams.asks');
  const [running, setRunning] = React.useState(false);
  const [answer, setAnswer] = React.useState<Answer | null>(null);
  async function run() {
    if (running) return;
    setRunning(true); setAnswer(null);
    let result: ChatSavedAskRun;
    try { result = await runSavedAskFromChatAction({ teamId, askId: ask.id }); } catch { result = { kind: 'refused', message: t('run.failed') }; }
    setRunning(false);
    setAnswer(result.kind === 'answered' ? { kind: 'answered', node: result.answer } : result);
  }
  return (
    <li data-chat-saved-ask={ask.id} className="space-y-2 py-2">
      <p className="break-words text-sm">{ask.instruction}</p>
      <p className="text-xs text-muted-foreground">{t('toolsList', { tools: ask.tools.map(name => t(`tool.${name}`)).join(', ') })}</p>
      <Button type="button" className="pointer-coarse:min-h-11" disabled={running}
        aria-label={t('runNamed', { instruction: ask.instruction })} onClick={() => void run()}>{t('run.label')}</Button>
      <div data-chat-saved-ask-answer aria-live="polite" aria-busy={running}>
        {running && <p role="status" className="text-sm text-muted-foreground">{t('run.running')}</p>}
        {answer?.kind === 'answered' && <div className="min-w-0 max-w-full break-words leading-relaxed">{answer.node}</div>}
        {answer?.kind === 'refused' && <p role="status" className="text-sm">{answer.message}</p>}
      </div>
    </li>
  );
}

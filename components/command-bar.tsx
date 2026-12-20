'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Search, ArrowRight, Sparkles, UserCog, PieChart, Table2, Gift } from 'lucide-react';
import { DelegationManager } from '@/components/delegation-manager';
import { loadDelegationContextAction, type DelegationContext } from '@/app/delegations/actions';
import { OPEN_COMMAND_BAR_EVENT, askAiCentre, type OpenCommandBarDetail } from '@/lib/command-bar-events';
import { resolvePageContext } from '@/lib/ai/page-context';
import { storeAskHandoff } from '@/lib/today/ask-handoff';
import { useAiAskAvailable } from '@/components/ai-centre/ask-availability';
import { useScopedCommandEntries } from '@/components/scoped-command-index';
import { useNavIndex } from '@/components/nav-index-context';

/**
 * R44 delegation (Phase 1) — the product's FIRST global command bar. There was no search / cmdk primitive
 * anywhere, so this is built from scratch: a topbar trigger + a Cmd/Ctrl-K listener open a Radix Dialog with
 * a text box that substring-matches a small in-code registry of quick actions. It is deliberately generic
 * (add entries to COMMAND_ITEMS) — v1 ships one action, "Approval Delegation".
 *
 * Popup parity (feedback 29fe2d45): the delegation quick panel renders the SAME DelegationManager as the
 * /delegations page — coverage cascade, existing-delegation list, edit/revoke, history toggle, HR
 * on-behalf create — so the entire setup completes inside the popup; the full page is just a larger
 * workspace. Saving stays in the dialog (uniform action results, no redirect), and a loader failure shows
 * an error + retry instead of wrongly telling an approver they cannot delegate.
 */

type CommandItemId = 'delegation';

type CommandItem = {
  id: CommandItemId;
  /** i18n keys under the `commandBar` namespace. */
  titleKey: string;
  subtitleKey: string;
  /** Extra English keywords for substring match (title/subtitle are always matched too). */
  keywords: string[];
};

// The registry. Keep this the single source of truth for what the command bar can do — extend it, don't
// scatter conditionals through the render. Matching is a case-insensitive substring over the localized
// title + subtitle + these keywords.
const COMMAND_ITEMS: CommandItem[] = [
  {
    id: 'delegation',
    titleKey: 'delegationTitle',
    subtitleKey: 'delegationSubtitle',
    keywords: ['delegation', 'delegate', 'approval', 'cover', 'stand-in', 'standin', 'away', 'leave cover'],
  },
];

export function CommandBar() {
  const t = useTranslations('commandBar');
  // AI v2 W4 — "Ask AI Centre" from any page (approved mock-up CommandBar.dc.html). Offered only to a login the
  // shell already found may use the Assistant (components/ai-centre/ask-availability.tsx); the question still goes
  // through the conversation command and its checks. The page context shown is the closed area the side panel
  // knows (lib/ai/page-context.ts), never what is on the screen.
  const tAsk = useTranslations('aiAsk.commandBar');
  const areas = useTranslations('assistant.launcher.areas');
  const askAvailable = useAiAskAvailable();
  const pathname = usePathname() ?? '';
  const pageContext = resolvePageContext(pathname);
  const [askStatus, setAskStatus] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  // Which action's sub-panel is showing (null = the search list).
  const [active, setActive] = useState<CommandItemId | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Atelier round 1 — "Go to": the destinations the rail is showing this viewer (components/nav-index-context.tsx).
  // Published by the rail from its own filtered graph, so this lists nothing the viewer's rail hides; each
  // destination still enforces its own route guard. Every theme gets it: it is the same command bar.
  const { entries: navEntries, commands: moduleCommands = [] } = useNavIndex();
  const scopedEntries = useScopedCommandEntries();
  const router = useRouter();

  // Cmd/Ctrl-K opens the bar from anywhere; Escape is handled by the Dialog itself.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // r398 — the Monolith intent bar opens THIS dialog (lib/command-bar-events.ts) with whatever was typed
  // there as the query, so it searches the same registry and lands on the same panels. It never opens a
  // sub-panel directly: the list is where a match is chosen, exactly as from ⌘K.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<OpenCommandBarDetail>).detail;
      setActive(null);
      setQuery(typeof detail?.query === 'string' ? detail.query : '');
      setOpen(true);
    };
    window.addEventListener(OPEN_COMMAND_BAR_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_COMMAND_BAR_EVENT, onOpen);
  }, []);

  const reset = useCallback(() => {
    setQuery('');
    setActive(null);
    setAskStatus(null);
  }, []);

  const onOpenChange = useCallback(
    (next: boolean) => {
      setOpen(next);
      if (!next) reset();
    },
    [reset],
  );

  const q = query.trim().toLowerCase();
  const results = COMMAND_ITEMS.filter((item) => {
    if (!q) return true;
    const hay = [t(item.titleKey), t(item.subtitleKey), ...item.keywords].join(' ').toLowerCase();
    return hay.includes(q);
  });
  const navResults = navEntries
    .filter((e) => !q || [e.label, e.parent ?? '', e.section ?? ''].join(' ').toLowerCase().includes(q))
    .slice(0, q ? 20 : 10);
  const scopedResults = q ? scopedEntries.filter(entry => [entry.label,entry.context].join(' ').toLowerCase().includes(q)).slice(0,12) : [];
  // Board f25224d0: module Quick actions (Reward Desk Budget under APPS, rule shortcuts under RULES), in v42's order.
  const commandResults = moduleCommands
    .filter(entry => q ? [entry.label, entry.subtitle, ...entry.keywords].join(' ').toLowerCase().includes(q) : !entry.queryOnly)
    .slice(0, 14);
  const commandSections = (['apps', 'rules'] as const).map(section => ({ section, rows: commandResults.filter(entry => entry.section === section) }))
    .filter(group => group.rows.length > 0);
  const go = (href: string) => {
    onOpenChange(false);
    router.push(href);
  };
  const typed = query.trim().slice(0, 2000);
  const askOffered = askAvailable && typed.length > 0 && !(/^\/rewards(?:\/|$)/.test(pathname));
  // The question goes to the side panel or, on Ask, to the open chat (lib/command-bar-events.ts). Nothing on this page
  // takes it: it is carried, in this tab's storage and never the address, to a new Ask chat. No action runs from the
  // words: a reply can hold a prepared card, which waits for the person's Confirm.
  const ask = () => {
    if (!askOffered) return;
    const result = askAiCentre(typed);
    if (result === 'busy') { setAskStatus(tAsk('busy')); return; }
    if (result === 'sent') { onOpenChange(false); return; }
    let storage: Storage | null = null;
    try { storage = window.sessionStorage; } catch { /* No storage: Ask opens without the question. */ }
    storeAskHandoff(storage, typed);
    onOpenChange(false);
    router.push('/assistant?chatReset=' + Date.now().toString(36));
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Trigger asChild>
        {/* Search-field-looking trigger: fills the header's centre track on sm+ (w-full), collapses to a
            compact icon below sm. aria-label uses the visible text (placeholder) so the accessible name
            contains the label (WCAG 2.5.3); below sm the trigger is icon-only and still needs it. */}
        <button
          type="button"
          aria-label={t('placeholder')}
          className="inline-flex h-11 w-auto min-w-0 items-center max-sm:min-w-11 gap-2 rounded-md border border-input bg-card px-3 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground sm:w-full"
        >
          <Search className="size-4 shrink-0" />
          <span className="hidden truncate sm:inline">{t('placeholder')}</span>
          <kbd className="ml-auto hidden shrink-0 rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium sm:inline">
            ⌘K
          </kbd>
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        {/* Content owns the height AND is the single scroller (the house idiom across the repo's dialogs) —
            no inner vh-sized boxes, so nothing can be clipped with no scrollbar to recover it. The delegation
            state widens ONLY while it is active because the shared delegation table has a 720px floor and the
            padding chain (quick-panel p-4 + Card border + list wrapper p-4 = 68px) eats the headroom; the
            search list keeps its compact width. NB: the width guard is source-static — raising that table
            floor would clip again without failing a test. */}
        <Dialog.Content
          style={{ outline: 'none' }}
          className={`fixed left-1/2 top-[12vh] z-50 max-h-[76vh] w-[calc(100%-2rem)] ${
            active === 'delegation' ? 'max-w-4xl' : 'max-w-lg'
          } -translate-x-1/2 overflow-y-auto rounded-xl border border-border bg-popover text-popover-foreground shadow-lg`}
        >
          <Dialog.Title className="sr-only">{t('open')}</Dialog.Title>
          <Dialog.Description className="sr-only">{t('placeholder')}</Dialog.Description>
          {active === null ? (
            <>
              <div className="flex items-center gap-2 border-b border-border px-4 py-3">
                <Search className="size-4 shrink-0 text-muted-foreground" />
                {/* min-w-0/flex-1 is a defensive shrink guard, not the overlap fix - the r69 horizontal theory was measured false. */}
                <input
                  ref={inputRef}
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    // Rewards directory matches stay local. Elsewhere Enter retains the existing action order.
                    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                    if (scopedResults[0]) go(scopedResults[0].href);
                    else if (q && commandResults[0]) go(commandResults[0].href);
                    else if (results[0]) setActive(results[0].id);
                    else if (askOffered) ask();
                    else if (navResults[0]) go(navResults[0].href);
                  }}
                  placeholder={t('placeholder')}
                  className="h-12 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
              </div>
              <div className="p-3">
                {askOffered && (
                  <div data-command-bar-ask className="mb-2 space-y-1 border-b border-border pb-2">
                    <button
                      type="button"
                      onClick={ask}
                      className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="grid size-8 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                        <Sparkles aria-hidden className="size-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium">{tAsk('title')}</span>
                        <span className="block truncate text-xs text-muted-foreground">{typed}</span>
                      </span>
                      <ArrowRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    </button>
                    {pageContext && <p className="px-3 text-xs text-muted-foreground">{tAsk('onThisPage', { area: areas(pageContext.area) })}</p>}
                    <p className="px-3 text-xs text-muted-foreground">{tAsk('hint')}</p>
                    {askStatus && <p role="status" className="px-3 text-xs">{askStatus}</p>}
                  </div>
                )}
                {results.length === 0 && navResults.length === 0 && scopedResults.length === 0 && commandResults.length === 0 && !askOffered ? (
                  <div className="px-3 py-6 text-center text-sm text-muted-foreground">{t('noResults')}</div>
                ) : (
                  <ul className="space-y-1">
                    {results.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => setActive(item.id)}
                          className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-accent hover:text-accent-foreground"
                        >
                          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                            <UserCog className="size-4" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{t(item.titleKey)}</span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {t(item.subtitleKey)}
                            </span>
                          </span>
                          <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {scopedResults.length > 0 && <ul className="space-y-0.5" aria-label={t('goTo')}>
                  {scopedResults.map(entry => <li key={entry.href}><Link href={entry.href} onClick={() => onOpenChange(false)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm hover:bg-accent">
                    <span className="min-w-0 truncate font-medium">{entry.label}</span><span className="max-w-[45%] truncate text-xs text-muted-foreground">{entry.context}</span>
                  </Link></li>)}
                </ul>}
                {commandSections.map(group => <div key={group.section} data-command-section={group.section}>
                  <div className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t(group.section === 'apps' ? 'sectionApps' : 'sectionRules')}</div>
                  <ul className="space-y-0.5">
                    {group.rows.map(entry => <li key={`${entry.section}:${entry.label}`}>
                      <Link href={entry.href} onClick={() => onOpenChange(false)}
                        className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        <span aria-hidden className={`grid size-8 shrink-0 place-items-center rounded-md text-white ${entry.section === 'rules' ? 'bg-slate-700 dark:bg-slate-500' : 'bg-emerald-800 dark:bg-emerald-600'}`}>
                          {entry.section === 'rules' ? <Table2 className="size-4" /> : entry.href === '/rewards/budget' ? <PieChart className="size-4" /> : <Gift className="size-4" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{entry.label}</span>
                          <span className="block truncate text-xs text-muted-foreground">{entry.subtitle}</span>
                        </span>
                      </Link>
                    </li>)}
                  </ul>
                </div>)}
                {navResults.length > 0 && (
                  <>
                    <div className="px-3 pb-1 pt-3 text-xs font-medium text-muted-foreground">{t('goTo')}</div>
                    <ul className="space-y-0.5">
                      {navResults.map((e) => (
                        <li key={e.href}>
                          <Link
                            href={e.href}
                            onClick={() => onOpenChange(false)}
                            className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground"
                          >
                            <span className="min-w-0 flex-1 truncate font-medium">{e.label}</span>
                            <span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">
                              {[e.section, e.parent].filter(Boolean).join(' · ')}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            </>
          ) : active === 'delegation' ? (
            <DelegationQuickPanel onClose={() => onOpenChange(false)} onBack={() => setActive(null)} />
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * The quick "Approval Delegation" panel inside the command bar — now a thin SHELL (popup parity, feedback
 * 29fe2d45): back link, open-full link, a loading state, an error-with-retry state, and the shared
 * DelegationManager (the exact component the /delegations page renders). The context loads lazily on mount
 * via loadDelegationContextAction; the manager itself refetches after every save and history toggle.
 * A transient loader failure shows a retry — it is NEVER mapped to "you cannot delegate" anymore.
 */
function DelegationQuickPanel({ onClose, onBack }: { onClose: () => void; onBack: () => void }) {
  const t = useTranslations('commandBar');
  const [state, setState] = useState<
    { status: 'loading' } | { status: 'error' } | { status: 'ready'; ctx: DelegationContext }
  >({ status: 'loading' });

  // The fetch itself never sets state synchronously (only in the promise callbacks), so the mount effect
  // stays cascade-free; the retry handler flips back to 'loading' first — fine in an event handler.
  const fetchCtx = useCallback(() => {
    loadDelegationContextAction(false)
      .then((ctx) => setState({ status: 'ready', ctx }))
      .catch(() => setState({ status: 'error' }));
  }, []);

  useEffect(() => {
    fetchCtx();
  }, [fetchCtx]);

  const retry = () => {
    setState({ status: 'loading' });
    fetchCtx();
  };

  return (
    <div className="p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            ← {t('back')}
          </button>
          <span className="text-sm font-semibold">{t('delegationTitle')}</span>
        </div>
        <a href="/delegations" className="text-xs text-muted-foreground hover:underline" onClick={onClose}>
          {t('openFull')}
        </a>
      </div>

      {state.status === 'loading' ? (
        <div className="py-6 text-center text-sm text-muted-foreground">{t('loading')}</div>
      ) : state.status === 'error' ? (
        <div className="space-y-3 py-2 text-sm text-muted-foreground">
          <p>{t('loadError')}</p>
          <button type="button" onClick={retry} className="text-sm text-primary hover:underline">
            {t('retry')}
          </button>
        </div>
      ) : (
        <DelegationManager surface="popup" initialContext={state.ctx} />
      )}
    </div>
  );
}

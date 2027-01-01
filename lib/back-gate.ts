/**
 * 10581fd1 — THE BROWSER'S BACK, BEFORE THE ROUTER HEARS OF IT.
 *
 * A screen with unsaved changes has to stop a `popstate` that would take it away, and it can only do that when it is asked first: once
 * the router has heard it, the other page is on its way, whatever is said afterwards. Listening in the capture phase is not enough:
 * the event is the window's own, and a browser may call the window's listeners in the order they were added. The router adds its own
 * when the app starts, long before a screen is there. So one listener is added before the app starts (instrumentation-client.ts), and
 * a screen that needs it holds it for as long as it is on the page.
 *
 * It is kept on the window, so that every copy of this file means the same one.
 */
export type BackGate = (event: PopStateEvent) => void;

const GATES = Symbol.for('aihr.backGates');

function listening(): Set<BackGate> {
  const held = new Set<BackGate>();
  window.addEventListener('popstate', (event) => held.forEach((gate) => gate(event)), true);
  return held;
}
function gates(): Set<BackGate> {
  const own = window as Window & { [GATES]?: Set<BackGate> };
  return (own[GATES] ??= listening());
}

/** Once, before anything else listens to Back. */
export function listenBeforeTheRouter(): void {
  gates();
}

/** Asks `gate` first at every Back and Forward, until the returned function is called. It stops the event to keep it from the router. */
export function holdBack(gate: BackGate): () => void {
  gates().add(gate);
  return () => void gates().delete(gate);
}

/** The entry of the history the browser is on, as far as it tells. */
export type HistoryPlace = {
  key: string;
  /** Counted from the first entry of this site that stands without another site between. */
  at: number;
  /** The entry after this one, when it is of this document. */
  next: string | null;
  /** Going back from here stays in this document, or there is nothing to go back to. */
  backStays: boolean;
  /** Going forward from here stays in this document, or there is nothing to go forward to. */
  forwardStays: boolean;
};

type HistoryEntry = { readonly key: string; readonly index: number; readonly sameDocument: boolean };
type NavigationApi = {
  readonly currentEntry: HistoryEntry | null;
  /** How this document was last opened; also when it came back out of the browser's own cache. */
  readonly activation?: { readonly navigationType: string } | null;
  entries: () => readonly HistoryEntry[];
  traverseTo: (key: string) => { committed: Promise<unknown>; finished: Promise<unknown> };
};
const api = () => (window as unknown as { navigation?: NavigationApi }).navigation;

/**
 * Null where the browser has no Navigation API: Safari before 26.2, Firefox before 147.
 *
 * `entries()` leaves out every page of another site, so the first entry in it need not be the first of the tab, nor the last one the
 * last. Only when it names as many as `history.length` is nothing left out. Otherwise what is not seen counts as another document.
 */
export function historyPlace(): HistoryPlace | null {
  const navigation = api();
  const here = navigation?.currentEntry;
  if (!navigation || !here || here.index < 0) return null;
  const entries = navigation.entries();
  const complete = window.history.length === entries.length;
  const next = entries[here.index + 1];
  return {
    key: here.key,
    at: here.index,
    next: next?.sameDocument ? next.key : null,
    backStays: here.index > 0 ? entries[here.index - 1]!.sameDocument : complete,
    // A document just opened by a link or an address has nothing after it.
    forwardStays: entries.slice(here.index + 1).every((entry) => entry.sameDocument) && (complete || ['push', 'replace'].includes(navigation.activation?.navigationType ?? '')),
  };
}

/**
 * Moves to an entry of this document by its name. By name and not by a number of steps: HR may press Back again before the browser has
 * moved, and steps would add up to one too far. `refused` is called when it does not get there.
 */
export function returnToEntry(key: string, refused: () => void): void {
  const moved = api()!.traverseTo(key);
  moved.committed.catch(refused);
  moved.finished.catch(() => {});
}

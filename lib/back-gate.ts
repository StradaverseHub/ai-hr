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

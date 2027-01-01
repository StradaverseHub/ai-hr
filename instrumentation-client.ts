import { listenBeforeTheRouter } from '@/lib/back-gate';
import { NAVIGATION_START } from '@/lib/navigation-feedback';

// 10581fd1 — before the router adds its own listener, so a screen with unsaved changes is asked first when HR presses Back.
listenBeforeTheRouter();

export function onRouterTransitionStart(url: string) {
  window.dispatchEvent(new CustomEvent(NAVIGATION_START, { detail: url }));
}

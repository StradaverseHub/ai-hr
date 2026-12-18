/**
 * bcf3c0ce — a resolved employee view map with some lines hidden, for unit tests of the withholding machinery.
 *
 * Production no longer produces such a map: the per-line employee view setting is retired and
 * core/ess-view.resolveEssView returns every line visible whatever was stored. The projection, explanation and
 * rendering code downstream still honours a `false` line defensively, and these tests keep that behaviour pinned
 * by building the map directly instead of through the (now constant) resolver.
 */
import { ESS_VIEW_COMPONENT_KEYS, type ResolvedEssView } from '../../core/ess-view';

export function essViewHiding(hidden: Record<string, boolean> | null | undefined): ResolvedEssView {
  return Object.fromEntries(ESS_VIEW_COMPONENT_KEYS.map((k) => [k, hidden?.[k] !== false])) as ResolvedEssView;
}

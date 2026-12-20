// Board 0364a272: per-language loaders for the default-filled catalogs, for code that picks a language at run time.
// Explicit imports rather than a template path, so every bundler sees each module.
import type { Locale } from '../config';
export const filledCatalogLoaders = {
  en: () => import('./en'), ms: () => import('./ms'), zh: () => import('./zh'),
  th: () => import('./th'), vi: () => import('./vi'), ta: () => import('./ta'),
} satisfies Record<Locale, () => Promise<{ default: unknown }>>;
export const filledAiCentreCatalogLoaders = {
  en: () => import('./ai-centre/en'), ms: () => import('./ai-centre/ms'), zh: () => import('./ai-centre/zh'),
  th: () => import('./ai-centre/th'), vi: () => import('./ai-centre/vi'), ta: () => import('./ai-centre/ta'),
} satisfies Record<Locale, () => Promise<{ default: unknown }>>;

/**
 * Year-End slice 3a-i: the Talent Box limit SETTINGS, store port and writers.
 *
 * Mirrors OneHR app.py at cc994df2: _tb_ratio_scopes (the read), get_tb_limits, set_tb_limits, set_tb_master,
 * set_tb_ratio_scope, clear_tb_ratio_scope, tb_ratio_settings_for. The rules are in yearend-tbox-limits-model.ts; this file only
 * reads and writes the app_settings rows. `TbSettingsStore` is the port (the app_settings table behind it);
 * `createMemoryTbSettingsStore` serves the tests and counts its reads. Enforcement (the ratio check) is slice 3a-ii.
 *
 * One read for all settings: every reader asks the store ONCE for the kind's two keys plus the scope prefix.
 * set_tb_limits throws (KeyError in OneHR) on a missing tick before any write, so the settings stay as they were.
 */
import {
  TB_LIMIT_CURVES, TB_RATIO_KINDS, TB_RATIO_STATUS_KEYS, limitsFrom, ratioScopesFrom, ratioSettingsFor, tbScopeKey,
  type Rules, type TbKind, type TbPct, type TbResolved, type TbScopes,
} from './yearend-tbox-limits-model';

export interface TbSettingRow { key: string; value: string | null }
export interface TbSettingsStore {
  /** One batched read: the rows whose key is in `keys` or starts with `prefix`. */
  read(keys: readonly string[], prefix: string): Promise<TbSettingRow[]>;
  /** INSERT OR REPLACE, in order. */
  write(entries: readonly TbSettingRow[]): Promise<void>;
  remove(key: string): Promise<void>;
}

/** _tb_ratio_scopes(db, kind): one read of the kind's settings, shaped. */
export async function ratioScopes(store: TbSettingsStore, kind: TbKind = 'bg'): Promise<TbScopes> {
  const [kOn, kGrp, prefix] = TB_RATIO_KINDS[kind];
  return ratioScopesFrom(await store.read([kOn, kGrp], prefix), kind);
}
/** tb_ratio_settings_for(db, bg, unit). */
export async function ratioSettingsForStore(
  store: TbSettingsStore, bg: string | null, unit: string | null, kind: TbKind = 'bg', displayBg?: (bg: string) => string,
): Promise<TbResolved> {
  return ratioSettingsFor(await ratioScopes(store, kind), bg, unit, displayBg);
}
/** get_tb_limits(db): the All BG setting for the card. */
export async function getTbLimits(store: TbSettingsStore) { return limitsFrom(await ratioScopes(store)); }

function groupBlob(ticks: Record<string, boolean>, rules: Rules) {
  const t: Record<string, boolean> = {};
  for (const k of TB_RATIO_STATUS_KEYS) {
    if (!(k in ticks)) throw new Error(`KeyError: ${k}`);
    t[k] = !!ticks[k];
  }
  return { ticks: t, allow_rules: rules.map((r) => [r[0], r[1], r[2]]) };
}

/** set_tb_limits: the All BG (or Grade H) group setting. `pct` null keeps the stored shares (bg kind only; gradeh stores none). */
export async function setTbLimits(
  store: TbSettingsStore, on: boolean, ticks: Record<string, boolean>, pct: TbPct | null, rules: Rules, kind: TbKind = 'bg',
): Promise<void> {
  const [kOn, kGrp] = TB_RATIO_KINDS[kind];
  const grp: Record<string, unknown> = groupBlob(ticks, rules);
  if (kind === 'bg') {
    const use = pct ?? (await ratioScopes(store, kind)).pct;
    const out: TbPct = {};
    for (const c of TB_LIMIT_CURVES) {
      out[c] = {};
      for (const k of TB_RATIO_STATUS_KEYS) out[c][k] = Number(use[c][k]);
    }
    grp.pct = out;
  }
  const entries: TbSettingRow[] = [{ key: kOn, value: on ? '1' : '0' }, { key: kGrp, value: JSON.stringify(grp) }];
  // Written "0" and read nowhere (the old moves / stars switches); kept as OneHR keeps them.
  if (kind === 'bg') entries.push({ key: 'tb_limit_moves_on', value: '0' }, { key: 'tb_limit_stars_on', value: '0' });
  await store.write(entries);
}
/** set_tb_master: the kind's master switch only. */
export async function setTbMaster(store: TbSettingsStore, on: boolean, kind: TbKind = 'bg'): Promise<void> {
  await store.write([{ key: TB_RATIO_KINDS[kind][0], value: on ? '1' : '0' }]);
}
/** set_tb_ratio_scope: one business group's (or unit's) own setting. */
export async function setTbRatioScope(
  store: TbSettingsStore, bg: string, unit: string, on: boolean, ticks: Record<string, boolean>, rules: Rules, kind: TbKind = 'bg',
): Promise<void> {
  const blob = groupBlob(ticks, rules);
  await store.write([{ key: tbScopeKey(bg, unit, kind), value: JSON.stringify({ on: !!on, ...blob }) }]);
}
/** clear_tb_ratio_scope: the scope follows its parent again. */
export async function clearTbRatioScope(store: TbSettingsStore, bg: string, unit = '', kind: TbKind = 'bg'): Promise<void> {
  await store.remove(tbScopeKey(bg, unit, kind));
}

/** An in-memory store for the tests; `reads` counts store.read calls. */
export function createMemoryTbSettingsStore(initial: readonly TbSettingRow[] = []) {
  const rows = new Map<string, string | null>(initial.map((r) => [r.key, r.value]));
  const store = {
    reads: 0,
    async read(keys: readonly string[], prefix: string): Promise<TbSettingRow[]> {
      store.reads += 1;
      return [...rows].filter(([k]) => keys.includes(k) || k.startsWith(prefix)).map(([key, value]) => ({ key, value }));
    },
    async write(entries: readonly TbSettingRow[]): Promise<void> { for (const e of entries) rows.set(e.key, e.value); },
    async remove(key: string): Promise<void> { rows.delete(key); },
    dump(): TbSettingRow[] { return [...rows].map(([key, value]) => ({ key, value })).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)); },
  };
  return store;
}

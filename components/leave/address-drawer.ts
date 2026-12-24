'use client';
/**
 * 6da9ffc4 · 6c8fb705 — a side panel whose ADDRESS is its state: the server says which record is open, so refresh, Back
 * and a shared link keep the place. What every such panel needs around the shared Drawer:
 *  - closing shows at once, before the address without the record has come back from the server;
 *  - while it slides out it keeps showing what it held, not an empty panel.
 * Shared by HR's Leave Entitlement details and the employee's Leave Details.
 */
import { useState } from 'react';

export function useAddressDrawer<T extends Record<string, unknown>>(
  /** What is open, or null. */
  openKey: string | null,
  /** What the panel shows for it. */
  current: T,
): { open: boolean; body: T | null; startClosing: () => void } {
  const [closing, setClosing] = useState(false);
  const [lastOpenKey, setLastOpenKey] = useState(openKey);
  if (openKey !== lastOpenKey) {
    setLastOpenKey(openKey);
    setClosing(false);
  }
  const [kept, setKept] = useState(openKey === null ? null : current);
  if (openKey !== null && (kept === null || Object.keys(current).some((key) => kept[key] !== current[key]))) setKept(current);
  return { open: openKey !== null && !closing, body: openKey === null ? kept : current, startClosing: () => setClosing(true) };
}

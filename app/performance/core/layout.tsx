import type { ReactNode } from 'react';
import { CoreFrame } from './core-help-panel';

/**
 * Performance Core slice E — the Core screens' one frame: Help's fixed answers in the left panel, the screen on the
 * right (OneHR CLAUDE.md: "Any AI ask panel or chat drawer sits on the left"; one layout shell per journey).
 */
export default function CoreLayout({ children }: { children: ReactNode }) {
  return <CoreFrame>{children}</CoreFrame>;
}

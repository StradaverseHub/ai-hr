import { execFileSync } from 'node:child_process';

/**
 * Whether this machine has a font for the letters of a language. Without one the browser draws every letter as the same
 * empty box, which is wider than the real letter, so a width measured then says nothing about the page. The release gate
 * installs the pinned Noto fonts only for the unit that holds the System Labels test; a focused run installs them beside
 * test/security-center-sidebar.dom.test.tsx. When the fonts cannot be listed, the answer is yes: measure, never skip.
 */
export function canDraw(locale: string): boolean {
  let found: string;
  try {
    found = execFileSync('fc-list', [`:lang=${locale === 'zh' ? 'zh-cn' : locale}`, 'family'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return true;
  }
  return found.trim() !== '';
}

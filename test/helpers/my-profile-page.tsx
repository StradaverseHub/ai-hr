/** Board 07c1e459 — browser tests only: My Profile of an invented employee. The page function of app/me/page.tsx runs for real;
 * what its reads would answer is given here, and the test file puts these answers in place of the reads (vi.mock has to stand in
 * the test itself). Every name and number is invented. */
import type { ReactNode } from 'react';
import { page, server } from 'vitest/browser';
import { act, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

export * from './my-profile-fixture';

export type Look = { width: number; theme?: 'atelier' | 'classic' | 'monolith'; dark?: boolean; locale: string; messages: unknown };
/** The page column with the shell's own margins: the whole screen on a phone, the room beside `menu` on a desktop. */
export async function mountProfile(node: ReactNode, look: Look, menu?: ReactNode): Promise<HTMLElement> {
  const phone = look.width < 768, room = phone ? look.width : look.width - 248;
  await page.viewport(look.width, 900);
  document.documentElement.setAttribute('data-ui-theme', look.theme ?? 'atelier');
  document.documentElement.classList.toggle('dark', !!look.dark);
  document.body.style.margin = '0';
  await act(async () => {
    render(
      <NextIntlClientProvider locale={look.locale} timeZone="Asia/Kuala_Lumpur" messages={look.messages as never} onError={(error) => { throw error; }}>
        <div data-testid="shell" className="flex bg-background text-foreground" style={{ width: look.width }}>
          {menu}
          <main data-testid="main" style={{ boxSizing: 'border-box', width: menu && !phone ? undefined : room, flex: menu && !phone ? '1 1 0' : undefined, minWidth: 0, padding: phone ? '16px' : '24px 32px' }}>{node}</main>
        </div>
      </NextIntlClientProvider>,
    );
  });
  return screen.getByTestId('main');
}
export function clearLook() {
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.classList.remove('dark');
  document.body.style.margin = '';
}
/** Prints a picture into the log as text, for whoever reviews the change (Chromium's only: once is enough). The test window is
 * drawn smaller when it is taller than the real one, so a long page is printed as screens of its own size, one below the other,
 * `most` at the most. A window over the page is printed as it is. */
export async function printPicture(tag: string, name: string, element: HTMLElement, most = 2) {
  const frame = element.closest<HTMLElement>('[data-testid="shell"]'), clip = frame?.parentElement, screen = Math.max(720, Math.round(window.innerWidth * 9 / 16));
  const print = async (called: string, shown: HTMLElement) => {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const picture = await page.screenshot({ element: shown, path: `../.vitest-attachments/07c1e459-${called}.png`, animations: 'disabled', scale: 'css', base64: true });
    if (server.browser === 'chromium') console.info(`${tag} ` + JSON.stringify({ name: called, png: picture.base64 }));
  };
  await page.viewport(window.innerWidth, screen);
  window.scrollTo(0, 0);
  if (!frame || !clip) return print(name, element);
  const { width, height } = element.getBoundingClientRect(), parts = Math.min(most, Math.ceil(height / screen));
  Object.assign(clip.style, { width: `${width}px`, height: `${screen}px`, overflow: 'hidden' });
  for (let part = 0; part < parts; part++) {
    frame.style.marginTop = `${-part * screen}px`;
    await print(parts > 1 ? `${name}-${part + 1}-of-${parts}` : name, clip);
  }
  frame.style.marginTop = '';
  Object.assign(clip.style, { width: '', height: '', overflow: '' });
}

/**
 * Board 10581fd1 — the application's frame (app/layout.tsx) around a leave type's screen, for the tests that measure it in a real
 * browser: the body, the shell, the side menu (an empty box here; as icons, but Monolith's is always open), the top row and <main>.
 */
import type { ReactNode } from 'react';

export const LOOKS = ['atelier', 'classic', 'monolith'] as const;
export type UiTheme = (typeof LOOKS)[number];

export function ApplicationShell({ theme, width, children }: { theme: UiTheme; width: number; children: ReactNode }) {
  return (
    <div className={theme === 'atelier' ? 'h-dvh overflow-hidden' : 'h-dvh overflow-hidden bg-canvas p-3 lg:p-4 monolith:bg-background! monolith:p-0!'}>
      <div data-app-shell className="flex h-full gap-3 lg:gap-4 monolith:gap-0! max-sm:flex-col">
        <div className="shrink-0" style={width < 640 ? { height: 44 } : { width: theme === 'monolith' ? 232 : 64 }} />
        <div data-app-content className="flex min-w-0 max-sm:min-h-0 flex-1 flex-col gap-3 lg:gap-4 monolith:gap-5! monolith:px-4 monolith:pt-4 min-[900px]:monolith:pr-12 min-[900px]:monolith:pl-11 min-[900px]:monolith:pt-[22px]">
          <header data-app-header className="h-16 shrink-0"><div /><div /></header>
          <main data-testid="main" className="relative min-w-0 flex-1 overflow-y-auto pb-1">
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}

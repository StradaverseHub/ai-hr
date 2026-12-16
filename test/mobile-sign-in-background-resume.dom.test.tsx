import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { JsxEmit, ModuleKind, transpileModule } from 'typescript';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

type Session = { status: 'loading' | 'locked' | 'signedOut' | 'signedIn'; visible: boolean };

/** The shipped root layout (mobile/app/_layout.tsx) with its native and sibling modules replaced by small fakes. */
function rootLayout() {
  let session: Session = { status: 'signedOut', visible: true };
  let company: object | null = { name: 'AI HR staging' };
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((listener) => listener());
  const store = { subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }, get: () => session };
  const companyStore = { get: () => company };
  const replace = vi.fn();
  let signInMounts = 0, privateMounts = 0;
  // Stands in for the sign-in screen: its step lives in component state, exactly like InternalSignIn's `step`.
  function SignInScreen() {
    const [step, setStep] = React.useState<'login' | 'mfa'>('login');
    const [code, setCode] = React.useState('');
    React.useEffect(() => { signInMounts += 1; }, []);
    return step === 'login'
      ? <button onClick={() => setStep('mfa')}>Sign in</button>
      : <label>Authenticator code<input value={code} onChange={(e) => setCode(e.target.value)} /></label>;
  }
  function PrivateScreen() { React.useEffect(() => { privateMounts += 1; }, []); return <p>Private screen</p>; }
  const Pass = ({ children }: React.PropsWithChildren) => <>{children}</>;
  const View = ({ children, accessibilityElementsHidden }: React.PropsWithChildren<{ accessibilityElementsHidden?: boolean }>) =>
    <div aria-hidden={accessibilityElementsHidden || undefined}>{children}</div>;
  const ports: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': jsx,
    'react-native': { ActivityIndicator: () => <div role="progressbar">Curtain</div>, Alert: { alert: vi.fn() }, StyleSheet: { create: (x: unknown) => x, absoluteFillObject: {} },
      Text: ({ children }: React.PropsWithChildren) => <span>{children}</span>, View },
    'react-native-safe-area-context': { SafeAreaProvider: Pass },
    'expo-status-bar': { StatusBar: () => null },
    'expo-router': { router: { replace, push: vi.fn() },
      // The signed-out Stack renders the sign-in screen; the signed-in one (inside ThemedStack) the private screen.
      Stack: () => (React.useContext(SignedIn) ? <PrivateScreen /> : <SignInScreen />) },
    '../lib/journey-drafts': { JourneyDraftProvider: Pass },
    '../lib/company-connection': { CompanyConnectionProvider: Pass, WorkplaceReviewBoundary: Pass,
      useCompanyConnection: () => React.useSyncExternalStore(store.subscribe, companyStore.get, companyStore.get) },
    '../lib/design': { TenantDesignProvider: ({ children }: React.PropsWithChildren) => <SignedIn.Provider value>{children}</SignedIn.Provider>,
      useTenantDesign: () => ({ palette: { text: '#111111' } }) },
    '../lib/i18n': { t: (key: string) => key },
    '../lib/icon': { Icon: () => null },
    '../lib/app-lock': { biometricName: () => 'passcode', useLockCapability: () => null },
    '../lib/preferences': { takeReopenAfterLanguage: () => null, useDisplayPrefs: () => ({ language: 'en' }) },
    '../lib/session': { SessionProvider: Pass,
      useSession: () => ({ ...React.useSyncExternalStore(store.subscribe, store.get, store.get), error: false, unlocking: false, unlock: vi.fn(), signOut: vi.fn() }) },
    '../lib/push': { PushLifecycle: () => null, PushSessionWatcher: () => null },
    '../lib/auth': { authGeneration: () => 0 },
    '../lib/ui': { colors: {}, Button: ({ title, onPress }: { title: string; onPress: () => void }) => <button onClick={onPress}>{title}</button> },
  };
  const SignedIn = React.createContext(false);
  const output = { exports: {} as { default: React.ComponentType } };
  runInNewContext(transpileModule(readFileSync('mobile/app/_layout.tsx', 'utf8'), {
    compilerOptions: { module: ModuleKind.CommonJS, jsx: JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, { exports: output.exports, module: output, setTimeout, require: (id: string) => {
    if (id in ports) return ports[id];
    throw new Error(`Unexpected root layout dependency: ${id}`);
  } });
  return {
    Root: output.exports.default, replace,
    mounts: () => ({ signIn: signInMounts, private: privateMounts }),
    set(next: Partial<Session>) { act(() => { session = { ...session, ...next }; emit(); }); },
    choose(next: object) { act(() => { company = next; emit(); }); },
  };
}
afterEach(cleanup);

describe('root gate — leaving the app during sign-in', () => {
  it('keeps the authenticator-code step and its typed code while the person reads the code in another app', async () => {
    const f = rootLayout(), user = userEvent.setup();
    render(<f.Root />);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await user.type(screen.getByLabelText('Authenticator code'), '12');
    expect(f.replace).toHaveBeenCalledTimes(1);

    f.set({ visible: false }); // home button / switch to the authenticator app
    expect(screen.getByRole('progressbar')).toBeInTheDocument(); // the curtain still covers the screen
    // Still mounted (that is the fix), but hidden from the accessibility tree while covered.
    expect(screen.getByLabelText('Authenticator code').closest('[aria-hidden="true"]')).not.toBeNull();

    f.set({ visible: true }); // back from the authenticator app
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByLabelText('Authenticator code')).toHaveValue('12');
    expect(f.mounts().signIn).toBe(1); // never remounted
    expect(f.replace).toHaveBeenCalledTimes(1); // no re-route that would restart the sign-in
  });

  it('still routes to sign-in again when a different company is chosen', () => {
    const f = rootLayout();
    render(<f.Root />);
    expect(f.replace).toHaveBeenCalledTimes(1);
    f.choose({ name: 'Other company' });
    expect(f.replace).toHaveBeenCalledTimes(2);
    expect(f.replace).toHaveBeenLastCalledWith('/sign-in');
  });

  it('does not route before a company is chosen, then routes once it is', () => {
    const f = rootLayout();
    f.choose(null as unknown as object);
    render(<f.Root />);
    expect(f.replace).not.toHaveBeenCalled();
    f.choose({ name: 'AI HR staging' });
    expect(f.replace).toHaveBeenCalledTimes(1);
  });

  it('signed-in private screens are still removed, not just covered, when the app leaves the foreground', () => {
    const f = rootLayout();
    f.set({ status: 'signedIn' });
    render(<f.Root />);
    expect(screen.getByText('Private screen')).toBeInTheDocument();
    f.set({ status: 'locked', visible: false }); // session-state locks a signed-in session on background
    expect(screen.queryByText('Private screen')).toBeNull();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    f.set({ visible: true });
    expect(screen.queryByText('Private screen')).toBeNull(); // the lock screen, never the old private screen
    expect(screen.getByText('unlockTitle')).toBeInTheDocument();
  });

  it('a new sign-out after a signed-in session routes to sign-in again', () => {
    const f = rootLayout();
    render(<f.Root />);
    expect(f.replace).toHaveBeenCalledTimes(1);
    f.set({ status: 'signedIn' });
    f.set({ status: 'signedOut' });
    expect(f.replace).toHaveBeenCalledTimes(2);
  });
});

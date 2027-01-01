/**
 * 10581fd1 — WHY THE SERVER DID NOT ANSWER. A Save, or the opening of a step, that gets no answer at all may mean that the sign-in has
 * ended (middleware.ts then answers 401 in place of the page), that the connection is gone, or something nobody expected. HR is told
 * which, and what was typed stays on the page. The question is the one the signed-in pages ask anyway (components/session-lifecycle.tsx).
 */
export type SessionState = 'alive' | 'signed-out' | 'offline';

export async function sessionState(): Promise<SessionState> {
  try {
    const answer = await fetch('/login/api/activity', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      credentials: 'same-origin',
      signal: AbortSignal.timeout(10_000),
    });
    return answer.status === 401 ? 'signed-out' : 'alive';
  } catch {
    return 'offline';
  }
}

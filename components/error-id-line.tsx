'use client';

import {useEffect, useState} from 'react';
import {useTranslations} from 'next-intl';

const DIGEST = /^[A-Za-z0-9_-]{1,100}$/;
const ERROR_ID = /^ERR-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
/** Waits before each ask: the server records the failure in the background, so the first answer may be derived. */
const ATTEMPT_DELAYS_MS = [300, 1200];

/**
 * Board a8305c22 — the Error ID of a failed page, for the person to pass to their administrator (Security Center >
 * Search Error ID). Asked from /api/error-id by the framework's digest; the answer is the stored ID, or the same ID
 * derived when the record could not be saved. Shows nothing without a digest (a failure in the browser itself).
 */
export function ErrorIdLine({digest, className}: {digest?: string; className?: string}) {
  const t = useTranslations('common.errorId');
  const [errorId, setErrorId] = useState<string | null>(null);
  useEffect(() => {
    if (!digest || !DIGEST.test(digest)) return;
    let cancelled = false;
    (async () => {
      for (const delay of ATTEMPT_DELAYS_MS) {
        await new Promise(resolve => setTimeout(resolve, delay));
        if (cancelled) return;
        try {
          const response = await fetch(`/api/error-id?digest=${encodeURIComponent(digest)}`, {cache: 'no-store', credentials: 'same-origin'});
          const body = response.ok ? await response.json() as {errorId?: unknown} : null;
          if (!cancelled && typeof body?.errorId === 'string' && ERROR_ID.test(body.errorId)) {setErrorId(body.errorId); return;}
        } catch {/* Try once more; the screen still works without an ID. */}
      }
    })();
    return () => {cancelled = true;};
  }, [digest]);
  if (!errorId) return null;
  return (
    <p className={className ?? 'text-sm text-muted-foreground'} data-testid="error-id">
      {t('line', {id: errorId})}
    </p>
  );
}

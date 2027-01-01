'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/**
 * 10581fd1 — an older address that another page answers now, for addresses that can carry a `#part`. The server never sees that part,
 * and a redirect from the server loses it once the page has begun to stream (every page here does, under its `loading.tsx`). So the
 * page answers this, after its own permission check and before it reads anything: the browser goes to `to` and takes the part along.
 * Nothing is drawn here; the page puts its loading shell beside it.
 */
export function ForwardAddress({ to }: { to: string }) {
  const router = useRouter();
  useEffect(() => {
    router.replace(to.includes('#') ? to : `${to}${window.location.hash}`);
  }, [router, to]);
  return null;
}

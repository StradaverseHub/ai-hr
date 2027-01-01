'use client';

/**
 * Board 40efe4ea — Leave > HR > Application History: the View Details link and the panel it opens. The address names the open
 * application and the server reads it. The filters are in application-status-filters.tsx, the ticked requests in
 * application-status-selection.tsx, the decision in the panel in application-status-decision.tsx.
 */
import Link, { useLinkStatus } from 'next/link';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { Drawer } from '@/components/ui/drawer';
import { APPLICATION_STATUS_RANGE_ID } from '@/lib/leave-application-status';
import { useAddressDrawer } from './address-drawer';

export const applicationStatusLinkId = (requestId: string) => `application-status-${requestId}`;

/** Dimmed, never resized, while the panel is on its way. */
function LinkText({ children }: { children: ReactNode }) {
  const { pending } = useLinkStatus();
  return <span className={pending ? 'opacity-50' : undefined} aria-busy={pending || undefined}>{children}</span>;
}

export function ViewApplicationLink({ requestId, href, label, children }: { requestId: string; href: string; label: string; children: ReactNode }) {
  return (
    <Link href={href} id={applicationStatusLinkId(requestId)} scroll={false} prefetch={false} aria-haspopup="dialog" aria-label={label}
      className="font-medium text-primary underline underline-offset-4" data-testid="application-status-view">
      <LinkText>{children}</LinkText>
    </Link>
  );
}

export function ApplicationStatusDrawer({ requestId, title, context, closeHref, closeLabel, children }: {
  /** The application the address names, or null. */
  requestId: string | null;
  title: string;
  context: string | null;
  /** The page's address without the panel. */
  closeHref: string;
  closeLabel: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const { open, body, startClosing } = useAddressDrawer(requestId, { requestId, title, context, children });
  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        startClosing();
        router.push(closeHref, { scroll: false });
      }}
      title={body?.title ?? ''}
      description={body?.context ?? undefined}
      closeLabel={closeLabel}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        // The application that was just decided is not in the list any more: the focus goes to the line above it.
        const link = body?.requestId ? document.getElementById(applicationStatusLinkId(body.requestId)) : null;
        (link ?? document.getElementById(APPLICATION_STATUS_RANGE_ID))?.focus({ preventScroll: true });
      }}
    >
      {body?.children}
    </Drawer>
  );
}

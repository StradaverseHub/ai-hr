'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useDatabaseErrorText } from '@/components/database-error-text';
import { SameSpace } from '@/components/ui/same-space';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import type { HiringTemplateActionResult } from './actions';

/**
 * Board 85115f2d: the one switch for Hiring Default Templates. It saves when it is pressed and then the page below the app
 * frame is drawn again, which shows or hides the template list. An administrator for some companies sees how it is set and
 * who can change it. Both words and both sentences keep the space of the longer one, so nothing moves when it is pressed.
 */
export function HiringTemplateSwitch({ on, canChange, setEnabled }: {
  on: boolean;
  canChange: boolean;
  setEnabled: (on: boolean) => Promise<HiringTemplateActionResult>;
}) {
  const t = useTranslations('hiringDefaults.templates');
  const errorText = useDatabaseErrorText();
  const router = useRouter();
  const [shown, setShown] = useState(on);
  const [pending, start] = useTransition();
  const inFlight = useRef(false);
  useEffect(() => setShown(on), [on]);

  const press = () => {
    if (inFlight.current || !canChange) return;
    const next = !shown;
    inFlight.current = true;
    setShown(next);
    start(async () => {
      try {
        const result = await setEnabled(next);
        if (!result.ok) { setShown(!next); toast.error(errorText(result.message)); return; }
        toast.success(t(next ? 'turnedOn' : 'turnedOff'));
        redrawPageKeepingFrame(router);
      } catch {
        setShown(!next);
        toast.error(t('requestFailed'));
      } finally {
        inFlight.current = false;
      }
    });
  };

  return (
    <div className="flex items-start justify-between gap-5 p-4">
      <div className="min-w-0 space-y-1">
        <h2 id="hiring-template-switch" className="text-sm font-semibold">{t('switchTitle')}</h2>
        <p id="hiring-template-switch-hint" className="text-sm leading-5 text-muted-foreground">
          <SameSpace show={shown ? 'on' : 'off'} options={[{ key: 'on', text: t('switchOnHint') }, { key: 'off', text: t('switchOffHint') }]} />
          {!canChange && <span className="block">{t('switchGroupOnly')}</span>}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span aria-hidden="true" className="text-sm font-medium"><SameSpace show={shown ? 'on' : 'off'} options={[{ key: 'on', text: t('switchOn') }, { key: 'off', text: t('switchOff') }]} /></span>
        <button type="button" role="switch" aria-checked={shown} aria-labelledby="hiring-template-switch" aria-describedby="hiring-template-switch-hint"
          aria-busy={pending} disabled={!canChange} onClick={press}
          className="inline-flex shrink-0 items-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-60">
          {/* The track is a part of its own: on a phone the button grows to a finger's size, the track does not. */}
          <span aria-hidden="true" data-switch-track className={`relative h-6 w-11 rounded-full transition-colors ${shown ? 'bg-primary' : 'bg-muted-foreground/50'}`}>
            <span className={`absolute left-1 top-1 size-4 rounded-full bg-white transition-transform ${shown ? 'translate-x-5' : ''}`} />
          </span>
        </button>
      </div>
    </div>
  );
}

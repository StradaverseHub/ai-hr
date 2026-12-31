'use client';
/** The signer's signature: the one they saved before, a drawn one or a PNG picture. */
import { useRef, useState, type ChangeEvent, type PointerEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import type { Signature } from './actions';

export function SignaturePad({ saved, savedId, disabled, onChange }: { saved: string | null; savedId: number | null; disabled: boolean; onChange: (s: Signature | null) => void }) {
  const t = useTranslations('csfSigning');
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [picture, setPicture] = useState<string | null>(null);
  const clear = () => {
    canvas.current?.getContext('2d')?.clearRect(0, 0, 600, 180);
    setPicture(null);
    onChange(null);
  };
  const point = (e: PointerEvent<HTMLCanvasElement>, begin = false) => {
    const node = canvas.current;
    const ctx = node?.getContext('2d');
    if (!node || !ctx || disabled) return;
    const r = node.getBoundingClientRect();
    const x = (e.clientX - r.left) * node.width / r.width;
    const y = (e.clientY - r.top) * node.height / r.height;
    if (begin) {
      node.setPointerCapture(e.pointerId);
      drawing.current = true;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#172032';
    } else if (drawing.current) {
      ctx.lineTo(x, y);
      ctx.stroke();
    }
  };
  const lift = () => {
    if (!drawing.current || !canvas.current) return;
    drawing.current = false;
    setPicture(null);
    onChange({ kind: 'draw', png: canvas.current.toDataURL('image/png') });
  };
  const upload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      clear();
      setPicture(String(reader.result));
      onChange({ kind: 'upload', png: String(reader.result) });
    };
    reader.readAsDataURL(file);
  };
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{t('yourSignature')}</p>
      {/* a white sheet in every theme: the ink is dark */}
      <canvas ref={canvas} width={600} height={180} aria-label={t('draw')} className="max-w-full touch-none rounded-lg border border-border bg-white"
        onPointerDown={(e) => point(e, true)} onPointerMove={(e) => point(e)} onPointerUp={lift} onPointerCancel={lift} />
      {picture && <img src={picture} alt={t('yourSignature')} className="h-16 rounded border border-border bg-white" />}
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm">{t('upload')} <input type="file" accept="image/png" disabled={disabled} onChange={upload} /></label>
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={clear}>{t('clear')}</Button>
      </div>
      {saved && savedId !== null && (
        <div className="flex flex-wrap items-center gap-3">
          <img src={saved} alt={t('savedSignature')} className="h-12 rounded border border-border bg-white" />
          <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => { clear(); setPicture(saved); onChange({ saved: savedId }); }}>{t('useSaved')}</Button>
        </div>
      )}
    </div>
  );
}

'use client';
/** The signer's signature: a drawn one, or a picture of one. */
import { useRef, useState, type ChangeEvent, type PointerEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import type { Signature } from './actions';

export function SignaturePad({ disabled, onChange }: { disabled: boolean; onChange: (s: Signature | null) => void }) {
  const t = useTranslations('csfSigning');
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const from = useRef({ x: 0, y: 0 });
  const stroked = useRef(false); // a line has been drawn; a tap alone is no signature
  const [picture, setPicture] = useState<string | null>(null);
  const clear = () => {
    canvas.current?.getContext('2d')?.clearRect(0, 0, 600, 180);
    stroked.current = false;
    setPicture(null);
    onChange(null);
  };
  const point = (e: PointerEvent<HTMLCanvasElement>, begin = false) => {
    const node = canvas.current;
    const ctx = node?.getContext('2d');
    if (!node || !ctx || disabled || (begin && e.button !== 0)) return;
    const r = node.getBoundingClientRect();
    const x = (e.clientX - r.left) * node.width / r.width;
    const y = (e.clientY - r.top) * node.height / r.height;
    if (begin) {
      node.setPointerCapture(e.pointerId);
      drawing.current = true;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.strokeStyle = ctx.fillStyle = '#172032';
      // the dot of a tap, as over an i
      ctx.beginPath();
      ctx.arc(x, y, 1.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x, y);
      from.current = { x, y };
    } else if (drawing.current) {
      if (Math.abs(x - from.current.x) + Math.abs(y - from.current.y) < 1) return;
      ctx.lineTo(x, y);
      ctx.stroke();
      from.current = { x, y };
      stroked.current = true;
    }
  };
  const lift = () => {
    if (!drawing.current || !canvas.current) return;
    drawing.current = false;
    if (!stroked.current) return;
    setPicture(null);
    onChange({ kind: 'draw', picture: canvas.current.toDataURL('image/png') });
  };
  const upload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      clear();
      setPicture(String(reader.result));
      onChange({ kind: 'upload', picture: String(reader.result) });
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
        <label className="text-sm">{t('upload')} <input type="file" accept="image/png,image/jpeg,image/webp" disabled={disabled} onChange={upload} /></label>
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={clear}>{t('clear')}</Button>
      </div>
    </div>
  );
}

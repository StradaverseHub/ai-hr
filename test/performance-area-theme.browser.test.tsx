/**
 * D-P1-32 D3 (APR-025, ADR-0152) — the Performance & Talent area theme in a REAL engine: compiled Tailwind,
 * app/globals.css, app/atelier.css and app/performance/area-theme.css, read back with getComputedStyle.
 *
 * What jsdom cannot see and this pins: inside <div data-area-theme="performance"> a shared Card and Button
 * compute the SAME values in Classic, Monolith and Atelier (the tokens, the `monolith:` / `atelier:` variant
 * exclusion and the `revert-layer` neutralisers together), the light and dark values are the area's own, AI
 * actions are red, and outside the wrapper each theme still paints its own primary. The band above a page is whole
 * while the page's pinned header still hides the rows that scroll under it.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render, screen } from '@testing-library/react';
import { Sparkles } from 'lucide-react';
import '../app/globals.css';
import '../app/atelier.css';
import '../app/performance/area-theme.css';
import { PageHeader } from '../components/ui';
import { Button } from '../components/ui/button';
import { Card, CardHeader, CardTitle } from '../components/ui/card';

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.classList.remove('dark');
});

const THEMES = ['classic', 'monolith', 'atelier'] as const;
const EXPECTED = {
  light: { card: 'rgb(255, 255, 255)', primary: 'rgb(37, 42, 89)', aiInk: 'rgb(181, 20, 29)', page: 'rgb(245, 246, 250)' },
  dark: { card: 'rgb(23, 26, 51)', primary: 'rgb(59, 68, 147)', aiInk: 'rgb(255, 122, 128)', page: 'rgb(15, 17, 36)' },
} as const;

function paint(theme: (typeof THEMES)[number], dark: boolean) {
  document.documentElement.setAttribute('data-ui-theme', theme);
  document.documentElement.classList.toggle('dark', dark);
  render(
    <main>
      <div data-area-theme="performance" data-testid="area">
        <Card data-testid="inside-card">
          <CardHeader>
            <CardTitle>Fictional cycle</CardTitle>
          </CardHeader>
        </Card>
        <Button>Inside primary</Button>
        <Button variant="secondary">
          <Sparkles aria-hidden />
          Fictional draft
        </Button>
      </div>
      <Card data-testid="outside-card" />
      <Button>Outside primary</Button>
    </main>,
  );
  const area = screen.getByTestId('area');
  const card = screen.getByTestId('inside-card');
  const primary = screen.getByRole('button', { name: 'Inside primary' });
  const ai = screen.getByRole('button', { name: 'Fictional draft' });
  const s = (el: Element) => getComputedStyle(el);
  const result = {
    page: s(area).backgroundColor,
    font: s(area).fontFamily,
    cardBg: s(card).backgroundColor,
    cardRadius: s(card).borderTopLeftRadius,
    cardShadow: s(card).boxShadow,
    primaryBg: s(primary).backgroundColor,
    primaryInk: s(primary).color,
    primaryRadius: s(primary).borderTopLeftRadius,
    primaryHeight: primary.getBoundingClientRect().height,
    aiInk: s(ai).color,
    aiIcon: s(ai.querySelector('svg.lucide-sparkles')!).color,
    outsidePrimaryBg: s(screen.getByRole('button', { name: 'Outside primary' })).backgroundColor,
  };
  cleanup();
  return result;
}

describe.each([false, true])('dark=%s', (dark) => {
  it('inside the area every theme computes the same card and button', () => {
    const want = EXPECTED[dark ? 'dark' : 'light'];
    const seen = THEMES.map((theme) => ({ theme, ...paint(theme, dark) }));
    for (const r of seen) {
      expect(r.page, r.theme).toBe(want.page);
      expect(r.cardBg, r.theme).toBe(want.card);
      expect(r.cardRadius, r.theme).toBe('12px');
      expect(r.cardShadow, r.theme).toBe('none');
      expect(r.primaryBg, r.theme).toBe(want.primary);
      expect(r.primaryInk, r.theme).toBe('rgb(255, 255, 255)');
      expect(r.primaryRadius, r.theme).toBe('8px');
      expect(r.font.startsWith('-apple-system'), `${r.theme}: ${r.font}`).toBe(true);
      expect(r.aiInk, r.theme).toBe(want.aiInk);
      expect(r.aiIcon, r.theme).toBe('rgb(214, 25, 35)');
      // Theme-independent geometry: whatever the pointer media resolves to here, all three agree.
      expect(r.primaryHeight, r.theme).toBeGreaterThan(0);
      expect(r.primaryHeight, r.theme).toBe(seen[0].primaryHeight);
      if (matchMedia('(max-width: 640px), (pointer: coarse)').matches) {
        expect(r.primaryHeight, `${r.theme}: phone/touch target`).toBeGreaterThanOrEqual(44);
      }
    }
    // Outside the wrapper each theme still paints its own primary, none of them the area's.
    const outside = seen.map((r) => r.outsidePrimaryBg);
    expect(new Set(outside).size).toBe(3);
    for (const bg of outside) expect(bg).not.toBe(want.primary);
  });
});

/**
 * Staging, 28 December 2026: a dark block above every page title cut into the band. Atelier's pinned header hides scrolled
 * rows with a box-shadow painted 2.5rem upwards, and the area leaves 24px between the band and the header. A shadow answers
 * no layout read or hit test, so this reads the colours the engine painted.
 */
describe('the band and the pinned page header', () => {
  const BAND = [37, 42, 89];
  const ROWS = [255, 0, 0];
  const PAGE = { light: [245, 246, 250], dark: [15, 17, 36] } as const;
  const frames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const near = (seen: readonly number[], want: readonly number[]) => seen.every((v, i) => Math.abs(v - want[i]) <= 3);

  /** The painted colour of any point of `element`, in the page's own coordinates. */
  async function painted(element: HTMLElement, name: string) {
    // The runner scales its frame down to fit; a scaled picture would blend the colours at every edge.
    const wrapper = window.frameElement?.parentElement;
    const kept = { style: wrapper?.getAttribute('style') ?? null, scale: wrapper?.getAttribute('data-scale') ?? null };
    wrapper?.style.setProperty('transform', 'none', 'important');
    wrapper?.setAttribute('data-scale', '1');
    try {
      const shot = await page.screenshot({
        element, path: `../.vitest-attachments/performance-band-${name}.png`, scale: 'css', base64: true,
        style: '#vitest-tester [data-scale], #tester-ui [data-scale] {transform:none!important}',
      });
      const image = new Image();
      image.src = `data:image/png;base64,${shot.base64}`;
      await image.decode();
      const at = element.getBoundingClientRect();
      expect(image.naturalWidth, 'the picture is not scaled').toBe(Math.round(at.width));
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      context.drawImage(image, 0, 0);
      return (x: number, y: number) => [...context.getImageData(Math.round(x - at.left), Math.round(y - at.top), 1, 1).data].slice(0, 3);
    } finally {
      for (const [attribute, value] of [['style', kept.style], ['data-scale', kept.scale]] as const) {
        if (value === null) wrapper?.removeAttribute(attribute);
        else wrapper?.setAttribute(attribute, value);
      }
    }
  }

  async function open(theme: (typeof THEMES)[number], dark: boolean) {
    await page.viewport(1280, 800);
    document.documentElement.setAttribute('data-ui-theme', theme);
    document.documentElement.classList.toggle('dark', dark);
    render(
      <div data-app-content>
        <main data-testid="main" style={{ height: '640px', overflowY: 'auto' }}>
          <div data-area-theme="performance">
            <div className="pt-band" data-area-band data-testid="band"><p className="pt-band-title">Performance &amp; Talent</p></div>
            <div className="pt-area-body">
              <div className="space-y-6">
                <PageHeader title="Fictional list" />
                <div style={{ height: '2400px', backgroundColor: 'rgb(255, 0, 0)' }} />
              </div>
            </div>
          </div>
        </main>
      </div>,
    );
    const main = screen.getByTestId('main');
    return { main, band: screen.getByTestId('band'), header: main.querySelector<HTMLElement>('[data-page-header]')! };
  }
  const middle = (element: Element) => { const { left, width } = element.getBoundingClientRect(); return left + width / 2; };

  it.each(THEMES.flatMap((theme) => [[theme, false], [theme, true]] as const))('%s dark=%s: the band is whole above the page title', async (theme, dark) => {
    const { main, band, header } = await open(theme, dark);
    for (const scrolled of [0, 20]) {
      main.scrollTop = scrolled;
      await frames();
      expect(main.scrollTop).toBe(scrolled);
      const colour = await painted(main, `${theme}-${dark ? 'dark' : 'light'}-${scrolled}`);
      const { bottom } = band.getBoundingClientRect();
      if (theme === 'atelier') {
        expect(getComputedStyle(header).boxShadow, 'the header still covers what is above it').not.toBe('none');
        expect(header.getBoundingClientRect().top - bottom, 'and its 40px cover reaches the band').toBeLessThan(40);
      }
      for (const up of [2, 8, 14]) {
        const seen = colour(middle(header), bottom - up);
        expect(near(seen, BAND), `${up}px above the band's lower edge, scrolled ${scrolled}: ${seen}`).toBe(true);
      }
    }
  });

  it.each([false, true])('atelier dark=%s: rows that scrolled away still do not show above the pinned header', async (dark) => {
    const { main, header } = await open('atelier', dark);
    main.scrollTop = 600;
    await frames();
    const colour = await painted(main, `atelier-${dark ? 'dark' : 'light'}-pinned`);
    const top = main.getBoundingClientRect().top;
    const pinned = header.getBoundingClientRect();
    expect(getComputedStyle(header).position).toBe('sticky');
    expect(pinned.top - top, 'the header is pinned below the padding').toBeLessThan(48);
    expect(pinned.top - top, 'and there is a gap above it to look at').toBeGreaterThan(8);
    const below = colour(middle(header), pinned.bottom + 40);
    expect(near(below, ROWS), `the rows run on below the header: ${below}`).toBe(true);
    for (let y = top + 2; y < pinned.top - 1; y += 6) {
      const seen = colour(middle(header), y);
      expect(near(seen, PAGE[dark ? 'dark' : 'light']), `${Math.round(y - top)}px down: ${seen}`).toBe(true);
    }
  });
});

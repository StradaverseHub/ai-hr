import type { NextConfig } from 'next';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import {NOTICE_UPLOAD_PROXY_MAX_BYTES} from './lib/notice-upload-policy';
import {PROFILE_ATTACHMENT_ACTION_BODY_LIMIT} from './lib/profile-attachment';
import { PHOTO_ACTION_BODY_LIMIT } from './lib/profile-photo-limits';
import { CAREERS_BODY_MAX_BYTES, CAREERS_HEADERS } from './lib/careers-security';
import createNextIntlPlugin from 'next-intl/plugin';
import { systemTestingNextCompileEnvironment } from './scripts/improve/system-testing-next-config';

const withNextIntl = createNextIntlPlugin('./i18n/request.ts');

/**
 * ADR-0184 (owner, 30 Nov 2026): the CI gate's whole-repository typecheck job is the application's type authority.
 * Only the CI controller may delegate, by passing this exact candidate SHA (AIHR_CI_HEAD) in
 * AIHR_CI_APP_TYPECHECK_DELEGATED; .github/ci/type-authority.mjs then proves coverage, generated route types and
 * a same-SHA passing typecheck. Every other `next build` (developers, the staging box fallback, walkthroughs)
 * still type-checks the application itself. Never set ignoreBuildErrors any other way.
 */
const delegatedTypeCheck = process.env.AIHR_CI_APP_TYPECHECK_DELEGATED;
const typeCheckDelegatedToCi = typeof delegatedTypeCheck === 'string' && /^[a-f0-9]{40}$/.test(delegatedTypeCheck)
  && delegatedTypeCheck === process.env.AIHR_CI_HEAD;

const nextConfig: NextConfig = {
  // The release checks the complete repository first. Next checks all application code again, without loading
  // development-only test/CLI programs into the small server build, unless the CI controller delegated (above).
  typescript: {
    tsconfigPath: process.env.NODE_ENV === 'production' ? 'tsconfig.build.json' : 'tsconfig.json',
    ignoreBuildErrors: typeCheckDelegatedToCi,
  },

  /**
   * ADR-0184 decision 4 (footprint work, 1 Dec 2026): Next runs its page-data and prerender workers with
   * --enable-source-maps while this is true (its default since 16.3), and Node then keeps the parsed source map of every
   * server chunk a worker loads. Measured on the stages 2-5 build (474feadebf) by calling Next's own isPageStatic over
   * each half of the 976 routes in one process: 1.91 and 1.96 GB of live heap with maps, against V8's ~2 GB worker
   * limit; 0.71 GB for a half and 0.97 GB for all routes without. Delegated CI builds turn it off. It changes no output,
   * only how a build-time prerender error's stack trace is printed. Every other build keeps Next's default.
   */
  ...(typeCheckDelegatedToCi && { enablePrerenderSourceMaps: false }),

  /**
   * 5b2a7f0f — `fontkit` IS REQUIRED AT RUNTIME, NOT BUNDLED, AND THAT IS NOT A PREFERENCE.
   *
   * `lib/payslip-pdf-fonts.ts` loads fontkit so pdf-lib can subset the Unicode faces the payslip needs.
   * fontkit ships two builds; Turbopack picks the ESM one, `dist/module.mjs`, which does
   * `import { applyDecoratedDescriptor } from '@swc/helpers'` — an export that no longer exists in the
   * newer, hoisted `@swc/helpers` selected by the build tracer. Bundled, every payslip PDF route answers 500 with
   * "export 'applyDecoratedDescriptor' was not found … Did you mean _apply_decorated_descriptor?".
   * Observed on a dev server on 2026-09-24, on both PDF routes; the vitest suite is green either way
   * because Node resolves the CJS build (`dist/main.cjs`), which is correct.
   *
   * Listing it here makes Next `require()` it from node_modules at runtime, which is the CJS build, which
   * works — and keeps 1.5 MB of font parser out of the server bundle. Do not remove this line without
   * rendering a Chinese payslip through a running server and looking at the result (CLAUDE.md §8).
   * Next 16.3 also traces external dynamic imports. The one-line fontkit export-map patch selects its
   * same verified CJS build for imports, making tracing independent of the private helper hoist.
   */
  serverExternalPackages: ['fontkit'],

  /**
   * r394 — how long a FULLY prefetched route (components/intent-link.tsx: the sidebar prefetches the whole
   * page on hover/focus) may be reused from the client router cache. Next's default for full prefetches is
   * 5 minutes, which on an HR system could show a leave list or a balance that has already changed; 30 s
   * (Next's minimum) covers hover-to-click and quick back-and-forth, and every server action that changes
   * data already calls revalidatePath, which clears it. `dynamic` stays at its default of 0: a page reached
   * WITHOUT a prefetch is always rendered fresh.
   */
  experimental: {
    /**
     * Staging heap OOM, 15–16 Dec 2026. Off: `next start` loads a route's modules when that route is first requested.
     * Next's default (true) loads all 1,011 route entries at startup. Measured on the deployed build
     * 71xFncFPJdBKRuiNCtnjw with staging's 768 MB old-space flag (816 MB heap limit):
     *   - Startup: 506 MB live before any request. 405 MB of that is server script source text, and 272 MB is
     *     51 byte-identical copies of one shared route-handler chunk.
     *   - Staging's 299 GET routes, then every static page: the default aborted with "heap out of memory" at about
     *     757 MB live. With this off the same run survived: 177 MB at startup, 676 MB at its peak.
     * Cost: about 18 ms more on each route's first request. Next never unloads a module, so a process that serves every
     * route still ends near the default's figure (about 850 MB). The web heap flag must cover that (deploy/DEPLOY.md,
     * "Web heap"). Guarded by test/next-start-route-preload.test.ts.
     */
    preloadEntriesOnStart: false,
    staleTimes: { static: 30 },
    serverActions: { bodySizeLimit: Math.max(PHOTO_ACTION_BODY_LIMIT,PROFILE_ATTACHMENT_ACTION_BODY_LIMIT) },
    // Retain a complete bounded body for Notice multipart and profile evidence actions;
    // each owner enforces its smaller file/aggregate limits before persistence.
    // The public careers form (Recruitment slice 8) refuses bodies above CAREERS_BODY_MAX_BYTES itself; one byte more is
    // retained so an allowed body is never truncated before the handler counts it.
    proxyClientMaxBodySize:Math.max(NOTICE_UPLOAD_PROXY_MAX_BYTES,PROFILE_ATTACHMENT_ACTION_BODY_LIMIT+1,CAREERS_BODY_MAX_BYTES+1),
    // ADR-0184: without the in-build type check, page-data workers start the moment compilation ends, while `next`
    // still holds its ~10.5 GiB compile peak. Three default workers (~2 GiB each) took a hosted 16 GB runner to
    // 1.17 GiB available (run 46447325412), under the owner's 1.5 GiB floor. One worker then outgrew its heap:
    // Next strips --max-old-space-size from page-data workers (isolatedMemory), so each runs at V8's ~2 GB default, and
    // the Reward Desk v42 stages 2-5 routes took the single worker past it (run 46589832937). Delegated CI builds use
    // two workers (owner, 1 Dec 2026: "Two workers"; run 46593073014: 2.08 GiB available, peak 10.46 GiB). This
    // changes no output, only page-data/static-generation parallelism. Turbopack compilation does not read it.
    ...(typeCheckDelegatedToCi && { cpus: 2 }),
  },

  /**
   * Security (assessment 2026-09, findings M5/H3). Global response headers. Applied to every route so a
   * new page cannot forget them. The CSP is deliberately the SAFE subset — `frame-ancestors` (anti
   * clickjacking of HR/payroll screens), `object-src 'none'` and `base-uri 'self'` — and NOT a
   * `script-src` policy, which would need nonce wiring through the App Router and risks breaking the app;
   * that is a tracked follow-up. `X-Content-Type-Options: nosniff` here backstops the per-route nosniff on
   * attachment serving (lib/attachment-response.ts). HSTS is inert over plain HTTP and takes effect once
   * TLS fronts the app.
   */
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          // 'self', NOT 'none'. The Knowledge Base renders an in-product PDF preview as
          // <iframe src="/knowledge-base/<id>/download?inline=1"> (app/knowledge-base/[id]/page.tsx),
          // which is same-origin — 'none' refuses to frame our own document and the preview goes blank.
          // 'self' still blocks every cross-origin frame, which is the clickjacking the header is for.
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; object-src 'none'; base-uri 'self'" },
          // SAMEORIGIN for the same reason: X-Frame-Options has no 'self', and DENY would break that
          // preview in any browser that still honours this header over CSP frame-ancestors.
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
          // geolocation=(self), NOT (). ADR-0070 clock-in captures coordinates via
          // navigator.geolocation.getCurrentPosition (components/attendance-clock-button.tsx); an empty
          // allowlist disables the API for the whole document, so self-service clock-in would silently
          // stop recording where the employee was — a feature loss dressed as a security header.
          // Camera is denied by default; Web Clocking overrides it narrowly below. Microphone stays denied.
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
        ],
      },
      {
        // Attendance camera is first-party and still requires the user's browser permission.
        // A page-specific policy prevents unrelated application pages from requesting camera access.
        source: '/attendance/clock',
        headers: [{ key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(self)' }],
      },
      // Next preserves the router's pre-set headers over a route handler's response headers.
      {source:'/admin/personnel/search',headers:[{key:'Referrer-Policy',value:'no-referrer'}]},
      {source:'/me/letters/:path*',headers:[{key:'Cache-Control',value:'private, no-store'},{key:'Referrer-Policy',value:'no-referrer'}]},
      {source:'/letters/:path*',headers:[{key:'Cache-Control',value:'private, no-store'},{key:'Referrer-Policy',value:'no-referrer'}]},
      // Recruitment slice 8: the public careers pages carry their own strict policy (no script, one hashed stylesheet,
      // no framing, no referrer, not indexed, not cached). Later entries override the global ones above by key; the
      // handlers set the same values themselves.
      {source:'/careers/:path*',headers:[
        {key:'Content-Security-Policy',value:CAREERS_HEADERS['content-security-policy']},
        {key:'X-Frame-Options',value:CAREERS_HEADERS['x-frame-options']},
        {key:'X-Content-Type-Options',value:CAREERS_HEADERS['x-content-type-options']},
        {key:'Referrer-Policy',value:CAREERS_HEADERS['referrer-policy']},
        {key:'X-Robots-Tag',value:CAREERS_HEADERS['x-robots-tag']},
        {key:'Cache-Control',value:CAREERS_HEADERS['cache-control']},
      ]},
    ];
  },
};

export default (phase: string) => withNextIntl({
  ...nextConfig,
  experimental: {
    ...nextConfig.experimental,
    // Skip persistent Turbopack dependency tracking during production compilation.
    ...(phase === PHASE_PRODUCTION_BUILD && { turbopackFileSystemCacheForBuild: false }),
    // ADR-0184, amended 22 December 2026 (owner: "Turn off server source maps if the runs pass"). Turbopack wrote
    // about 15,800 server source maps (1.3 GB, 8,993 of them byte-identical copies) and held them in memory while
    // compiling, so the build peaked at about 11.8 GiB on a 16 GB runner and the available-memory floor failed by luck.
    // Without them: peak 7.95 GiB and 6.06/6.25 GiB available (focused builds 50864418495, 50864424429). Production
    // stack traces now point at compiled server chunks, not source files. Guarded by test/next-build-source-maps.test.ts.
    ...(phase === PHASE_PRODUCTION_BUILD && { turbopackSourceMaps: false }),
  },
  // Both canonical pnpm build and direct Next builds pass this validating boundary.
  // No selector means five explicit empty substitutions, despite inherited or dotenv values.
  env: systemTestingNextCompileEnvironment({ phase, worktree: process.cwd() }),
});

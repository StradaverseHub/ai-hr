import { Card, ErrorBanner } from '@/components/ui';
import { noteCls } from '@/components/ui/section-card';
import type { ChildReliefPrice, StatutoryRuleset, StatutoryTaxYear } from '@/localization/country-pack';
import { formatQualifyingChildCount } from '@/localization/child-qualification';
import { formatDmy } from '@/lib/date-display';
import { pct, SourceMeta, VersionBadge } from '../shared';
import { comparePcbBands } from './tax-year';

type Pcb = StatutoryRuleset['pcb'];
type T = (key: string, values?: Record<string, string | number>) => string;

const rm = (n: number) => `RM${n.toLocaleString('en-MY')}`;
const plain = (n: number) => n.toLocaleString('en-MY');

/** One tax year's PCB figures as payroll resolves them: the stored body, and what fills a figure it omits. */
export type PcbYearFigures = {
  year: StatutoryTaxYear;
  pcb: Pcb;
  childPrices: ChildReliefPrice[];
};

const PILL = 'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium';
const Pending = ({ label }: { label: string }) => (
  <span className={`${PILL} bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300`}>{label}</span>
);

/** The reliefs the calculation applies, resolved as `pcbMonth` resolves them: the stored figure, else the built-in one of
 *  the same tax year. `pending` marks the rows no person has signed off on an otherwise verified set. */
const RELIEFS = [
  { key: 'individual', label: 'pcbRelief_individual', pending: false },
  { key: 'spouse', label: 'pcbRelief_spouse', pending: false },
  { key: 'perChild', label: 'pcbRelief_perChild', pending: false },
  { key: 'epfReliefCap', label: 'pcbRelief_epfReliefCap', pending: false },
  { key: 'disabledIndividual', label: 'reliefDisabledIndividual', pending: true },
  { key: 'disabledSpouse', label: 'reliefDisabledSpouse', pending: true },
] as const;
const reliefOf = (f: PcbYearFigures, key: (typeof RELIEFS)[number]['key']) => f.pcb.reliefs[key] ?? f.year.ruleset.pcb.reliefs[key] ?? 0;

/** This year's amount, with "Changed" beside it when the year before had another. */
function Amount({ value, before, changed }: { value: string; before: string | null; changed: string }) {
  const differs = before != null && before !== value;
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-x-1.5 gap-y-1">
      <span className={differs ? 'font-semibold' : undefined}>{value}</span>
      {differs && <span className={`${PILL} bg-primary/10 text-primary`}>{changed}</span>}
    </span>
  );
}

const TH = 'py-1.5 text-xs font-medium text-muted-foreground';
const TD = 'py-2 text-right tabular-nums';

/**
 * 07fa93d7 — the PCB figures of ONE tax year beside the year before (the mock-up on the board item): what the figures
 * are used for, the reliefs, the tax table and the child relief by category. Read only; no arithmetic.
 */
export function PcbTaxYearFigures({
  current,
  previous,
  otherYear,
  version,
  severalVersions,
  asOf,
  childKeys,
  t,
}: {
  current: PcbYearFigures;
  previous: PcbYearFigures | null;
  /** The neighbouring tax year named as keeping its own figures. */
  otherYear: number | null;
  version: { version: string; source: string };
  /** The saved figures change during the year, so the ones shown are those of `asOf`, not of every pay month. */
  severalVersions: boolean;
  asOf: string;
  childKeys: readonly string[];
  t: T;
}) {
  const year = String(current.year.taxYear);
  const before = previous ? String(previous.year.taxYear) : null;
  // The whole set waits for a person's sign-off (2027), or only the rows that always did (2026).
  const allPending = !current.year.source.verified;
  const bands = current.pcb.bands;
  const compared = comparePcbBands(bands, previous?.pcb.bands ?? null);
  const priceOf = (f: PcbYearFigures | null, key: string) => f?.childPrices.find((price) => price.key === key);

  return (
    <>
      <div className={`${noteCls} flex flex-wrap items-center justify-between gap-x-6 gap-y-2`}>
        <p className="min-w-0 max-w-3xl">
          {severalVersions ? t('pcbYearSeveral', { year, date: formatDmy(asOf) }) : t('pcbYearUse', { year })}
          {otherYear != null && <> {t('pcbYearOther', { year: String(otherYear) })}</>}
        </p>
        <VersionBadge version={version.version} source={version.source} label={t(`src_${version.source}`)} />
      </div>

      {/* `grid-cols-1` is minmax(0,1fr): without it the phone column grows to the tax table and the whole page slides. */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <Card className="p-4">
          <div className="flex items-start justify-between gap-2">
            <h2 className="text-sm font-semibold">{t('pcbReliefsFor', { year })}</h2>
            {allPending && <Pending label={t('pendingSignOff')} />}
          </div>
          <table className="mt-2 w-full text-sm">
            <thead>
              <tr>
                <th className={`${TH} pr-3 text-left`}>{t('pcbReliefCol')}</th>
                {before && <th className={`${TH} pr-3 text-right`}>{before}</th>}
                <th className={`${TH} text-right`}>{year}</th>
              </tr>
            </thead>
            <tbody>
              {RELIEFS.map(({ key, label, pending }) => {
                const was = previous ? rm(reliefOf(previous, key)) : null;
                return (
                  <tr key={key} className="border-t border-border">
                    <td className="py-2 pr-3">
                      <span className="flex flex-wrap items-center gap-1.5">
                        {t(label)}
                        {!allPending && pending && <Pending label={t('pendingSignOff')} />}
                      </span>
                    </td>
                    {was != null && <td className={`${TD} pr-3`}>{was}</td>}
                    <td className={TD}><Amount value={rm(reliefOf(current, key))} before={was} changed={t('pcbChanged')} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <h3 className="mt-3 text-xs font-medium text-muted-foreground">{t('reliefsPendingSignOff')}</h3>
          <p className="mt-1 text-xs text-muted-foreground">{t('reliefsPendingSignOffNote')}</p>
          <SourceMeta src={current.year.source} label={t('verified')} />
        </Card>

        <Card className="p-4">
          <div className="flex items-start justify-between gap-2">
            <h2 className="text-sm font-semibold">{t('pcbTableFor', { year })}</h2>
            {allPending && <Pending label={t('pendingSignOff')} />}
          </div>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-sm" data-wrap-headings="">
              <thead>
                <tr>
                  <th className={`${TH} pr-3 text-left`}>{t('pcbUpToCol')}</th>
                  <th className={`${TH} pr-3 text-right`}>{t('colM')}</th>
                  <th className={`${TH} pr-3 text-right`}>{t('pcbRateCol')}</th>
                  <th className={`${TH} pr-3 text-right`}>{t('pcbB13Col')}</th>
                  <th className={`${TH} text-right`}>{t('pcbB2Col')}</th>
                </tr>
              </thead>
              <tbody>
                {bands.map((b, i) => (
                  <tr key={i} data-differs={compared[i].differs || undefined} className={`border-t border-border ${compared[i].differs ? 'bg-primary/5' : ''}`}>
                    <td className="whitespace-nowrap py-2 pr-3 tabular-nums">
                      {b.upTo == null || !Number.isFinite(b.upTo) ? t('pcbAbove', { amount: plain(b.M) }) : plain(b.upTo)}
                    </td>
                    <td className={`${TD} pr-3`}>{plain(b.M)}</td>
                    <td className={`${TD} pr-3 ${compared[i].rateChanged ? 'font-semibold' : ''}`}>{pct(b.R)}</td>
                    <td className={`${TD} pr-3`}>{plain(b.bCat13)}</td>
                    <td className={TD}>{plain(b.bCat2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {before && compared.some((c) => c.differs) && (
            <p className="mt-3 text-xs text-muted-foreground">{t('pcbShadedNote', { year: before })}</p>
          )}
        </Card>
      </div>

      <Card className="p-4">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-sm font-semibold">{t('pcbChildFor', { year })}</h2>
          <Pending label={t('pendingSignOff')} />
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {t(current.pcb.reliefs.childQualificationVersion === 1 ? 'childQualificationExplicitNote' : 'childQualificationLegacyNote')}
        </p>
        {current.childPrices.length === 0 && <div className="mt-2"><ErrorBanner message={t('childQualificationInvalid')} /></div>}
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={`${TH} pr-3 text-left`}>{t('pcbChildCol')}</th>
                <th className={`${TH} pr-3 text-right`}>{t('childQualificationCount')}</th>
                {before && <th className={`${TH} pr-3 text-right`}>{before}</th>}
                <th className={`${TH} text-right`}>{year}</th>
              </tr>
            </thead>
            <tbody>
              {childKeys.map((key) => {
                const price = priceOf(current, key);
                const was = previous ? priceOf(previous, key) : undefined;
                const wasText = previous ? (was ? rm(was.amountRM) : t('childQualificationUnavailable')) : null;
                return (
                  <tr key={key} className="border-t border-border">
                    <td className="py-2 pr-3">{t(`reliefChildCat_${key}`)}</td>
                    <td className={`${TD} pr-3`}>{price ? formatQualifyingChildCount(price.units) : t('childQualificationUnavailable')}</td>
                    {wasText != null && <td className={`${TD} pr-3`}>{wasText}</td>}
                    <td className={TD}>
                      <Amount value={price ? rm(price.amountRM) : t('childQualificationUnavailable')} before={wasText} changed={t('pcbChanged')} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

'use client';
import { useTranslations } from 'next-intl';
import { SectionCard } from '@/components/ui/section-card';
import { StackedBody, StackedHead, StackedRow, StackedTable, StackedTd, StackedTh } from '@/components/ui/stacked-table';
import type { BranchLine, CosignCard, SigningScope } from '@/packs/strategy-scorecard/onehr/csf-signing-page';

/** A co-signed plan: how many of its BU CEOs have signed and who is still due. */
export function CosignerCard({ cosign }: { cosign: CosignCard }) {
  const t = useTranslations('csfSigning');
  return (
    <SectionCard title={t('coTitle')}>
      <div className="space-y-1 text-sm">
        <p>{t('coCount', { plan: cosign.plan, of: cosign.of, signed: cosign.signed })}</p>
        {!cosign.meSigned && <p>{t('coYou')}</p>}
        {cosign.waiting.length > 0 && <p>{t('coWaiting', { names: cosign.waiting.map((n) => (cosign.again.includes(n) ? `${n} (${t('signsAgain')})` : n)).join(', ') })}</p>}
      </div>
    </SectionCard>
  );
}

/** The unit's branches: its BU CEO sees them all, a branch's manager their own. */
export function BranchCard({ branches }: { branches: BranchLine[] }) {
  const t = useTranslations('csfSigning');
  return (
    <SectionCard title={t('branches')} description={t('branchNote')}>
      <StackedTable label={t('branches')}>
        <StackedHead>
          <StackedTh className="px-3 py-2">{t('branch')}</StackedTh>
          <StackedTh className="px-3 py-2">{t('status')}</StackedTh>
        </StackedHead>
        <StackedBody>
          {branches.map((b) => (
            <StackedRow key={b.code}>
              <StackedTd label={t('branch')} role="title">{b.name}</StackedTd>
              <StackedTd label={t('status')}>{b.signedOn ? t('branchSigned', { day: b.signedOn }) : b.again ? t('signsAgain') : b.named ? t('branchDue') : t('branchUnnamed')}</StackedTd>
            </StackedRow>
          ))}
        </StackedBody>
      </StackedTable>
    </SectionCard>
  );
}

/** The group's signing as a whole, for the seats that sign over it. */
export function ProgressCard({ progress }: { progress: NonNullable<SigningScope['progress']> }) {
  const t = useTranslations('csfSigning');
  const signed = (day: string, again: boolean) => (again ? t('signsAgain') : day ? t('signedOn', { day }) : t('due'));
  const group = (day: string, units: string[]) => (units.length ? t('owedBy', { who: units.join(', ') }) : signed(day, false));
  const rows: Array<[string, string]> = [
    ...progress.units.flatMap((u) => u.signers.map((x): [string, string] => [x.company === u.unit ? u.unit : `${u.unit} · ${x.company}`, signed(x.signedOn, x.again)])),
    [t('groupCeo'), group(progress.groupCeoOn, progress.groupCeoAgain)],
    [t('approver'), group(progress.approverOn, progress.approverAgain)],
  ];
  return (
    <SectionCard title={t('progress')} aside={t('progressCount', { signed: progress.signed, total: progress.total })}>
      <StackedTable label={t('progress')}>
        <StackedHead>
          <StackedTh className="px-3 py-2">{t('signer')}</StackedTh>
          <StackedTh className="px-3 py-2">{t('status')}</StackedTh>
        </StackedHead>
        <StackedBody>
          {rows.map(([who, what]) => (
            <StackedRow key={who}>
              <StackedTd label={t('signer')} role="title">{who}</StackedTd>
              <StackedTd label={t('status')}>{what}</StackedTd>
            </StackedRow>
          ))}
        </StackedBody>
      </StackedTable>
    </SectionCard>
  );
}

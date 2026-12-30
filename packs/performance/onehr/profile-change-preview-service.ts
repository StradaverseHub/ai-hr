/**
 * "What moves in Performance", shown where a Personnel change is confirmed. Read only: it writes nothing, answers only a
 * Performance administrator, and never stops the Personnel screen it sits on (a failed read says so on the screen).
 */
import { withTenant, type SessionContext } from '../../../db/client';
import {
  companyTreeTx, previewProfileChangeTx, previewProfileLabelsTx, readsProfileMoves, type ProfileMovePreview, type ProposedLabels,
} from './profile-change-store';

export interface PersonMoves extends ProfileMovePreview { employmentId: string }
export interface PerformanceMovesView { people: PersonMoves[]; more: number; failed?: true }
/** How many people one import check lists; the rest are counted. */
const LISTED = 30;
const NOTHING: PerformanceMovesView = { people: [], more: 0 };
const failed = (error: unknown): PerformanceMovesView => {
  console.warn('[onehr] what moves in Performance could not be read', error instanceof Error ? error.name : 'unknown');
  return { people: [], more: 0, failed: true };
};

export async function companyMovePreview(session: SessionContext, employmentId: string, companyId: string): Promise<PerformanceMovesView> {
  try {
    return await withTenant(session, async (tx) => {
      if (!await readsProfileMoves(tx)) return NOTHING;
      const preview = await previewProfileChangeTx(tx, session, employmentId, { companyId }, await companyTreeTx(tx));
      return preview ? { people: [{ employmentId, ...preview }], more: 0 } : NOTHING;
    });
  } catch (error) { return failed(error); }
}

export async function importMovesPreview(session: SessionContext, rows: readonly ProposedLabels[]): Promise<PerformanceMovesView> {
  try {
    return await withTenant(session, async (tx) => (await readsProfileMoves(tx)) ? previewProfileLabelsTx(tx, session, rows, LISTED) : NOTHING);
  } catch (error) { return failed(error); }
}

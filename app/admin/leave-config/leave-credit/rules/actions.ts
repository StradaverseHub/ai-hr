'use server';

/**
 * cc6006e7 stage 1 · the server actions of Replacement Credit Configuration: Save, Start and Stop, the Select Eligible
 * Employees panel (search, Save Selection), View list and Change history.
 *
 * NOTHING IS DECIDED HERE. core/replacement-credit-settings.ts asks for an HR administrator, for the module and for a
 * company that administrator manages, on every call: an action is one POST away from being called directly.
 * `requireAdmin` is this surface's own guard. Each is measured with `observeStatements` in
 * test/replacement-credit-configuration-read-budget-cc6006e7.test.ts (test/read-cost-ratchets/read-budget-registry.json).
 *
 * EACH ANSWERS WITH A VALUE and revalidates nothing: the page shows a refusal beside the box it is about, keeps what HR
 * typed, and after a save draws itself again keeping its frame (`redrawPageKeepingFrame`).
 */
import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { publicErrorMessage } from '@/lib/public-error';
import type { ConversionTables } from '@/lib/replacement-credit-conversion';
import { readReplacementCreditDraft, type ReplacementCreditProblem } from '@/lib/replacement-credit-settings';
import {
  EntitlementSelectionError,
  ToilPolicyStaleError,
  listReplacementCreditHistory,
  listReplacementRequestEmployees,
  saveReplacementCreditSettings,
  saveReplacementRequestSelection,
  searchReplacementRequestSelection,
  setReplacementCreditInUse,
  type ReplacementCreditHistoryEntry,
  type SelectionCursor,
  type SelectionInput,
  type SelectionSearchResult,
  type TableEmployee,
} from '@/packs/leave/service';

type Failure = { ok: false; error: string };

async function failure(e: unknown): Promise<Failure> {
  const t = await getTranslations('admin.replacementCreditConfig');
  if (e instanceof ToilPolicyStaleError) return { ok: false, error: t('errorStaleSettings') };
  if (e instanceof EntitlementSelectionError) {
    switch (e.code) {
      case 'stale':
        return { ok: false, error: t('errorStaleSelection') };
      case 'empty_named':
        return { ok: false, error: t('errorEmptyNamed') };
      default:
        return { ok: false, error: e.message };
    }
  }
  return { ok: false, error: publicErrorMessage(e) };
}

/** Save: every setting of the four sections and the conversion tables, whichever one HR changed. A setting out of range comes back
 *  with its box. */
export async function saveReplacementCreditSettingsAction(input: {
  companyId: string;
  version: string;
  settings: unknown;
  /** The four tables and the date a change starts on. Checked rule by rule in the service. */
  conversion?: unknown;
}): Promise<{ ok: true; version: string } | (Failure & { problems?: ReplacementCreditProblem[] })> {
  const s = await requireAdmin();
  const read = readReplacementCreditDraft(input?.settings);
  if (!read.ok) {
    const t = await getTranslations('admin.replacementCreditConfig');
    return { ok: false, error: t('errorCheckBoxes'), problems: read.problems };
  }
  try {
    const saved = await saveReplacementCreditSettings(s, {
      companyId: String(input?.companyId ?? ''),
      settings: read.settings,
      conversion: input?.conversion && typeof input.conversion === 'object' ? (input.conversion as { startsOn: string | null; tables: ConversionTables }) : undefined,
      expectedVersion: String(input?.version ?? ''),
    });
    return { ok: true, version: saved.version };
  } catch (e) {
    return failure(e);
  }
}

/** Start or Stop using Replacement Credit in one company, after the page's confirmation. */
export async function setReplacementCreditInUseAction(input: { companyId: string; inUse: boolean }): Promise<{ ok: true } | Failure> {
  const s = await requireAdmin();
  // Only an explicit true or false: a call that says neither must not stop a company.
  if (typeof input?.inUse !== 'boolean') return failure(new Error('Choose whether this company uses Replacement Credit.'));
  try {
    await setReplacementCreditInUse(s, { companyId: String(input.companyId ?? ''), inUse: input.inUse });
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}

/** One page of the Select Eligible Employees panel for this company, with the ticks after the pending changes. */
export async function searchReplacementRequestSelectionAction(input: {
  companyId: string;
  filter?: unknown;
  ops?: unknown;
  after?: SelectionCursor | null;
}): Promise<{ ok: true; value: SelectionSearchResult } | Failure> {
  const s = await requireAdmin();
  try {
    return {
      ok: true,
      value: await searchReplacementRequestSelection(s, {
        companyId: String(input?.companyId ?? ''),
        filter: input?.filter,
        ops: input?.ops,
        after: input?.after ?? null,
      }),
    };
  } catch (e) {
    return failure(e);
  }
}

/** Save Selection: who may ask. The filters are checked in the service, which refuses one it does not offer. */
export async function saveReplacementRequestSelectionAction(input: {
  companyId: string;
  version: string;
  mode: 'criteria' | 'named';
  criteria?: unknown;
  ops?: unknown;
}): Promise<{ ok: true } | Failure> {
  const s = await requireAdmin();
  try {
    await saveReplacementRequestSelection(s, {
      companyId: String(input?.companyId ?? ''),
      // The raw values travel: the service refuses a filter it does not know, and trimming it here would hide it.
      selection: { mode: input?.mode, criteria: input?.criteria, ops: input?.ops } as unknown as SelectionInput,
      expectedVersion: String(input?.version ?? ''),
    });
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}

/** View list: who may ask today under the saved choice, one keyset page at a time. */
export async function listReplacementRequestEmployeesAction(input: {
  companyId: string;
  after?: SelectionCursor | null;
}): Promise<{ ok: true; value: { rows: TableEmployee[]; more: boolean } } | Failure> {
  const s = await requireAdmin();
  try {
    return { ok: true, value: await listReplacementRequestEmployees(s, { companyId: String(input?.companyId ?? ''), after: input?.after ?? null }) };
  } catch (e) {
    return failure(e);
  }
}

/** Change history of this company's configuration, newest first, one page at a time. */
export async function listReplacementCreditHistoryAction(input: {
  companyId: string;
  before?: number;
}): Promise<{ ok: true; value: { entries: ReplacementCreditHistoryEntry[]; more: boolean } } | Failure> {
  const s = await requireAdmin();
  try {
    return { ok: true, value: await listReplacementCreditHistory(s, { companyId: String(input?.companyId ?? ''), before: input?.before }) };
  } catch (e) {
    return failure(e);
  }
}

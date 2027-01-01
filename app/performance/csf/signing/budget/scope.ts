import { signScopeOf, type SignScope } from '@/packs/strategy-scorecard/onehr/csf-signing-store';

type Asked = { fy?: string | string[]; group?: string | string[]; unit?: string | string[] };
/** The place an address names (links.ts writes it); null when it names none. No unit = the group's own. */
export const budgetScopeOf = ({ fy, group, unit }: Asked): SignScope | null => signScopeOf({ groupId: group, companyId: unit ?? null, fy: Number(fy) });

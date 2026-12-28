/** The one address of OT Claimable Condition (board b0cdd1da); what it shows is in the query. */
export const OVERTIME_CLAIM_HREF = '/admin/attendance/settings/ot-claimable';
export const overtimeClaimHref = (query: Record<string, string | undefined>): string => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
  const text = params.toString();
  return text ? `${OVERTIME_CLAIM_HREF}?${text}` : OVERTIME_CLAIM_HREF;
};

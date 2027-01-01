/** The signing page's address for one year, and for the super admin one group. */
export const signingHref = (fy: number, group?: string): string =>
  `/performance/csf/signing?fy=${fy}${group ? `&group=${encodeURIComponent(group)}` : ''}`;

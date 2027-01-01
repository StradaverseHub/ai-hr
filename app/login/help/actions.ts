'use server';
// The signed-out help form's one write. Public on purpose: it stores what was typed and reveals nothing.
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { internalSelected, internalConfig } from '@/lib/internal-auth/config';
import { loginOrganization } from '@/lib/internal-auth/login-navigation';
import { organizationKnown } from '@/lib/internal-auth/organization-check';
import { signinHelpTooFast, submitSigninHelp } from '@/lib/internal-auth/signin-help';
import { readSigninHelp } from '@/lib/onehr-signin-help';
import { trustedRequestSource } from '@/lib/request-budget';

export async function sendSigninHelpAction(form: FormData) {
  if (!internalSelected()) redirect('/login');
  const field = (key: string) => String(form.get(key) ?? '');
  const organization = loginOrganization(field('organization'), internalConfig().organization);
  const back = (query: Record<string, string>): never =>
    redirect(`/login/help?${new URLSearchParams({ ...(organization ? { organization } : {}), ...query }).toString()}`);
  // The field people never see was filled, or the form came back too fast: a script. Same answer, nothing stored.
  if (field('website').trim() || signinHelpTooFast(field('stamp'))) back({ sent: '1' });
  const request = readSigninHelp(field);
  if ('problem' in request) back({ problem: request.problem });
  else {
    const source = trustedRequestSource(new Request(internalConfig().origin, { headers: await headers() }));
    if (!await organizationKnown(organization, source)) back({ problem: 'organization' });
    await submitSigninHelp(organization, request, source);
    back({ sent: '1' });
  }
}

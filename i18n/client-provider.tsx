'use client';

import {use,type ReactNode} from 'react';
import {NextIntlClientProvider} from 'next-intl';
import {defaultLocale,isLocale} from './config';
import {messagesForLocale} from './catalogs';
import type {OrganisationTerms} from '../lib/organisation-names';

/** Public build-static copy travels in cached assets, rather than every personalized RSC response.
 * Only catalogues are cached: the request's locale and all HR data remain independently resolved. */
/* Board 0364a272: `organisationNames` carries only the forms this tenant renamed in this language (usually none), and
 * the cached catalogue is filled with them once per (locale, names) by the same filler the server uses. */
export function CatalogClientProvider({locale,organisationNames,children}:{locale:string;organisationNames?:Partial<OrganisationTerms>;children:ReactNode}){
 const selected=isLocale(locale)?locale:defaultLocale;
 const messages=use(messagesForLocale(selected,organisationNames));
 return <NextIntlClientProvider locale={selected} messages={messages}>{children}</NextIntlClientProvider>;
}

# Organisation names: one owner for the words (board 0364a272)

Date: 14 December 2026. Status: part 1 built on branch `claude/org-names-0364a272-4378a9`, not installed. The approved
plan on item 0364a272 (revision 1) is the requirement. This record grants no deployment authority.

## Context

Management renamed the organisation levels: a group of companies becomes a Business Group (BG), a legal entity a
Business Unit (BU), and the role titles follow (BU CEO heads a legal entity, BG CEO a group of companies). Rewards
already showed "Business group" for the top level, so that level becomes the Group. The old words were typed into
about 2,500 English catalog strings, their translations, about 140 TypeScript files and some SQL. Only the words change.

## Decisions

1. **The owner is a tenant setting, not a new table.** `organisation.names` (packs/catalog.ts) stores only the forms an
   administrator changed, per language, with a revision (`lib/organisation-names.ts`). It reuses `tenant_setting`'s row
   security, its group-admin write policy (0313) and the per-request entitlement snapshot, so showing the names costs no
   statement. This replaces the plan's "new tenant-scoped table"; it meets the same requirements (tenant scoped,
   revisioned, one authorised writer, cached read) with an owner that already exists.
2. **Authority.** Administrators view the page; a full-group administrator saves (`core/organisation-names.ts`, re-checked
   by `setTenantSetting` and the write policy inside the transaction). A save names the revision it started from and is
   refused as stale otherwise. Each save writes `organisation-names.changed` with old and new values per name.
3. **Catalog tokens, filled once.** A catalog writes `[[legalEntity.one]]`, never the word. Double square brackets are
   plain text to ICU MessageFormat. Tokens are filled once per (language, names): on the server in
   `i18n/catalogs.ts` (`messagesForLocale`), on the client by `CatalogClientProvider` with the tenant's renamed forms of
   that language only. Code that reads a catalog outside next-intl imports `i18n/filled/<locale>` (default names),
   never the JSON; a test holds that list. Tests' JSON imports are filled the same way (test/stubs/filled-catalogs-plugin.ts).
4. **Exclusions.** Statutory wording ("Employer" / "Majikan", lib/ea-pdf-labels.ts), tenant data (company and label
   names), demo seed names and already-saved text keep their words. The sign-in story catalog carries no tokens.
5. **Staged rollout, one switch.** Until every module reads its names from tokens, the defaults are the names shown
   before the change (`PREVIOUS_ORGANISATION_NAMES`) and the page is read-only (`ORGANISATION_NAMES_EDITABLE`). Module
   parts move strings onto tokens with no visible change. The final part points `ORGANISATION_NAME_DEFAULTS` at
   `DECIDED_ORGANISATION_NAMES` and opens editing, so every module changes in one release, as the plan requires.

## Consequences

A future rename is one save. Old upload headers stay accepted until the 2026 reward cycle closes (per module part).
Non-English decided names follow the catalogs' existing words for each level and await translation review.

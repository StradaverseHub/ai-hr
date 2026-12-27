import { getTranslations } from 'next-intl/server';
import { KNOWLEDGE_SUBMENU } from '@/lib/navigation/module-submenus';
import Link from '@/components/intent-link';

/**
 * The Knowledge Base's two tabs (owner, 27 December 2026: one place to look for company rules): Documents, the library, and
 * Policies, the company's own approved policies, which were a tab of the AI Centre. Links only: each page keeps its own
 * guard and decides what the person sees. Markup and styling follow components/holiday-tabs.tsx.
 */
export async function KnowledgeTabs({ active }: { active: (typeof KNOWLEDGE_SUBMENU)[number]['key'] }) {
  const t = await getTranslations('knowledgeTabs');
  return (
    <nav aria-label={t('label')} data-knowledge-tabs className="flex gap-1 overflow-x-auto border-b border-border">
      {KNOWLEDGE_SUBMENU.map((tab) => (
        <Link
          key={tab.key}
          data-navigation-destination={tab.id}
          href={tab.href}
          aria-current={active === tab.key ? 'page' : undefined}
          className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 ${
            active === tab.key
              ? 'border-primary font-medium text-primary'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          {t(tab.labelKey)}
        </Link>
      ))}
    </nav>
  );
}

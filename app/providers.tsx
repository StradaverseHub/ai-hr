"use client";

import { ThemeProvider } from "next-themes";
import { Suspense } from 'react';
import { NavigationFeedback } from '@/components/navigation-feedback';
import { ActionFeedbackProvider } from '@/components/action-feedback';
import { PageStyleRecovery } from '@/components/page-style-recovery';
import { DatePickerOnClick } from '@/components/date-picker-on-click';

export function Providers({ children, forcedTheme }: { children: React.ReactNode; forcedTheme?: string }) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="dark"
      enableSystem
      disableTransitionOnChange
      forcedTheme={forcedTheme}
    >
      <ActionFeedbackProvider><PageStyleRecovery />
      {/* Board 40066191 — a click anywhere in a native date, month, date-time or week box opens its calendar. */}
      <DatePickerOnClick />
      <Suspense fallback={null}><NavigationFeedback /></Suspense>
      {children}</ActionFeedbackProvider>
    </ThemeProvider>
  );
}

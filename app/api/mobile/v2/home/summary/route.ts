/**
 * GET /api/mobile/v2/home/summary — M14. Home's "what needs me": the v2 task list's count and the unread notification
 * count, and open employee loop findings. Each part is read independently. AI-native P2-8: and whether Today offers Ask.
 */
import { homeSummaryV2 } from '@/core/mobile-notifications';
import { askOffered } from '@/lib/mobile-api/ask-routes';
import { mobileRoute } from '@/lib/mobile-api/handler';
import { HomeSummaryV2 } from '@/lib/mobile-api/v2/notifications';

export const GET = mobileRoute(HomeSummaryV2, async (s) => homeSummaryV2(s, askOffered));

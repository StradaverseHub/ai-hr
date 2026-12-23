/**
 * POST /api/mobile/v2/ask {question, continuation?} — AI-native P2-8, Ask on mobile. One question to AI Centre through
 * the web's own Ask turn (app/assistant/turn-stream.ts askFromMobile), answered as one JSON body: plain text, screens
 * from a closed list and Leave cards as summaries (lib/mobile-api/ask-routes.ts). A company the Ask path does not cover
 * answers `not_available`; the phone has no fallback to the old chat.
 */
import { askOnMobile } from '@/lib/mobile-api/ask-routes';
import { mobileRoute } from '@/lib/mobile-api/handler';
import { AskResultV2 } from '@/lib/mobile-api/v2/ask';

export const POST = mobileRoute(AskResultV2, askOnMobile);

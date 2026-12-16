/** AI-native S5: the streamed chat turn (app/assistant/turn-stream.ts). Same origin, signed-in browser session and the
 * tenant's conversation route are checked there before anything streams; a refusal answers with a status alone and the
 * browser asks through the unchanged chat action instead. */
import {handleTurnStream} from '@/app/assistant/turn-stream';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const POST=handleTurnStream;

/** The one check a 360 remark passes before it is stored. Over the ceiling is refused, never trimmed. */
import { storedTextRefusal } from './source-screen';
import { missingRemarkMessage, remarkTooLong, remarkWords, type RemarkReason } from './rater-model';
import { REVIEW_REMARK_MAX_WORDS } from './midyear-competency-model';

export function assertRaterRemark(remark: string, reason: RemarkReason, name: string): void {
  if (reason && !remark.trim()) throw Error(missingRemarkMessage(reason, name));
  assertRemarkStorable(remark);
}

export function assertRemarkStorable(remark: string): void {
  const words = remarkWords(remark);
  if (words > REVIEW_REMARK_MAX_WORDS) throw Error(remarkTooLong(words));
  if (remark.trim() && storedTextRefusal(remark)) throw Error("That doesn't read as a remark, so it wasn't saved.");
}

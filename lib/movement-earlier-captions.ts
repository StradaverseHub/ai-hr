/**
 * Board 6d246b0b — the Movement import captions as every template printed them before "Event" became "Movement" on the
 * Movement pages, in all six languages (en, ms, zh, ta, th, vi). A CSV file has no signature, so its header is known
 * only by these texts; the Hired drop-down entry is a cell value, so it is matched by its text in every file. The
 * readers accept this list beside the captions of today (lib/movement-import-rows.ts, lib/movement-import-wide.ts), so a
 * file made from an earlier template keeps importing with the same result.
 *
 * Precedent: EARLIER_BUSINESS_GROUP_NAMES (lib/organisation-names.ts). The texts are literals on purpose: they must not
 * follow a later change of the messages. Only add to this list; never remove a caption that a template once printed.
 */
export const EARLIER_MOVEMENT_CAPTIONS={
 /** The Event Type column of every version (3, 4, 5 and 6). */
 eventType:['Event Type','Jenis Peristiwa','事件类型','நிகழ்வு வகை','ประเภทเหตุการณ์','Loại sự kiện'],
 /** The Movement Event ID column of the "Correct existing events" template (version 4). */
 movementId:['Movement Event ID','ID Peristiwa Pergerakan','异动事件编号','நகர்வு நிகழ்வு ID','รหัสเหตุการณ์การเคลื่อนไหว','Mã sự kiện biến động'],
} as const satisfies Record<string,readonly string[]>;
/** The version 5 Event Type drop-down entry for Hired: before "Event" became "Movement" (6d246b0b), and before the option
 * was renamed Overwrite All Existing Movement Records (af21d85f). */
export const EARLIER_MOVEMENT_HIRED_ENTRIES:readonly string[]=[
 'Hired (only with Remove all existing Movement events)',
 'Diambil Bekerja (hanya dengan Alih keluar semua peristiwa Pergerakan sedia ada)',
 '入职（仅在移除所有现有异动事件时）',
 'பணியமர்த்தல் (ஏற்கனவே உள்ள அனைத்து நகர்வு நிகழ்வுகளையும் அகற்றும்போது மட்டும்)',
 'การจ้างงาน (เฉพาะเมื่อนำเหตุการณ์ความเคลื่อนไหวที่มีอยู่ทั้งหมดออก)',
 'Tuyển dụng (chỉ khi Gỡ bỏ tất cả sự kiện Biến động hiện có)',
 'Hired (only with Remove all existing movements)',
 'Diambil Bekerja (hanya dengan Alih keluar semua pergerakan sedia ada)',
 '入职（仅在移除所有现有变动时）',
 'பணியமர்த்தல் (ஏற்கனவே உள்ள அனைத்து நகர்வுகளையும் அகற்றும்போது மட்டும்)',
 'การจ้างงาน (เฉพาะเมื่อนำความเคลื่อนไหวที่มีอยู่ทั้งหมดออก)',
 'Tuyển dụng (chỉ khi Gỡ bỏ tất cả biến động hiện có)',
];

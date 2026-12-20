/**
 * Malaysia public holidays 2026.
 *
 * NATIONAL (federal) gazette: FIXED-date holidays are certain. LUNAR / Islamic / moon-sighting holidays
 * (Chinese New Year, Aidilfitri, Aidiladha, Wesak, Awal Muharram, Maulidur Rasul, Deepavali) carry a
 * `verify: true` flag — they are sourced from published 2026 calendars and cross-checked against the
 * Islamic calendar, but are PROVISIONAL and can shift ±1 day. Confirm them against the Federal Government
 * P.U.(A) gazette + JAKIM moon-sighting before payroll go-live.
 *
 * PER-STATE holidays (ruler birthdays, Thaipusam, Nuzul Al-Quran, Good Friday in Sabah/Sarawak, state
 * Islamic days, etc.) vary across the 16 jurisdictions and are NOT loaded here — the customer's HR loads
 * their own states' gazette via the admin Holidays screen. The Phase-B #15 completeness guard
 * (core/holidays.ts) exists precisely to make that incompleteness LOUD: when a (state, year) has fewer than
 * the EA s.60D minimum of 11 gazetted holidays loaded, it warns on the leave/payroll screen.
 */

/** The 13 states + 3 Federal Territories. work_state / holiday.state use these exact labels. */
export const MY_STATES = [
  'Johor',
  'Kedah',
  'Kelantan',
  'Melaka',
  'Negeri Sembilan',
  'Pahang',
  'Perak',
  'Perlis',
  'Pulau Pinang',
  'Sabah',
  'Sarawak',
  'Selangor',
  'Terengganu',
  'Kuala Lumpur',
  'Labuan',
  'Putrajaya',
] as const;
export type MyState = (typeof MY_STATES)[number];

/** A loaded public holiday. `verify: true` marks a lunar/Islamic/moon-sighting date that is PROVISIONAL —
 *  confirm against the Federal/State gazette + JAKIM before it drives payroll (it can shift ±1 day). */
export type MyHoliday = {
  date: string;
  /** English name (what the Holidays screen shows). */
  name: string;
  /** 0c726f32 — the Malay name as the official table prints it; a load writes it into the holiday's Description. */
  nameMs?: string;
  state?: MyState;
  verify?: boolean;
};

/**
 * National (gazetted federal) holidays 2026 — apply in every state. Dates per the Phase-B #15 plan
 * (planPath); do not invent dates beyond it.
 *
 * FIXED (certain): New Year, Labour Day, Agong's Birthday (first Mon of June), National Day, Malaysia Day,
 * Christmas.
 *
 * LUNAR / moon-sighting (verify: true — PROVISIONAL, confirm against the Federal Government P.U.(A) gazette
 * + JAKIM moon-sighting before payroll go-live; they can shift ±1 day): Chinese New Year (+ Day 2), Hari
 * Raya Aidilfitri (incl. the declared additional day on 20 Mar + Day 2 on 22 Mar), Hari Raya Aidiladha
 * (Haji), Wesak, Awal Muharram, Maulidur Rasul, Deepavali.
 */
export const MY_HOLIDAYS_2026: MyHoliday[] = [
  // ── FIXED-date national holidays (certain) ──
  { date: '2026-01-01', name: "New Year's Day" },
  { date: '2026-05-01', name: 'Labour Day' },
  { date: '2026-06-01', name: "Yang di-Pertuan Agong's Birthday" }, // first Mon of June
  { date: '2026-08-31', name: 'National Day (Merdeka)' },
  { date: '2026-09-16', name: 'Malaysia Day' },
  { date: '2026-12-25', name: 'Christmas Day' },

  // ── LUNAR / Islamic / moon-sighting (verify: true — provisional, confirm against P.U. gazette + JAKIM) ──
  { date: '2026-02-17', name: 'Chinese New Year', verify: true },
  { date: '2026-02-18', name: 'Chinese New Year (2nd Day)', verify: true },
  { date: '2026-03-20', name: 'Hari Raya Aidilfitri (additional)', verify: true }, // declared additional day
  { date: '2026-03-21', name: 'Hari Raya Aidilfitri', verify: true },
  { date: '2026-03-22', name: 'Hari Raya Aidilfitri (2nd Day)', verify: true },
  { date: '2026-05-27', name: 'Hari Raya Aidiladha (Haji)', verify: true },
  { date: '2026-05-31', name: 'Wesak Day', verify: true },
  { date: '2026-06-17', name: 'Awal Muharram', verify: true },
  { date: '2026-08-25', name: 'Maulidur Rasul', verify: true },
  { date: '2026-11-08', name: 'Deepavali', verify: true },
];

/**
 * State-specific holidays 2026 — fixed-date, well-established subset only. Each applies ONLY to employees
 * working in that state.
 *
 * ⚠️ HR DATA-ENTRY NOTE: this is NOT the full per-state gazette. Ruler-birthday, Thaipusam, Nuzul Al-Quran,
 * Good Friday (Sabah/Sarawak), state Islamic days and other per-state/lunar holidays vary across the 16
 * jurisdictions and are NOT loaded here — the customer's HR must load their own states' gazette via the
 * admin Holidays screen. The Phase-B #15 completeness guard warns on the leave/payroll screen whenever a
 * (state, year) has fewer than the EA s.60D minimum of 11 gazetted holidays loaded, so this gap is loud.
 *
 *  - Federal Territory Day (1 Feb) — Kuala Lumpur, Labuan, Putrajaya.
 *  - Pesta Kaamatan / Harvest Festival (30–31 May) — Sabah, Labuan.
 *  - Gawai Dayak (1–2 Jun) — Sarawak.
 *  - Sarawak Day (22 Jul) — Sarawak.
 */
export const MY_STATE_HOLIDAYS_2026: MyHoliday[] = [
  { date: '2026-02-01', name: 'Federal Territory Day', state: 'Kuala Lumpur' },
  { date: '2026-02-01', name: 'Federal Territory Day', state: 'Labuan' },
  { date: '2026-02-01', name: 'Federal Territory Day', state: 'Putrajaya' },
  { date: '2026-05-30', name: 'Pesta Kaamatan', state: 'Sabah' },
  { date: '2026-05-31', name: 'Pesta Kaamatan', state: 'Sabah' },
  { date: '2026-05-30', name: 'Pesta Kaamatan', state: 'Labuan' },
  { date: '2026-05-31', name: 'Pesta Kaamatan', state: 'Labuan' },
  { date: '2026-06-01', name: 'Gawai Dayak', state: 'Sarawak' },
  { date: '2026-06-02', name: 'Gawai Dayak', state: 'Sarawak' },
  { date: '2026-07-22', name: 'Sarawak Day', state: 'Sarawak' },
];

/**
 * Malaysia public holidays 2027 (board 0c726f32).
 *
 * SOURCE: "Jadual Hari Kelepasan Am Persekutuan dan Negeri 2027", Bahagian Kabinet, Perlembagaan dan Perhubungan
 * Antara Kerajaan. https://www.kabinet.gov.my/storage/2026/08/HKA_2027.pdf, retrieved 2026-12-19,
 * sha256 4b13d6b956ebba64e8ca80209f838439b2956a193fa37957e6446531752f96f9.
 *
 * Transcribed twice, independently, from the combined federal-and-state table (PDF pages 4-6); the two copies matched
 * on all 104 printed lines. Each row keeps its page and line as a comment. Do not edit a date, a state or a name
 * without the published document; a change is a new transcription with the same two-person check.
 *
 *  - NATIONAL rows (state absent) are the lines ticked in all 16 columns; every other line is one row per state that
 *    keeps it. A date may carry a national holiday and a different state holiday (17 May: Hari Raya Aidiladha
 *    nationally, plus the Perlis Raja's birthday in Perlis).
 *  - `name` is English; `nameMs` is the Malay name as printed (a load writes it into the holiday's Description).
 *  - `verify: true` marks the lines the document asterisks "Tertakluk kepada perubahan" (subject to change). A load
 *    saves them as Tentative (ADR-0063): they still count as holidays.
 *
 * test/my-holidays-2027-data-0c726f32.test.ts pins the row counts (12 national, 108 state) and the shape.
 */
export const MY_HOLIDAYS_2027: MyHoliday[] = [
  { date: "2027-02-06", name: "Chinese New Year", nameMs: "Tahun Baharu Cina" }, // HKA 2027 p.4 line 6 (P)
  { date: "2027-03-10", name: "Hari Raya Aidilfitri", nameMs: "Hari Raya Puasa", verify: true }, // HKA 2027 p.4 line 13 (P)
  { date: "2027-03-11", name: "Hari Raya Aidilfitri (Second Day)", nameMs: "Hari Raya Puasa (Hari Kedua)", verify: true }, // HKA 2027 p.4 line 14 (P)
  { date: "2027-05-01", name: "Labour Day", nameMs: "Hari Pekerja" }, // HKA 2027 p.4 line 20 (P)
  { date: "2027-05-17", name: "Hari Raya Aidiladha", nameMs: "Hari Raya Qurban", verify: true }, // HKA 2027 p.5 line 22 (P)
  { date: "2027-05-20", name: "Wesak Day", nameMs: "Hari Wesak" }, // HKA 2027 p.5 line 26 (P)
  { date: "2027-06-06", name: "Awal Muharram (Maal Hijrah)", nameMs: "Awal Muharam (Maal Hijrah)" }, // HKA 2027 p.5 line 32 (P)
  { date: "2027-06-07", name: "Official Birthday of the Yang di-Pertuan Agong", nameMs: "Hari Keputeraan Rasmi Seri Paduka Baginda Yang di-Pertuan Agong" }, // HKA 2027 p.5 line 33 (P)
  { date: "2027-08-15", name: "Birthday of Prophet Muhammad (Maulidur Rasul)", nameMs: "Hari Keputeraan Nabi Muhammad S.A.W. (Maulidur Rasul)" }, // HKA 2027 p.5 line 40 (P)
  { date: "2027-08-31", name: "National Day", nameMs: "Hari Kebangsaan" }, // HKA 2027 p.6 line 42 (P)
  { date: "2027-09-16", name: "Malaysia Day", nameMs: "Hari Malaysia" }, // HKA 2027 p.6 line 43 (P)
  { date: "2027-12-25", name: "Christmas Day", nameMs: "Hari Krismas" }, // HKA 2027 p.6 line 51 (P)
];

export const MY_STATE_HOLIDAYS_2027: MyHoliday[] = [
  { date: "2027-01-01", name: "New Year's Day", nameMs: "Tahun Baharu", state: "Kuala Lumpur" }, // HKA 2027 p.4 line 1 (N)
  { date: "2027-01-01", name: "New Year's Day", nameMs: "Tahun Baharu", state: "Labuan" }, // HKA 2027 p.4 line 1 (N)
  { date: "2027-01-01", name: "New Year's Day", nameMs: "Tahun Baharu", state: "Putrajaya" }, // HKA 2027 p.4 line 1 (N)
  { date: "2027-01-01", name: "New Year's Day", nameMs: "Tahun Baharu", state: "Melaka" }, // HKA 2027 p.4 line 1 (N)
  { date: "2027-01-01", name: "New Year's Day", nameMs: "Tahun Baharu", state: "Negeri Sembilan" }, // HKA 2027 p.4 line 1 (N)
  { date: "2027-01-01", name: "New Year's Day", nameMs: "Tahun Baharu", state: "Pahang" }, // HKA 2027 p.4 line 1 (N)
  { date: "2027-01-01", name: "New Year's Day", nameMs: "Tahun Baharu", state: "Perak" }, // HKA 2027 p.4 line 1 (N)
  { date: "2027-01-01", name: "New Year's Day", nameMs: "Tahun Baharu", state: "Pulau Pinang" }, // HKA 2027 p.4 line 1 (N)
  { date: "2027-01-01", name: "New Year's Day", nameMs: "Tahun Baharu", state: "Sabah" }, // HKA 2027 p.4 line 1 (N)
  { date: "2027-01-01", name: "New Year's Day", nameMs: "Tahun Baharu", state: "Sarawak" }, // HKA 2027 p.4 line 1 (N)
  { date: "2027-01-01", name: "New Year's Day", nameMs: "Tahun Baharu", state: "Selangor" }, // HKA 2027 p.4 line 1 (N)
  { date: "2027-01-06", name: "Isra' and Mi'raj", nameMs: "Israk dan Mikraj", state: "Kedah" }, // HKA 2027 p.4 line 2 (N)
  { date: "2027-01-06", name: "Isra' and Mi'raj", nameMs: "Israk dan Mikraj", state: "Negeri Sembilan" }, // HKA 2027 p.4 line 2 (N)
  { date: "2027-01-06", name: "Isra' and Mi'raj", nameMs: "Israk dan Mikraj", state: "Perlis" }, // HKA 2027 p.4 line 2 (N)
  { date: "2027-01-06", name: "Isra' and Mi'raj", nameMs: "Israk dan Mikraj", state: "Terengganu" }, // HKA 2027 p.4 line 2 (N)
  { date: "2027-01-14", name: "Birthday of the Yang di-Pertuan Besar of Negeri Sembilan", nameMs: "Hari Keputeraan Yang di-Pertuan Besar Negeri Sembilan", state: "Negeri Sembilan" }, // HKA 2027 p.4 line 3 (N)
  { date: "2027-01-22", name: "Thaipusam", nameMs: "Hari Thaipusam", state: "Kuala Lumpur" }, // HKA 2027 p.4 line 4 (N)
  { date: "2027-01-22", name: "Thaipusam", nameMs: "Hari Thaipusam", state: "Putrajaya" }, // HKA 2027 p.4 line 4 (N)
  { date: "2027-01-22", name: "Thaipusam", nameMs: "Hari Thaipusam", state: "Johor" }, // HKA 2027 p.4 line 4 (N)
  { date: "2027-01-22", name: "Thaipusam", nameMs: "Hari Thaipusam", state: "Negeri Sembilan" }, // HKA 2027 p.4 line 4 (N)
  { date: "2027-01-22", name: "Thaipusam", nameMs: "Hari Thaipusam", state: "Perak" }, // HKA 2027 p.4 line 4 (N)
  { date: "2027-01-22", name: "Thaipusam", nameMs: "Hari Thaipusam", state: "Pulau Pinang" }, // HKA 2027 p.4 line 4 (N)
  { date: "2027-01-22", name: "Thaipusam", nameMs: "Hari Thaipusam", state: "Selangor" }, // HKA 2027 p.4 line 4 (N)
  { date: "2027-02-01", name: "Federal Territory Day", nameMs: "Hari Wilayah Persekutuan", state: "Kuala Lumpur" }, // HKA 2027 p.4 line 5 (N)
  { date: "2027-02-01", name: "Federal Territory Day", nameMs: "Hari Wilayah Persekutuan", state: "Labuan" }, // HKA 2027 p.4 line 5 (N)
  { date: "2027-02-01", name: "Federal Territory Day", nameMs: "Hari Wilayah Persekutuan", state: "Putrajaya" }, // HKA 2027 p.4 line 5 (N)
  { date: "2027-02-07", name: "Chinese New Year (Second Day)", nameMs: "Tahun Baharu Cina (Hari Kedua)", state: "Kuala Lumpur" }, // HKA 2027 p.4 line 7 (P)
  { date: "2027-02-07", name: "Chinese New Year (Second Day)", nameMs: "Tahun Baharu Cina (Hari Kedua)", state: "Labuan" }, // HKA 2027 p.4 line 7 (P)
  { date: "2027-02-07", name: "Chinese New Year (Second Day)", nameMs: "Tahun Baharu Cina (Hari Kedua)", state: "Putrajaya" }, // HKA 2027 p.4 line 7 (P)
  { date: "2027-02-07", name: "Chinese New Year (Second Day)", nameMs: "Tahun Baharu Cina (Hari Kedua)", state: "Johor" }, // HKA 2027 p.4 line 7 (P)
  { date: "2027-02-07", name: "Chinese New Year (Second Day)", nameMs: "Tahun Baharu Cina (Hari Kedua)", state: "Kedah" }, // HKA 2027 p.4 line 7 (P)
  { date: "2027-02-07", name: "Chinese New Year (Second Day)", nameMs: "Tahun Baharu Cina (Hari Kedua)", state: "Melaka" }, // HKA 2027 p.4 line 7 (P)
  { date: "2027-02-07", name: "Chinese New Year (Second Day)", nameMs: "Tahun Baharu Cina (Hari Kedua)", state: "Negeri Sembilan" }, // HKA 2027 p.4 line 7 (P)
  { date: "2027-02-07", name: "Chinese New Year (Second Day)", nameMs: "Tahun Baharu Cina (Hari Kedua)", state: "Pahang" }, // HKA 2027 p.4 line 7 (P)
  { date: "2027-02-07", name: "Chinese New Year (Second Day)", nameMs: "Tahun Baharu Cina (Hari Kedua)", state: "Perak" }, // HKA 2027 p.4 line 7 (P)
  { date: "2027-02-07", name: "Chinese New Year (Second Day)", nameMs: "Tahun Baharu Cina (Hari Kedua)", state: "Perlis" }, // HKA 2027 p.4 line 7 (P)
  { date: "2027-02-07", name: "Chinese New Year (Second Day)", nameMs: "Tahun Baharu Cina (Hari Kedua)", state: "Pulau Pinang" }, // HKA 2027 p.4 line 7 (P)
  { date: "2027-02-07", name: "Chinese New Year (Second Day)", nameMs: "Tahun Baharu Cina (Hari Kedua)", state: "Sabah" }, // HKA 2027 p.4 line 7 (P)
  { date: "2027-02-07", name: "Chinese New Year (Second Day)", nameMs: "Tahun Baharu Cina (Hari Kedua)", state: "Sarawak" }, // HKA 2027 p.4 line 7 (P)
  { date: "2027-02-07", name: "Chinese New Year (Second Day)", nameMs: "Tahun Baharu Cina (Hari Kedua)", state: "Selangor" }, // HKA 2027 p.4 line 7 (P)
  { date: "2027-02-07", name: "Chinese New Year (Second Day)", nameMs: "Tahun Baharu Cina (Hari Kedua)", state: "Kelantan" }, // HKA 2027 p.4 line 8 (N)
  { date: "2027-02-07", name: "Chinese New Year (Second Day)", nameMs: "Tahun Baharu Cina (Hari Kedua)", state: "Terengganu" }, // HKA 2027 p.4 line 8 (N)
  { date: "2027-02-08", name: "Beginning of Ramadan", nameMs: "Awal Ramadan", state: "Johor", verify: true }, // HKA 2027 p.4 line 9 (N)
  { date: "2027-02-08", name: "Beginning of Ramadan", nameMs: "Awal Ramadan", state: "Kedah", verify: true }, // HKA 2027 p.4 line 9 (N)
  { date: "2027-02-20", name: "Declaration of Independence Day", nameMs: "Hari Pengisytiharan Tarikh Kemerdekaan", state: "Melaka" }, // HKA 2027 p.4 line 10 (N)
  { date: "2027-02-24", name: "Nuzul Al-Quran", nameMs: "Hari Nuzul Al-Quran", state: "Kuala Lumpur" }, // HKA 2027 p.4 line 11 (N)
  { date: "2027-02-24", name: "Nuzul Al-Quran", nameMs: "Hari Nuzul Al-Quran", state: "Labuan" }, // HKA 2027 p.4 line 11 (N)
  { date: "2027-02-24", name: "Nuzul Al-Quran", nameMs: "Hari Nuzul Al-Quran", state: "Putrajaya" }, // HKA 2027 p.4 line 11 (N)
  { date: "2027-02-24", name: "Nuzul Al-Quran", nameMs: "Hari Nuzul Al-Quran", state: "Kelantan" }, // HKA 2027 p.4 line 11 (N)
  { date: "2027-02-24", name: "Nuzul Al-Quran", nameMs: "Hari Nuzul Al-Quran", state: "Pahang" }, // HKA 2027 p.4 line 11 (N)
  { date: "2027-02-24", name: "Nuzul Al-Quran", nameMs: "Hari Nuzul Al-Quran", state: "Perak" }, // HKA 2027 p.4 line 11 (N)
  { date: "2027-02-24", name: "Nuzul Al-Quran", nameMs: "Hari Nuzul Al-Quran", state: "Perlis" }, // HKA 2027 p.4 line 11 (N)
  { date: "2027-02-24", name: "Nuzul Al-Quran", nameMs: "Hari Nuzul Al-Quran", state: "Pulau Pinang" }, // HKA 2027 p.4 line 11 (N)
  { date: "2027-02-24", name: "Nuzul Al-Quran", nameMs: "Hari Nuzul Al-Quran", state: "Selangor" }, // HKA 2027 p.4 line 11 (N)
  { date: "2027-02-24", name: "Nuzul Al-Quran", nameMs: "Hari Nuzul Al-Quran", state: "Terengganu" }, // HKA 2027 p.4 line 11 (N)
  { date: "2027-03-04", name: "Anniversary of the Installation of the Sultan of Terengganu", nameMs: "Hari Ulang Tahun Pertabalan Sultan Terengganu", state: "Terengganu" }, // HKA 2027 p.4 line 12 (N)
  { date: "2027-03-12", name: "Hari Raya Aidilfitri (Third Day)", nameMs: "Hari Raya Puasa (Hari Ketiga)", state: "Melaka" }, // HKA 2027 p.4 line 15 (N)
  { date: "2027-03-23", name: "Birthday of the Sultan of Johor", nameMs: "Hari Keputeraan Sultan Johor", state: "Johor" }, // HKA 2027 p.4 line 16 (N)
  { date: "2027-03-26", name: "Good Friday", nameMs: "Good Friday", state: "Sabah" }, // HKA 2027 p.4 line 17 (N)
  { date: "2027-03-26", name: "Good Friday", nameMs: "Good Friday", state: "Sarawak" }, // HKA 2027 p.4 line 17 (N)
  { date: "2027-03-30", name: "Birthday of the Governor of Sabah", nameMs: "Hari Jadi Yang di-Pertua Negeri Sabah", state: "Sabah" }, // HKA 2027 p.4 line 18 (N)
  { date: "2027-04-26", name: "Birthday of the Sultan of Terengganu", nameMs: "Hari Keputeraan Sultan Terengganu", state: "Terengganu" }, // HKA 2027 p.4 line 19 (N)
  { date: "2027-05-16", name: "Arafah Day", nameMs: "Hari Arafah", state: "Kelantan" }, // HKA 2027 p.5 line 21 (N)
  { date: "2027-05-16", name: "Arafah Day", nameMs: "Hari Arafah", state: "Terengganu" }, // HKA 2027 p.5 line 21 (N)
  { date: "2027-05-17", name: "Birthday of the Raja of Perlis", nameMs: "Hari Ulang Tahun Keputeraan Raja Perlis", state: "Perlis" }, // HKA 2027 p.5 line 23 (N)
  { date: "2027-05-18", name: "Hari Raya Aidiladha (Second Day)", nameMs: "Hari Raya Qurban (Hari Kedua)", state: "Kelantan", verify: true }, // HKA 2027 p.5 line 24 (P)
  { date: "2027-05-18", name: "Hari Raya Aidiladha (Second Day)", nameMs: "Hari Raya Qurban (Hari Kedua)", state: "Terengganu", verify: true }, // HKA 2027 p.5 line 24 (P)
  { date: "2027-05-18", name: "Hari Raya Aidiladha (Second Day)", nameMs: "Hari Raya Qurban (Hari Kedua)", state: "Kedah", verify: true }, // HKA 2027 p.5 line 25 (N)
  { date: "2027-05-18", name: "Hari Raya Aidiladha (Second Day)", nameMs: "Hari Raya Qurban (Hari Kedua)", state: "Perlis", verify: true }, // HKA 2027 p.5 line 25 (N)
  { date: "2027-05-22", name: "Hari Hol of Almarhum Sultan Ahmad Shah of Pahang", nameMs: "Hari Hol Almarhum Sultan Ahmad Shah Al-Musta'in Billah ibni Almarhum Sultan Abu Bakar", state: "Pahang" }, // HKA 2027 p.5 line 27 (N)
  { date: "2027-05-30", name: "Harvest Festival (Kaamatan)", nameMs: "Pesta Kaamatan (Pesta Menuai)", state: "Labuan" }, // HKA 2027 p.5 line 28 (N)
  { date: "2027-05-30", name: "Harvest Festival (Kaamatan)", nameMs: "Pesta Kaamatan (Pesta Menuai)", state: "Sabah" }, // HKA 2027 p.5 line 28 (N)
  { date: "2027-05-31", name: "Harvest Festival (Kaamatan)", nameMs: "Pesta Kaamatan (Pesta Menuai)", state: "Labuan" }, // HKA 2027 p.5 line 29 (N)
  { date: "2027-05-31", name: "Harvest Festival (Kaamatan)", nameMs: "Pesta Kaamatan (Pesta Menuai)", state: "Sabah" }, // HKA 2027 p.5 line 29 (N)
  { date: "2027-06-01", name: "Gawai Dayak", nameMs: "Perayaan Hari Gawai Dayak", state: "Sarawak" }, // HKA 2027 p.5 line 30 (N)
  { date: "2027-06-02", name: "Gawai Dayak", nameMs: "Perayaan Hari Gawai Dayak", state: "Sarawak" }, // HKA 2027 p.5 line 31 (N)
  { date: "2027-06-20", name: "Birthday of the Sultan of Kedah", nameMs: "Hari Keputeraan Sultan Kedah", state: "Kedah" }, // HKA 2027 p.5 line 34 (N)
  { date: "2027-07-07", name: "George Town World Heritage City Day", nameMs: "Hari Ulang Tahun Perisytiharan Tapak Warisan Dunia", state: "Pulau Pinang" }, // HKA 2027 p.5 line 35 (N)
  { date: "2027-07-10", name: "Birthday of the Governor of Penang", nameMs: "Hari Jadi Yang di-Pertua Negeri Pulau Pinang", state: "Pulau Pinang" }, // HKA 2027 p.5 line 36 (N)
  { date: "2027-07-11", name: "Hari Hol of Almarhum Sultan Iskandar", nameMs: "Hari Hol Almarhum Sultan Iskandar", state: "Johor" }, // HKA 2027 p.5 line 37 (N)
  { date: "2027-07-22", name: "Sarawak Independence Day", nameMs: "Hari Kemerdekaan Sarawak", state: "Sarawak" }, // HKA 2027 p.5 line 38 (N)
  { date: "2027-07-30", name: "Birthday of the Sultan of Pahang", nameMs: "Hari Keputeraan Sultan Pahang", state: "Pahang" }, // HKA 2027 p.5 line 39 (N)
  { date: "2027-08-24", name: "Birthday of the Governor of Melaka", nameMs: "Hari Jadi Yang di-Pertua Negeri Melaka", state: "Melaka" }, // HKA 2027 p.6 line 41 (N)
  { date: "2027-09-29", name: "Birthday of the Sultan of Kelantan", nameMs: "Hari Keputeraan Sultan Kelantan", state: "Kelantan" }, // HKA 2027 p.6 line 44 (N)
  { date: "2027-09-30", name: "Birthday of the Sultan of Kelantan", nameMs: "Hari Keputeraan Sultan Kelantan", state: "Kelantan" }, // HKA 2027 p.6 line 45 (N)
  { date: "2027-10-09", name: "Birthday of the Governor of Sarawak", nameMs: "Hari Jadi Yang di-Pertua Negeri Sarawak", state: "Sarawak" }, // HKA 2027 p.6 line 46 (N)
  { date: "2027-10-28", name: "Deepavali", nameMs: "Hari Deepavali", state: "Kuala Lumpur", verify: true }, // HKA 2027 p.6 line 47 (P)
  { date: "2027-10-28", name: "Deepavali", nameMs: "Hari Deepavali", state: "Labuan", verify: true }, // HKA 2027 p.6 line 47 (P)
  { date: "2027-10-28", name: "Deepavali", nameMs: "Hari Deepavali", state: "Putrajaya", verify: true }, // HKA 2027 p.6 line 47 (P)
  { date: "2027-10-28", name: "Deepavali", nameMs: "Hari Deepavali", state: "Johor", verify: true }, // HKA 2027 p.6 line 47 (P)
  { date: "2027-10-28", name: "Deepavali", nameMs: "Hari Deepavali", state: "Kedah", verify: true }, // HKA 2027 p.6 line 47 (P)
  { date: "2027-10-28", name: "Deepavali", nameMs: "Hari Deepavali", state: "Kelantan", verify: true }, // HKA 2027 p.6 line 47 (P)
  { date: "2027-10-28", name: "Deepavali", nameMs: "Hari Deepavali", state: "Melaka", verify: true }, // HKA 2027 p.6 line 47 (P)
  { date: "2027-10-28", name: "Deepavali", nameMs: "Hari Deepavali", state: "Negeri Sembilan", verify: true }, // HKA 2027 p.6 line 47 (P)
  { date: "2027-10-28", name: "Deepavali", nameMs: "Hari Deepavali", state: "Pahang", verify: true }, // HKA 2027 p.6 line 47 (P)
  { date: "2027-10-28", name: "Deepavali", nameMs: "Hari Deepavali", state: "Perak", verify: true }, // HKA 2027 p.6 line 47 (P)
  { date: "2027-10-28", name: "Deepavali", nameMs: "Hari Deepavali", state: "Perlis", verify: true }, // HKA 2027 p.6 line 47 (P)
  { date: "2027-10-28", name: "Deepavali", nameMs: "Hari Deepavali", state: "Pulau Pinang", verify: true }, // HKA 2027 p.6 line 47 (P)
  { date: "2027-10-28", name: "Deepavali", nameMs: "Hari Deepavali", state: "Sabah", verify: true }, // HKA 2027 p.6 line 47 (P)
  { date: "2027-10-28", name: "Deepavali", nameMs: "Hari Deepavali", state: "Selangor", verify: true }, // HKA 2027 p.6 line 47 (P)
  { date: "2027-10-28", name: "Deepavali", nameMs: "Hari Deepavali", state: "Terengganu", verify: true }, // HKA 2027 p.6 line 47 (P)
  { date: "2027-11-05", name: "Birthday of the Sultan of Perak", nameMs: "Hari Keputeraan Sultan Perak", state: "Perak" }, // HKA 2027 p.6 line 48 (N)
  { date: "2027-12-11", name: "Birthday of the Sultan of Selangor", nameMs: "Hari Keputeraan Sultan Selangor", state: "Selangor" }, // HKA 2027 p.6 line 49 (N)
  { date: "2027-12-24", name: "Christmas Eve", nameMs: "Christmas Eve", state: "Sabah" }, // HKA 2027 p.6 line 50 (N)
  { date: "2027-12-26", name: "Isra' and Mi'raj", nameMs: "Israk dan Mikraj", state: "Kedah" }, // HKA 2027 p.6 line 52 (N)
  { date: "2027-12-26", name: "Isra' and Mi'raj", nameMs: "Israk dan Mikraj", state: "Negeri Sembilan" }, // HKA 2027 p.6 line 52 (N)
  { date: "2027-12-26", name: "Isra' and Mi'raj", nameMs: "Israk dan Mikraj", state: "Perlis" }, // HKA 2027 p.6 line 52 (N)
  { date: "2027-12-26", name: "Isra' and Mi'raj", nameMs: "Israk dan Mikraj", state: "Terengganu" }, // HKA 2027 p.6 line 52 (N)
];

/** 0c726f32 — the published calendars this pack can load, by year: the Holidays screen's "Load Malaysia public
 *  holidays" and provisioning (seedReferenceDataMY) both read it. A year with no published table is absent. */
export const MY_HOLIDAY_CALENDARS: Readonly<Record<number, { national: readonly MyHoliday[]; state: readonly MyHoliday[] }>> = {
  2026: { national: MY_HOLIDAYS_2026, state: MY_STATE_HOLIDAYS_2026 },
  2027: { national: MY_HOLIDAYS_2027, state: MY_STATE_HOLIDAYS_2027 },
};

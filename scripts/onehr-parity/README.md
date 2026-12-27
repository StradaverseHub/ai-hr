# OneHR parity baseline (P1 slice 1)

Work per the ai-hr rewrite plan (16 Nov 2026) and its 7 Dec delta. Baseline: OneHR
`cc994df2` (D1, re-baselined 7 Dec 2026). Python standard library only; no real data.

The OneHR source these files were extracted from is a **scrubbed copy**: business names and figures tied to them are replaced
by invented ones at each commit before extraction. Commit ids are the original ones; the file and source hashes, segments and
expected values belong to the scrubbed copy. Point `ONEHR_REPO` at that copy: against an unscrubbed checkout the tests that
compare source text or hashes fail by design.

| File | What it is |
|---|---|
| `targets.json` | What is extracted: the 4 scorers, the 2 helpers they call, the 2 literal tables they read. |
| `parity_extract.py` | AST-only extractor. Reads the source text (`git show <sha>:app.py`, read-only), never imports or runs OneHR. Records name, file, line, signature, normalised-AST SHA256, source SHA256 and the segment. Refuses a target that reads anything outside the target set and a short builtin list. |
| `parity-manifest.json` | The extraction, with provenance: commit, file SHA256, extractor version, extracted at (MYT). |
| `parity_sandbox.py` | Runs the recorded segments one definition at a time in a namespace with restricted builtins, under an audit-hook guard that refuses sqlite3, file opens, sockets, subprocesses and new imports. |
| `cases.json` | Case INPUTS only, hand-written, each tagged with the guard it pins. |
| `derive.py` | Runs the cases through the sandbox and writes `fixtures/scorers-<sha>.json`. Also re-runs the 171 a644fd6 golden cases (`test/fixtures/onehr/source-golden.json`). Expected values are never hand-edited. |
| `tests/test_parity.py` | Manifest, extractor refusals, the database guard, exact re-derivation, hand-computed values and falsification. |

## Run

```bash
python3.11 scripts/onehr-parity/parity_extract.py --repo <leadership-360-staging> --sha cc994df2
python3.11 scripts/onehr-parity/derive.py
python3.11 -m unittest discover -s scripts/onehr-parity/tests -v
```

`test_manifest_matches_baseline_source` re-extracts from the OneHR checkout (`ONEHR_REPO`, default the sibling
`leadership-360-staging`) and is skipped only when that checkout is absent.

## Cases at cc994df2

| Scorer | Cases | Covers |
|---|---|---|
| `pm_rating_mechanism_a` | 36 | more / less, inclusive thresholds, floor at 1, loss-KPI (negative) thresholds, rubric 1-5 |
| `pm_pct_mechanism_b_base` | 28 | zero gate, multiples 0 / 100 / 200, clamp at 0, negative target -280 both directions |
| `pm_pct_mechanism_b_excellence` | 20 | zero gate, excellence cap, clamp at 0, negative target -280 both directions |
| `talent_category` | 19 | all 15 cells, missing or unknown axis |
| slice 2a (14 functions) | 171 | see "Slice 2a" below |

The 171 a644fd6 golden cases (156 scoring, 15 talent) all give the same result at `cc994df2`.

## Falsification

Each mutation is applied to a copy of the extracted segment; the committed fixture must fail on a case tagged with
that guard.

| Mutated | Guard | Cases failing |
|---|---|---|
| `pm_rating_mechanism_a` `rating = 1` -> `None` | floor-at-1 | 5 of 36 |
| `pm_rating_mechanism_a` `>=` -> `>` | inclusive-threshold | 11 of 36 |
| `pm_pct_mechanism_b_base` `<=` -> `<` | zero-gate | 1 of 28 |
| `pm_apply_multiple` clamp removed | clamp-at-0 | 2 of 28 |
| `pm_pct_b_transform` negative flip removed | negative-target | base 7 of 28, excellence 5 of 20 |
| `pm_pct_mechanism_b_excellence` clamp removed | clamp-at-0 | 3 of 20 |
| `pm_pct_mechanism_b_excellence` cap removed | excellence-cap | 5 of 20 |
| `talent_category` axes swapped | table | 15 of 19 |
| `TALENT_BOX_CATEGORIES` ME/High -> Super Star | table | 1 of 19 |

Not falsifiable by behaviour: `talent_category`'s missing-axis early return. The table lookup already returns None for
a missing or empty axis, so removing the guard changes nothing observable.

## TypeScript port

`packs/performance/onehr/source-scorers.ts` ports the four scorers (and the transform, multiplier and talent table)
argument for argument. `test/onehr-parity-cc994df2.test.ts` (vitest, no database) holds it to every fixture case
exactly, checks provenance, runs the same 10 mutants as TypeScript and requires each to be caught on a case tagged
with its guard, and records the native `scoreKPI` gap: it still follows a644fd6 and differs only on negative-target
and clamp-at-0 cases. Moving `scoreKPI` onto these rules is P2 step 5.

```bash
npx vitest run --config vitest.nodb.config.ts --project node test/onehr-parity-cc994df2.test.ts
```

## Drift (slice 3)

`drift.py` compares two OneHR commits for the targets, read-only (`git show`, never checkout) and non-blocking:

```bash
python3.11 scripts/onehr-parity/drift.py --repo <leadership-360-staging> --head <ship sha>            # base = manifest
python3.11 scripts/onehr-parity/drift.py --repo <...> --base <sha> --head <sha> --check               # exit 1 if undecided
```

It extracts each target on both sides (one at a time, so a target missing on one side is reported on its own), marks
it unchanged / changed / missing / added by normalised-AST hash, re-runs every case on both sides in the sandbox
(a helper gone on one side raises, never passes silently), and writes `fixtures/source-drift-<head>.json`. Every
target that is not unchanged needs a decision (`port`, `defer` or `reject`) with a reason; a re-run keeps the
decisions already filled. `tests/test_drift.py` and `test/onehr-parity-drift.test.ts` fail while any committed record
is undecided, and both falsify that guard.

Committed records:
- `source-drift-cc994df2.json`: 209efb7f -> cc994df2 (the D1 re-baseline). `pm_pct_mechanism_b_base` changed and
  `pm_apply_multiple` was added: a refactor (multiplier split out on 24 Nov) with all 103 cases equal on both sides.
  Both `port` under D1 (Chris 7 Dec: "Yes, re-baseline").
- `source-drift-c18c8cec.json`: cc994df2 -> c18c8cec (OneHR `main` on 7 Dec 16:12 MYT): no target changed.

Wiring `drift.py` into OneHR's ship queue and starting `the parity change list` wait on the parity change-list
rule (B5), which is Chris's.

## Slice 2a: scoring, bands, talent, career (7 Dec 2026)

14 more scorers at `cc994df2`, one helper (`_row_get`) and three constants (`PM_BAND_ORDER`, `PM_BAND_LABELS`,
`TC_LADDER_TOP`): `pm_score_kpi_line`, `pm_ladder_monotonic`, `pm_effective_value`, `pm_scale_error`,
`pm_band_distance`, `pm_curve_key_for_pct`, `calib_suggest`, `bu_blend_n`, `_band_five_from_form`, `potential_band`,
`_career_cap_grades`, `_jg_rank`, `tc_ladder_top`, `_pm_parse_idp_goals`. 171 new cases (274 in all), every one
guard-tagged; 25 Python mutations and 17 TypeScript mutants, each caught on its tagged case.

Extractor 1.1.0 adds, in `targets.json`:
- `modules`: `{module: [attributes]}`. A target may read only `module.<declared attribute>` (today `math.floor`,
  `math.isfinite`, `json.loads`); passing the module itself is refused. The sandbox binds a namespace holding exactly
  those attributes.
- `stubs`: app functions a target may name but never run (today `get_thresholds`, which reads the settings table). The
  sandbox binds a stub that raises; cases always pass `potential_band` its thresholds.
- nested `def`s bind their own name; `A, B = 1, 2` constants are recorded whole under each name.
- `IndexError` joins ALLOWED_BUILTINS (an exception class, reaches nothing).

The manifest records both under `declared`. TS port: `packs/performance/onehr/source-rules.ts`, held by
`test/onehr-parity-rules-cc994df2.test.ts`. Python semantics it reproduces: truthiness, `float()` (underscores, inf,
nan), `int()`, `round(v, 2)` (exact value, ties to even: `3.005` -> 3.00), slicing by code point. Known gap: a JSON
whole-number float (`10.0`) reads back in JS as `10`, so `clean()` would print `10` where Python prints `10.0`; no case
uses one.

Deferred out of 2a: `_tb_limits_parse` (reads `re`, `Decimal`, a computed constant `TB_RATIO_STATUS_KEYS` and four
helpers: its own piece) and `tb_limit_full_msg` (no such function in `app.py` at `cc994df2`). Both drift records were
re-run over all 26 targets: none of the 2a functions changed 209efb7f -> cc994df2 -> c18c8cec.

## Slice 2b: grounding, limits, email, export, guards (7 Dec 2026)

11 scorers at `cc994df2` (`_remark_grounding_error`, `_rewrite_grounding_error`, `_calib_remark_over`,
`email_wave_error`, `_email_wave_at`, `_xl_num`, `_rr_cell`, `_csv_cell`, `_ask_wants_result`, `proper_name`, and
`_stored_family` from `ai_draft.py`), 4 helpers (`_rg_norm`, `_rg_words`, `_rg_numbers`, `email_wave_minutes`) and 19
constants, among them `_RR_EXPORT_HEADER` (44 columns) and the pattern `_ASK_LEAK_RE`, which has cases of its own (a
case asks whether it finds a match). 152 new cases (426 in all); 27 Python mutations and 15 TypeScript mutants, each
caught on its tagged case.

Extractor 1.2.0:
- `fileOf` in `targets.json` puts a target in another file (`ai_draft.py`); the manifest records `file` per entry and
  `provenance.files` {file: SHA256} (`fileSha256` stays the default file's). `read_sources` reads each file with
  `git show`; drift takes {file: bytes}, or one local file holding every target.
- A constant may be `re.compile(<literal pattern>, <declared re flags>)`, `frozenset(...)` / `set` / `tuple` of
  literals, or `"words".split()`; nothing else is called. `re` is declared with `compile`, `search`, `findall`, `I`, `S`.
- `names`: a bare name imported from a pure module (`timedelta` -> `datetime.timedelta`). Case inputs may hold
  `{"$datetime": "..."}` (a naive UTC datetime).
- `format` and `next` join ALLOWED_BUILTINS. The sandbox's `__import__` hands back only the already-imported `time`
  (C `datetime.strftime` looks it up) and refuses every other name.

TS port: `packs/performance/onehr/source-guards.ts`, held by `test/onehr-parity-guards-cc994df2.test.ts`.
`_ASK_LEAK_RE`'s case-sensitive `(?-i:...)` groups are a second, case-sensitive regex. Known Python/JS differences
no case covers: Python's `\d`, `\b`, `\s` and `str.split()` are Unicode-aware (Arabic-Indic digits, `\x1c`-`\x1f`);
`re.I` folds the long s and Kelvin sign; `%.4f` rounds an exact tie to even where `toFixed` rounds up, and `toFixed`
turns 1e21 and over into an exponent.

Drift: both records cover all 60 targets. 209efb7f -> cc994df2: `PROPER_KEEP_UPPER` changed (QVB, QWB added), no case
changed, decided `port` under D1. cc994df2 -> c18c8cec: nothing changed, 426 cases equal.

## Slice 2c: the AI screening guards (7 Dec 2026)

3 scorers from `ai_draft.py` at `cc994df2`: `screen_message`, `screen_file_text`, `stored_text_refusal`; 2 helpers
(`_screen_variants`, `stored_text_hit`) and 16 constants (the five pattern lists, their compiled forms, `_REVIEW_SIGNAL_RE`,
`_INVISIBLE_RE`, `_SPACED_LETTERS_RE`, `_SQUASH_TOKENS`, `_LEET`, `_SCREEN_REQ`). 66 new cases (492 in all), each screened
copy pinned by its own tag; 20 Python mutations and 19 TypeScript mutants, each caught on its tagged case.

Extractor 1.3.0:
- `aliases` in `targets.json` ({`_re_screen`: `re`, `_b64`: `base64`}): a module-level `import re as _re_screen`. The
  alias is read only through the module's declared attributes; the sandbox binds the same restricted namespace.
- A target may `import X as Y` inside itself only when X is a declared module (`unicodedata`, `codecs`); `from ... import`
  and any other module are still refused. The sandbox's `__import__` hands back the restricted namespace, never the
  module. `encodings.rot_13` is loaded before the guard goes on (`codecs.decode` looks it up lazily).
- Constants may be `[re.compile(p_, <flags>) for p_ in A + B]` (one generator, no condition, the element exactly
  re.compile of the loop name) and `str.maketrans({literal})`. `Exception` joins ALLOWED_BUILTINS (an `except` clause).
- `re` now declares `sub`, `split`, `fullmatch`, `M` too; `base64.b64decode`, `unicodedata.normalize`, `codecs.decode`.

TS port: `packs/performance/onehr/source-screen.ts`, held by `test/onehr-parity-screen-cc994df2.test.ts`. The pattern text is
generated, never typed: `gen_screen_patterns.py` writes `source-screen-patterns.ts` from the sandboxed constants, and a
Python test fails when the committed file is stale. `pyRe` translates a Python pattern to a JavaScript RegExp with
Python's meaning: Unicode `\w` (`[\p{L}\p{N}_]`), `\b`, `\d` (`\p{Nd}`), Python's `\s` set (`\x1c`-`\x1f`, `\x85`, not
the BOM), `.` and multiline `^` / `$` keyed on `\n` only, `{,n}`; it throws on anything else (`(?P<`, inline flags).
`pyB64decode` follows CPython's non-strict binascii (skip non-alphabet characters, a completed pad ends the input, a
dangling character or missing pad is an error); UTF-8 is decoded strictly with the BOM kept. A one-off differential run of
1,500 generated strings (fragments, invisibles, line separators, leet, rot13, base64, CJK) agreed on all three guards.

Not falsifiable by behaviour (recorded, not tested): `screen_message`'s blank check (whitespace finds no pattern
anyway), and `screen_file_text`'s 80-character cut (the longest any file pattern can match, joined, is 74).
Known gaps no case covers: Python's `\w` is `str.isalnum()`, which `[\p{L}\p{N}_]` matches except for rare numeric
letters; NFKC and case mapping follow each runtime's Unicode version; JSON lone surrogates are not cased.

Drift: both records cover all 81 targets. 209efb7f -> cc994df2 and cc994df2 -> c18c8cec: the screening is unchanged,
492 cases equal.

## Next

P1 is complete (slices 1, 2a, 2b, 2c, 3). Still open from 2a, outside P1's ranked list: `_tb_limits_parse` (re, Decimal,
a generator-built constant, four helpers) and `tb_limit_full_msg` (not in `app.py` at `cc994df2`). P2 is the plan's next
phase, Foundations (the rewrite plan, about 5 weeks, 7.5 at x1.5): participation,
line-change and profile-change handlers, the scale check, per-cycle bands, remark and file limits, notification waves
and templates, and the interim admin-access mapping, built on these fixtures.

## Performance Core slice A (participation and seats)

Participation and the seat rules read OneHR's tables, so the sandboxed extractor does not fit them. `slice_a.py`
instead runs OneHR's REAL definitions at `cc994df2` (read with `git show`, never imported) on synthetic rows in an
in-memory SQLite, with named request-cache shims (listed in its docstring). For participation it runs both OneHR
answers, the SQL predicate `participant_sql` and its Python mirror `participation`, and refuses a case where they
disagree. Case dates are relative (`T` = the derive day, MYT), so the fixture holds on any day.

| File | What it is |
|---|---|
| `cases-slice-a.json` | 33 participation and 12 seat cases, hand-written inputs, each tagged with the guard it pins. |
| `fixtures/slice-a-cc994df2.json` | Derived results, provenance (line and source SHA256 of each of the 34 definitions + `build_assignments.is_grade_h`), and OneHR's Full / Basic / BG CEO user-role modules. |
| `tests/test_slice_a.py` | Exact re-derivation, the Python mirror on two other days, 15 source mutants each caught on its guard, and the oracle's own SQL-vs-Python refusal. |

```bash
python3.11 scripts/onehr-parity/slice_a.py [--check]
npx vitest run --config vitest.nodb.config.ts --project node test/onehr-core-slice-a.test.ts
```

TypeScript: `packs/performance/onehr/core-participation.ts`, `core-seats.ts`, `core-permissions.ts` (the pack-local
table; its ADR-0135 mapping is `CORE-ACCESS.md`). Not in app.py, so hand-written with its rule cited: leaving only on a
Terminate Reason (`hrMasterLeaving`, OneHR CLAUDE.md, Chris 2026-10-29).

Findings: OneHR's "confirmed" compares the confirmation date with TODAY (MYT), not `starts_on`; the cycle's
`confirm_cutoff` only steers the admin's add question. The TS takes an explicit `asOf`, so the tenant policy can pass
the cut-off or today.

## Performance Core slice B (the band reader, the KPI record, the history)

`slice_b.py` follows slice A's pattern: OneHR's REAL `released_final_band`, `final_result`, `pm_effective_band`,
`_rr_tier_bands`, `_late_pin_raw`, `talent_chain_pick`, `pot_default_band` and `_pm_bu_names_map` at `cc994df2` (18
definitions, 9 constants) run on synthetic rows in an in-memory SQLite, with named shims (listed in its docstring: the
LM's overall comes from P1's scorers, the Chairman tier is dark on production, `_late_pin_holds` is a case flag).

| File | What it is |
|---|---|
| `cases-slice-b.json` | 33 band, 7 chain, 3 potential-default and 7 BU-level-name cases, each tagged with the guard it pins. |
| `fixtures/slice-b-cc994df2.json` | Derived results and provenance (line and source SHA256 of every definition). |
| `tests/test_slice_b.py` | Exact re-derivation and 30 source mutants, each caught on its guard. |

```bash
python3.11 scripts/onehr-parity/slice_b.py [--check]
npx vitest run --config vitest.nodb.config.ts --project node test/onehr-core-slice-b.test.ts
```

TypeScript: `packs/performance/onehr/core-bands.ts` (the reader), `core-kpi-record.ts` (BU-level names by KPI NAME,
access through slice A's table, the super admin's correction with a reason and an audit row, the three formula-safe
downloads). The vitest transpiles the real source with one rule changed (33 mutants, plus the own-entry step on `performanceChain`) and requires a tagged case to fail.
Tables: `db/onehr-core-schema.ts`; their SQL with RLS and grants is the unapplied, unjournaled draft
`packs/performance/onehr/core-record.draft.sql`, allocated at the merge with Zen's modules.

Findings: a released result reads its PIN, not the live tiers (a move after release never changes it; `b-pin-first`);
a tier that LOCKED with no row for the person still counts as done for the stage words ("BU CEO locked — ...") while the
band falls through (`b-locked-no-row`); a late pin with an empty band is filled by the LM's band.

## Performance Core slice C (the three stand-ins, the read service, the downloads)

`slice_c.py` runs OneHR's REAL code for the three rules slice B's oracle shimmed (21 definitions, 8 constants at
`cc994df2`): the late-pin "still holds" check (`_late_pin_holds` over `_late_band_decided` and `_rr_tier_bands`'
provenance), the 360 side of the potential result (`effective_band`, `pot_band_places`, `final_result`'s potential
branch) and the Executive Chairman tier (`chair_on`, `_chair_tier_counts`, `_chair_locked_band`; `ONEHR_CHAIR` is set
per case and off otherwise, as on production). The one remaining shim on this path is `subject_band`: the 360's own
score is a later port, so its band and validity come from a `pot360` row (its late pin is OneHR's own `_late_pin_raw`).

| File | What it is |
|---|---|
| `cases_slice_c.py` | Writes `cases-slice-c.json`: 18 late-pin, 24 potential and 8 Chairman cases, each tagged with its guard. |
| `fixtures/slice-c-cc994df2.json` | Derived results and provenance. |
| `tests/test_slice_c.py` | Exact re-derivation and 37 source mutants, each caught on its guard; every tag is falsified. |

```bash
python3.11 scripts/onehr-parity/slice_c.py [--check]
npx vitest run --config vitest.nodb.config.ts --project node test/onehr-core-slice-c.test.ts test/onehr-core-slice-c-service.test.ts
```

TypeScript: `core-live-result.ts` (the three ports, and `liveSnapshots`, which builds every person's snapshots from ONE
batched read: `holds` is worked out, never a flag; `potLive` is computed); `core-bands.ts` now takes the chair tier
through `chairTierCounts` (any skipped tier but super hides it, as OneHR's `_chair_tier_counts`). The vitest runs 37
TypeScript mutants (28 on the ports, 9 on the reader) and requires a tagged case to fail for each.

Findings: a pin holds while ANY lock it was taken under stands with the SAME locked_at (a re-lock at a new time, or a
reset, lets it go; no record, or one that will not parse, keeps it); a BG CEO's lock may come from the unit's own lock,
a group's from the person's (their locked_at is what the pin compares); the super tier "locks" with an empty time; the
chair's lock counts only outside a Mid-Year. A potential band from a 360 below its threshold places nothing unless a
tier set one, and then the result says `score_valid: false`. A cycle marked "no potential" still reads the 360's band
and, oddly, can read as Final when a tier above locked (`c-pot-no-potential`); ported as is. The Chairman's tier is
hidden from any caller that skips a tier other than super (`c-chair-skip-hod`), which slice B's shim did not model.

Service: `core-read-service.ts` (My KPIs, My team, Leader, admin KPI list, three downloads) over the `CoreReadStore`
port; `core-read-store.ts` is its Postgres side (one `inArray` query a table; the people resolver comes with the HR
master at the merge). `test/onehr-core-slice-c-service.test.ts` holds the call count fixed from 2 to 300 people and
fails a per-person mutant.

## Mid-Year slice 13c-ii-b (people lists, the pick, back to moderation)
`slice_midyear_13c2b.py` execs OneHR's real function source at cc994df2 against an in-memory SQLite built from the live
`SCHEMA` text; `gen_cases_midyear_13c2b.py` writes 253 cases to `cases-midyear-13c2b.json` and
`fixtures/midyear-13c2b-cc994df2.json`. `tests/test_midyear_13c2b.py` holds 148 mutants (each must be caught by at least
one case) and 4 EQUIVALENT claims, each proven on a direct call with foreign keys off.

For the TypeScript port:
- **Non-finite numbers are tagged.** Python's `json` writes bare `NaN` / `Infinity`, which Node `JSON.parse` refuses. The
  files are strict JSON (`allow_nan=False`) and carry `{"$float": "NaN" | "Infinity" | "-Infinity" | "-0"}` wherever a
  value is one of those. Decode the tag before comparing; `test_no_bare_non_finite_numbers_in_the_files` fails a bare one.
- **The oracle uses the real `_eid_resolve`**, which strips its argument before `_eid_resolve_many` looks it up. A padded
  Employee ID resolves; a stand-in without the strip would not.
- **`_redo_withhold` is a shim, labelled "NOT THE REAL RULE"** in the oracle: the cases pin the closure's calls to it
  (`redo` in each expected block), never the withholding rule itself.
- A manager's `manager_id` is a real foreign key. The rollback cases are reached through a guest with a NULL
  `business_group`, the route the code really takes.

Mutants that cannot be caught here, and why (named so no port tries to add them): `users.job_grade` has INTEGER affinity,
so a digit text such as " 16 " is stored as the number 16 and never reaches `grade_num`'s text path ("H" and "GM" stay text and do reach it);
`_bu_kpi_back_to_moderation` calls `_reopen_pm_seed(db, tids)` with default arguments, so `_pm_nr_unlock`'s `approver_id`
and `lines_only` branches are dead in this closure; `_eid_resolve_many` uses `setdefault` over unique IDs, so "the main ID
wins" and "first row wins" change nothing.

## Mid-Year slice 13d (the KPI target import's views)
`slice_midyear_13d.py` execs OneHR's real function source at cc994df2: `_kti_view`, `_kti_load`, `_kti_changes_fp`, `_kti_choice`,
`_kti_choice_label`, `_kti_new_plan`, `_kti_undecided`, `_kti_routing`, `_kti_after`, plus `_imp_fp`, `_kti_target_sig`, `_kti_sig_id`,
`_kti_num` and the unit normaliser they read. The closure holds no SQL: the view is pure over (meta, check, classification, quality, matches).
`gen_cases_midyear_13d.py` writes 158 cases to `cases-midyear-13d.json` and `fixtures/midyear-13d-cc994df2.json`. `tests/test_midyear_13d.py`
holds 195 mutants, each killed by its NAMED case (4 of them only by a `direct: true` case: `DIRECT_ONLY`, each with its reason, equivalent on every real input)
and 4 EQUIVALENT claims, each with its proof in a comment. Not covered: `_kti_log_and_flash` (48504, a recorded shim in slice 8), the template, and the 2027 path
(`_kti27_view` and the `_kti27_*` family, 48696 onward; its own later slice). `_kti_post_step` and `_kti_old_approver_cols` are slice 8's.

Shims, labelled "not the real rule": `_imp_staged`, `_read_records`, `_kti_check`, `_kti_classify`, `_kti_quality`, `_kti_bu_matches`. They record
their arguments (`calls`, with `is`-identity booleans that prove each step gets the previous step's result) and return what the case scripts.

For the TypeScript port:
- **Case kinds:** `view`, `load`, `fp`, `label`, `choice`, `plan`, `undecided`, `routing`, `after`. A case result is `{result}` or `{error}` (the Python
  exception class: KeyError / TypeError on `direct: true` cases only), plus `calls`. `view` and `load` return `null` for an expired or foreign file.
- **`cls.current` is keyed by the subject's INTEGER id** (JSON writes the key as text; the oracle turns it back). Use a Map keyed by number.
- **The "seen" fingerprints are literals** the generator computed with OneHR's own `_kti_changes_fp` (SHA-1 of `json.dumps(sort_keys, ensure_ascii=False,
  default=str)`, first 16 hex, as 13b's `_imp_fp`). A view case only matches if the port hashes identically, tuples as lists.
- **`weights_off` and `total` use Python `round(x, 2)`: the double's exact value rounded correctly (exact ties to even; not a decimal half-even)**, then `abs(total - 100) > 0.005`; sums run in after-map order (current lines first).
- **Python quirks:** `by_field` sorts by count descending, stable (ties keep first-seen order); group and plan sorts lower-case unit and KPI, `None` is
  empty text; `fid` and `tid` are `d_` / `t_` + the first 10 hex of SHA-1 over the key's UTF-8; `split` sorts Employee IDs as text (code point order);
  `(x or "").lower()` on a non-ASCII name is Python's Unicode lower; `dict(it, ...)` copies, so the matches dict handed back as `bu` is never mutated.

## Year-End slice 1: the Talent Box move and the super admin's band remark

`yearend_1.py` runs OneHR's own `_talent_box_apply` (L108375), its writers, the Group People row rules, the leader
ability check and `_super_band_remark_gate` (L46267) at cc994df2 on synthetic rows. Rules of later slices are named
shims (listed in the script's docstring), each driven by the case's `stubs`.

| File | What it is |
|---|---|
| `cases_yearend_1.py` | Writes `cases-yearend-1.json`: 73 move, 29 gate and 47 pure cases, each tagged with its guard. |
| `fixtures/yearend-1-cc994df2.json` | Derived results and provenance. |
| `tests/test_yearend_1.py` | Exact re-derivation and 68 source mutants, each caught on its guard; every tag is falsified. |

```bash
python3 scripts/onehr-parity/yearend_1.py [--check]
npx vitest run --config vitest.nodb.config.ts --project node test/onehr-yearend-1.test.ts
```

TypeScript: `yearend-talent-move-model.ts`, `yearend-talent-move-service.ts`, `yearend-permissions.ts`. The vitest
holds all 149 cases and runs 66 TypeScript mutants, one per guard tag.

Finding: the paused WIP model mapped UA/BE x Low/Mid to "PIP"; OneHR's `TALENT_BOX_CATEGORIES` says "PIP/Improvement"
for all five PIP cells (fixed). A Python `str.split()` / `len()` is ported as whitespace split and code-point length.

## Year-End slice 2: BU calibration groups, the Group Chief / BG CEO split, the Group Chief (OneHR cc994df2)

Same oracle pattern as slice 1: `yearend_2.py` extracts OneHR's real definitions (group index, `hod_has_role`,
`cg_tbox_state` / `_cg_tbox_move`, `_bu_group_reset`, `group_lock_people`, the split, `super_required` over
`admin_pm_calibration_groups`, `_seat_scope_error`) and runs them on an in-memory SQLite with named shims; the fixture is derived, never edited.

| File | What it is |
|---|---|
| `yearend_2.py` | Oracle and fixture writer (`--check` re-derives and compares). |
| `cases_yearend_2.py`, `cases-yearend-2.json` | 142 synthetic cases, each tagged with the guards it exercises (161 tags). |
| `fixtures/yearend-2-cc994df2.json` | OneHR's answers. |
| `tests/test_yearend_2.py` | Exact re-derivation and source mutants, each caught on its guard; every tag is falsified. |

```bash
python3 scripts/onehr-parity/yearend_2.py [--check]
python3 -m unittest scripts/onehr-parity/tests/test_yearend_2.py   # about 4 minutes
npx vitest run --config vitest.nodb.config.ts --project node test/onehr-yearend-2.test.ts
```

TypeScript: `yearend-calibration-group-model.ts`, `yearend-calibration-group-service.ts`. The vitest replays all 142 cases,
then falsifies the TypeScript with AST-generated mutants (an `if` forced either way, an operator swapped, a `!` dropped, a
string or number changed) and requires every guard tag to be failed by some mutant. A mutant credits every tag of the case
it fails, so this is looser than the Python test's one-mutant-per-tag.

Oracle notes: the oracle's adjustment tables carry `DEFAULT CURRENT_TIMESTAMP` as OneHR's database does, so a new row's
`adjusted_at` is masked to `NOW`. The mode setting is written with Python's `json.dumps` spacing. `calib_unit_live` is
False (the Calibration BU is dark), as on 26 Nov. The `is_super` guard before `leader_ability_off` is redundant in OneHR
(`leader_can` lets any admin through) and is ported as-is, with no mutant.

## Year-End slice 2b
Batched reads for the Group Chief's one-by-one lock (`test/onehr-yearend-2-batch.test.ts`: same store calls for 2 and 50 people) and
hand-written TS mutants for every lock / reset / split guard tag (`HAND` in `test/onehr-yearend-2.test.ts`). The parity fixture is
unchanged; `cases_yearend_2.py` gained two tags. Still to port: the potential lock, unlock and the lock-people route (see YEAREND-ACCESS.md).

## Year-End slice 2c
`yearend_2c.py` runs OneHR's real `calibration_bugroup_lock` (L111820) against synthetic worlds (`cases_yearend_2c.py`, 34 cases) and writes
`fixtures/yearend-2c-cc994df2.json`; `test/onehr-yearend-2c.test.ts` holds the TS `groupLock` to it with 37 hand-written TS mutants.
Ported as-is: already-locked check before the BG close; tbox "save" after the curve gate; strict mode drops the override; only the pot window is checked.
Still to port: the unlock chain (bugrp), `_pm_calib_resolve`, `pm_calibration_group_lock_people`.

## Year-End slice 2c-2
`yearend_2c.py` now also runs OneHR's real unlock chain (`calibration_bugroup_unlock`, bugrp only; `cases_yearend_2c.py`, 71 unlock cases, 105 in
all) into the same fixture. `test/onehr-yearend-2c.test.ts` holds `unlockRoute` to it and runs one hand-written TS mutant per `ul-*` guard tag
(`HAND_UL`), each failing at least one case tagged with it. Not covered: `fresh` and a non-empty `r1_undo` (slice 4).

## Slice 2c-3
`yearend_2c3.py` runs OneHR's real `_pm_calib_resolve` (tier "group" and BU calibration group) and the `pm_calibration_group_lock_people` route
gates on synthetic in-memory SQLite worlds (`cases_yearend_2c3.py`, 91 cases: 49 resolve, 42 lock-people, all tagged) into
`fixtures/yearend-2c3-cc994df2.json`; `--check` re-derives it, `tests/test_yearend_2c3.py` runs the MUTANTS (each changes a tagged case).
`test/onehr-yearend-2c3.test.ts` holds `calibResolve` and `groupLockPeopleRoute` to the fixture (a BU group's scalar columns only: OneHR's
derived people and department maps and `split` are not ported) and runs hand-written TS mutants, each failing a case tagged with its guard.
`rs-post-only` and `rb-post-only` are equivalent mutants (no TS mutant). hod, plain buceo and bgceo arrive in slice 4.

## Slice 3a-i: Talent Box limit settings
`yearend_3a.py` runs 27 real OneHR defs (settings, parse, audit words, `talent_move_allowance`) over sqlite `app_settings` worlds
(`cases_yearend_3a.py`, 293 cases, all guard-tagged) into `fixtures/yearend-3a-cc994df2.json`; `--check` re-derives it.
`tests/test_yearend_3a.py` runs 198 Python MUTANTS (each changes a tagged case) plus 2 equivalent ones.
`test/onehr-yearend-3a.test.ts` holds the TS model and service to the fixture, proves one store read per reader, and runs hand-written TS mutants.
Equivalent TS mutants: `rn-row-len`, `rn-row-type`, `rs-scopes-read`, `sn-shape`. Enforcement is slice 3a-ii.

## Slice 3a-ii (Talent Box limits enforcement)

`yearend_3a2.py` runs the real OneHR defs (cc994df2) on synthetic stubs; `cases-yearend-3a2.json` holds 206 cases, `fixtures/yearend-3a2-cc994df2.json` the derived expected output (`--check`). `tests/test_yearend_3a2.py` mutates the Python defs; a mutant must change at least one case. Guards with no catching mutant are listed in `EQUIVALENT` / `PY_UNMUTATED` there, and as parity-only in `test/onehr-yearend-3a2.test.ts`.

## Slice 3b-1 (Talent Box Round 2 state and gates): oracle part

`yearend_3b1.py` runs 39 real OneHR defs (cc994df2: the round row's state, the unit group, labels, open-round reads, release hold,
move gate, BG CEO lock refusals, lock-by day, actor, Round 1 Group People move rules, the `_tb_r2_*` helpers) over sqlite worlds.
`cases-yearend-3b1.json` holds 336 cases (180 guard tags); `fixtures/yearend-3b1-cc994df2.json` the derived expected output (`--check`).
`tests/test_yearend_3b1.py` runs 219 Python MUTANTS (each must change a tagged case) plus 8 EQUIVALENT ones, each with its own proof.
Not run: `_tb_r2_curve_dict` / `_tb_r2_as_round1` (card builders, slice 3b-3), `_tb_round_seated`, the writers (3b-2).
The TS model, service and test (`yearend-tbox-round2-*.ts`, `test/onehr-yearend-3b1.test.ts`) are the TS part of 3b-1.
Part A is done: the test runs all 336 cases through a case-to-world adapter (a `MemoryRound2Store` from the world, a `Round2Env` from the
stubs) and matches the fixture; one fix was needed (`tbR2CellKey` prints a missing Potential as "None", as Python's `"%s"`, L105708).
Part B (TS mutants for the 180 guard tags, in the block marked MUTANTS in the test) is still to do. The move service's slice-1 hooks
(`roundMoveGate`, `r1GpTake`, `roundOpenNote`, and `roundRemark` through `round2RemarkReader`) are bound by `round2Hooks` in
`yearend-talent-move-service.ts`; slice 1's tests still inject their own stubs.

## Slice 3b-2 (Talent Box Round 2 writers): oracle part

`yearend_3b2.py` runs the real OneHR writers (cc994df2) `_tb_round_actual_save`, `_tb_round_open`, `_tb_round_remind`, `_tb_round_lock` and the
seat read `_tb_round_seated`, over the 3b-1 defs and worlds, plus the real `_super_band_remark`, `_pat_figure`, `pm_curve_key_for_pct`, `_late_utc`,
`_late_reason_error`, `_leader_log` and `_with_super_remark`. `cases-yearend-3b2.json` holds 212 cases (206 guard tags);
`fixtures/yearend-3b2-cc994df2.json` the derived output (`--check`). Each call's result is `{ret, hooks, tables}`: the return, every hook call in order
(args recorded), and the tables after the call (so a rollback shows as nothing written; `datetime('now')` columns print "set").
Hooks (stubbed, recorded): `patSave`, `tbRows`, `notify`, `writeSkips` (records whether the transaction was already committed), `windowState`,
`lateHeldRows`, `lateCheck`, `lateInsert`, `limitRefusal`, `lockUnitCore`. `leaderLog` is the real writer into `activity_log`.
`tests/test_yearend_3b2.py` runs 258 Python MUTANTS (each must change a case tagged with its guard) plus 11 EQUIVALENT ones, each with its proof.
Quirks kept as-is: `_tb_round_open`'s `.get(st, default)` is unreachable; a reminder writes nothing before `notify`, so its rollback cannot be seen; a label over
464 characters makes the late-pass reason too long and the open fails; a reminder with `queued=0` still stamps `reminded_at` but returns False;
open calls `writeSkips` after the commit; the whole-group path inserts lock rows for the other units and for "" when someone has no unit; a held
pass is only ever extended. The TS part is slice 3b-2 TS.

## Slice 3b-2 TS (Talent Box Round 2 writers)

`packs/performance/onehr/yearend-tbox-round2-write-service.ts` (+ `MemoryRound2WriteStore`) is held to `fixtures/yearend-3b2-cc994df2.json` by
`test/onehr-yearend-3b2.test.ts`: 212 of 212 cases match (part A, `a1787173e`; the Opus review fixes added 3 cases). Part B: about 230 hand-written TS source mutants (`loadAny` edits,
each `from` must match exactly once; helper-module tags via `over`) kill 205 of the 206 guard tags; 1 is EQUIVALENT with its proof: `rm-rows` (with
no rows, `roundState` is none, so the open check refuses with the same words). The memory store now returns row copies, as Python's does, so
`op-notify-fresh` is a killed mutant. 422 tests.

## Slice 3b-3 oracle (part 1 of 2)

`yearend_3b3.py` runs OneHR's real Talent Box Round 2 fit rule (`_tb_round_fit`, `_tb_round_fit_words`, the `_pm_calib_fit_moves` shim, which is not the real rule), Apply all (`_tb_round_fit_apply`, `_tb_fit_apply_core`), the Round 2 routes and `_tb_round_reply`, `_tb_round_form`, `_tb_r1_note` on synthetic sqlite worlds at cc994df2. `cases_yearend_3b3.py` writes `cases-yearend-3b3.json`; the fixture `fixtures/yearend-3b3-cc994df2.json` is derived by running, never hand-edited.

- Run: `python3 scripts/onehr-parity/yearend_3b3.py [--check]`; tests: `python3 -m unittest scripts/onehr-parity/tests/test_yearend_3b3.py` (about 165 s).
- 217 cases. The unittest holds every guard tag to a Python mutant (all caught) and 3 EQUIVALENT entries (whole fixture unchanged). Five tags are documentary (`DOCUMENTARY`): positive tags and the unit gates that live in 3b-2's `_tb_round_actor`.
- The read model is left for part 2.

## Slice 3b-3 oracle (part 2a: the Round 2 read model)

`yearend_3b3b.py` runs OneHR's real read-model defs at cc994df2 on synthetic sqlite worlds: `_tb_rounds_for_bg`, `_tb_round_open_pushed`, `_tb_round1_view`, `_tb_round_day`, `_tb_round_pushed`, `_tb_round_unit_view`, `_tb_round_bg_view`, `_tb_round_steps`, `_tb_round_perf_curve`, `_tb_round_pat_words`, `_tb_round_brief`, `_tb_round_say`, `_tb_r2_curve_dict`, `_tb_r2_as_round1`, with `_tb_initials`, `bgceo_box_sql` and the calibration gap helpers run as the real code. `cases_yearend_3b3b.py` writes `cases-yearend-3b3b.json`; the fixture `fixtures/yearend-3b3b-cc994df2.json` is derived by running, never hand-edited.

- Run: `python3.11 scripts/onehr-parity/yearend_3b3b.py [--check]`; tests: `python3.11 -m unittest scripts/onehr-parity/tests/test_yearend_3b3b.py` (about 290 s).
- 194 cases. 187 Python mutants (each must change a case carrying its guard tag), 20 EQUIVALENT entries each with its proof (whole fixture unchanged), 8 documentary tags (`DOCUMENTARY`: the line has no mutant that changes a result, or sits in Python itself).
- Shims (every call recorded): `calibration_population_sql`, `calib_tolerance`, `calib_tol_size`, the journey scope helpers, `leader_ability_off`, `url_for`, `request`; see the file header. Not here (part 2b): `_tb_round_decorate`, `_tb_admin_round`.

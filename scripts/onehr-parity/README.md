# OneHR parity fixtures

The TypeScript ports under `packs/performance/onehr` and `packs/strategy-scorecard/onehr` are held to what OneHR's own Python code
returns. This folder holds both halves of that comparison as JSON:

- `cases*.json`: the inputs. Every row is synthetic: people, units, business groups, KPIs and figures are invented.
- `fixtures/*.json`: what OneHR's own functions returned for those inputs at the commit named in the file (`cc994df2` for most).
- `parity-manifest.json`, `targets.json`: which definitions were compared, with the hash of each one's source.

`test/onehr-*.test.ts` replays every case through the TypeScript port. The files are generated and never hand-edited; the larger ones
hold one case per line so that a change shows as the cases it touches.

The Python side that runs OneHR and writes these files (`slice_*.py`, `cases_*.py`, `mutants_*.py`, `tests/test_*.py`, named in
comments here and there) needs the OneHR source, so it is kept with OneHR and not in this repository. A changed rule needs new
fixtures from there. The source hashes identify the exact code compared; nothing in this repository checks them against that code.

# diff-speed-01-run-20261126

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/somitowo007-cell/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/somitowo007-cell/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A make.fun bounty entry: a faster drop-in for makefun-diff 1.0.0. `solve.js` returns byte-identical patches (verified on the 4 practice cases and 3,000 fuzzed cases against the house reference) at ~2.3× the baseline's speed on the practice set (~540 ms vs ~1,250 ms per set). Lines are interned to integers; the Myers furthest-reaching search keeps a compact per-level trace and backtracks with the reference's exact tie-breaks (deletion preferred), so the script matches while the hot loop allocates almost nothing.

## Run it

```sh
node main.ts
```

Reads `/input/cases.json`, writes `/output/answers.json` (override with `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR`). Node standard library only.

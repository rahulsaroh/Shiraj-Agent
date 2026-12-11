# Performance Budgets & Bundle Reduction (R6)

Date: 2026-12-11. Budgets live in `scripts/perf/budgets.json` and are enforced by
`scripts/perf/check-bundle-budgets.ts` (`bun run perf:budgets`) in the
`perf-budgets` CI job (`.github/workflows/pr-checks.yml`). The 5,000-message
render budget is enforced by `tests/unit/perf/render5000Messages.dom.test.tsx`
in the unit-test CI job.

## Budgets

| Metric                              | Budget         | Enforcement                                   |
| ----------------------------------- | -------------- | --------------------------------------------- |
| Vendor JS (`vendor-*.js`)           | ≤ 4,800,000 B  | `perf:budgets` in CI                          |
| Main entry (largest `index-*.js`)   | ≤ 1,650,000 B  | `perf:budgets` in CI                          |
| Total renderer JS                   | ≤ 13,600,000 B | `perf:budgets` in CI                          |
| Startup median time-to-interactive  | ≤ 10,000 ms    | `bench:startup` report via `--startup-report` |
| Idle main-process RSS (median, 1 h) | ≤ 512 MiB      | `bench:startup --with-memory` report          |
| Idle renderer heap (median)         | ≤ 256 MiB      | `bench:startup --with-memory` report          |
| Render 5,000 chat messages (jsdom)  | ≤ 5,000 ms     | `render5000Messages.dom.test.tsx` in CI       |

## Bundle reduction (before → after)

Measurement: `bun run package` (electron-vite production build), raw asset bytes.

| Asset                   | Before (2026-12-11) | After        | Delta                   |
| ----------------------- | ------------------- | ------------ | ----------------------- |
| `vendor-*.js`           | 5,241,190 B         | 4,704,967 B  | **−536,223 B (−10.2%)** |
| main entry `index-*.js` | 1,643,770 B         | 1,609,630 B  | −34,140 B               |
| total renderer JS       | —                   | 13,342,249 B | within 13.6 MB budget   |

Change: `WavedromBlock` is now `React.lazy`-loaded in `CodeBlock.tsx` (Suspense
fallback renders raw source) and `/wavedrom/` was removed from the forced-vendor
`manualChunks` rule in `electron.vite.config.ts`. Wavedrom (~170 kB) now ships as
an on-demand `WavedromBlock-*.js` chunk loaded only when a message contains a
wavedrom/wavejson fence, instead of inflating the always-loaded vendor chunk.

Already lazy before R6 (verified in build output): `kokoro-js` + ONNX WASM
(21.6 MB `.wasm`, dynamic import in `KokoroTtsService`), monaco (not in vendor),
mermaid diagram chunks, sheet/cytoscape chunks.

Local render measurement: 5,000 messages rendered in 348 ms (jsdom, budget 5,000 ms).

## Notes

- Startup/idle-memory numbers are measured with `bun run bench:startup`
  (`--with-memory` samples RSS/heap over a 1-hour idle window). Review the
  generated JSON with `bun run perf:budgets -- --startup-report <file>`.
- Budgets are intentionally tight (~2% headroom over the R6 measurement). If a
  legitimate feature grows a chunk, update `budgets.json` together with a note
  here explaining why.

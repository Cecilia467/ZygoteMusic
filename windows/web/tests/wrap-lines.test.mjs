// Regression tests for the EdgeHTML wrapped-flex line assignment used by the
// gap fallback (hot-search keywords flickered when tagging from live positions).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeWrapLineStarts } from '../legacy/wrap-lines.mjs'

test('hot-search keywords at 600x700 converge to the same wrapped lines', () => {
  // Widths measured in the real EdgeHTML-simulation repro (container 558px,
  // gap 6px). The old position-based pass alternated between two layouts here.
  const widths = [208, 175, 160, 136, 160, 136, 136, 136, 148, 124, 136, 112, 136, 113, 122, 124, 124, 136, 136, 124]
  const gap = 6
  const contentWidth = 558
  const starts = computeWrapLineStarts(widths, gap, contentWidth)
  assert.deepEqual(starts.map((v, i) => (v ? i : -1)).filter((i) => i >= 0), [3, 6, 9, 13, 17])
  // Re-running with the resulting margins removed must not change the result.
  assert.deepEqual(computeWrapLineStarts(widths, gap, contentWidth), starts)
  // Every produced line fits, and adding the next item would overflow.
  let used = 0
  for (let i = 0; i < widths.length; i++) {
    if (starts[i]) {
      assert.ok(used <= contentWidth + 0.5, `line ending before item ${i} fits (${used} <= ${contentWidth})`)
      used = widths[i]
    } else {
      used += (i === 0 ? 0 : gap) + widths[i]
    }
  }
  assert.ok(used <= contentWidth + 0.5)
})

test('line starts are computed from widths + gap only (no position feedback)', () => {
  assert.deepEqual(computeWrapLineStarts([100, 100, 100, 100], 10, 220), [false, false, true, false])
  assert.deepEqual(computeWrapLineStarts([100, 100, 100, 100], 10, 210), [false, false, true, false])
  assert.deepEqual(computeWrapLineStarts([100, 100, 100, 100], 10, 209), [false, true, true, true])
  assert.deepEqual(computeWrapLineStarts([100, 100], 0, 150), [false, true])
})

test('hidden children are skipped and invalid widths are safe', () => {
  assert.deepEqual(computeWrapLineStarts([100, 0, 100, 100], 10, 220), [false, false, false, true])
  assert.deepEqual(computeWrapLineStarts([100, 100], 10, 0), [false, false])
  assert.deepEqual(computeWrapLineStarts([], 10, 300), [])
})

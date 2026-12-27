// Deterministic wrapped-flex line assignment for the EdgeHTML gap fallback.
//
// EdgeHTML has no flex `gap`, so the legacy stylesheet emulates a row gap with
// `margin-left` on every child except the first. A wrapped line's first child
// must lose that margin to align with the container edge. Tagging it from the
// rendered positions is unstable: removing the margin can make that item fit on
// the previous line, which un-tags it, which wraps it again (the hot-search
// keyword list visibly flickered). This greedy pass computes the same result
// from item widths + gap alone, so it always converges to one stable layout.
//
// `widths` are border-box widths of the children in DOM order (0/negative for
// hidden children, which are skipped). Returns a boolean per child: true when
// it is the first visible item of a wrapped line (the very first visible item
// is never marked because it has no leading margin).
export function computeWrapLineStarts(widths, gap, contentWidth, tolerance = 0.5) {
  const starts = new Array(widths.length).fill(false)
  if (!(contentWidth > 0)) return starts
  let used = 0
  let firstOnLine = true
  for (let i = 0; i < widths.length; i++) {
    const width = widths[i]
    if (!(width > 0)) continue
    if (firstOnLine) {
      starts[i] = i > 0
      used = width
      firstOnLine = false
    } else if (used + gap + width > contentWidth + tolerance) {
      starts[i] = true
      used = width
    } else {
      used += gap + width
    }
  }
  return starts
}

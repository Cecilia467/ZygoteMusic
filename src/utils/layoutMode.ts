/** Pure window-size → layout decisions (kept dependency-free for tests). */

export const isHorizontalMode = (width: number, height: number): boolean => {
  return width / height > 1.2
}

/**
 * Tablet / desktop layout: enough room for a permanent side navigation rail
 * and pinned sidebars (tag picker, playlist library) instead of phone-style
 * bottom tabs and overlay drawers.
 *
 * Covers landscape tablets / desktop windows (>= 720x520 and wider than tall)
 * and portrait tablets (>= 700 wide with plenty of height). Phones in either
 * orientation stay on the compact layout.
 */
export const isWideLayout = (width: number, height: number): boolean => {
  if (!(width > 0) || !(height > 0)) return false
  if (width >= 900 && height >= 520) return true
  if (width >= 720 && height >= 520 && width > height * 1.15) return true
  return width >= 700 && height >= 900
}

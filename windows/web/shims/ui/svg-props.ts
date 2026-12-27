// react-native-svg prop -> React DOM SVG prop translation (shared by
// react-native-svg.tsx). Kept in a .ts module without JSX/React runtime imports
// so it can be unit-tested directly with `node --test`.
//
// Audit S-26: testID / nativeID / accessible / accessibilityRole used to be
// listed in RN_ONLY_PROPS and filtered out BEFORE their translation branches,
// so SVG icons lost data-testid / id / role / aria-hidden. They are handled
// first now and only genuinely unsupported RN-only props are dropped.
import { rnStyleToCss } from './style.ts'

export type AnyProps = Record<string, any>

const RN_ONLY_PROPS = new Set([
  'accessibilityState',
  'accessibilityHint',
  'importantForAccessibility',
  'accessibilityElementsHidden',
  'accessibilityIgnoresInvertColors',
  'onPressIn',
  'onPressOut',
  'onLongPress',
  'delayLongPress',
  'hitSlop',
  'disabled',
  'focusable',
  'children',
])

const ATTR_ALIASES: Record<string, string> = {
  class: 'className',
  for: 'htmlFor',
  xlinkHref: 'xlinkHref',
  xmlnsXlink: 'xmlnsXlink',
  'xmlns:xlink': 'xmlnsXlink',
  'xlink:href': 'xlinkHref',
}

/**
 * Convert react-native-svg props into props accepted by React DOM SVG elements.
 * camelCase SVG attributes are already what React DOM expects, so the main work
 * is dropping RN-only props and translating events / a11y / test ids.
 */
export function toDomSvgProps(props: AnyProps): AnyProps {
  const out: AnyProps = {}
  for (const key of Object.keys(props)) {
    const value = props[key]
    if (value === undefined) continue
    // Handled before the RN-only filter (they used to be dead code: audit S-26).
    if (key === 'testID') {
      out['data-testid'] = value
      continue
    }
    if (key === 'nativeID') {
      out.id = value
      continue
    }
    if (key === 'accessible') {
      if (value === false) out['aria-hidden'] = 'true'
      continue
    }
    if (key === 'accessibilityRole') {
      if (value === 'image') out.role = 'img'
      else if (typeof value === 'string') out.role = value
      continue
    }
    if (RN_ONLY_PROPS.has(key)) continue
    if (key === 'style') {
      out.style = rnStyleToCss(value)
      continue
    }
    if (key === 'pointerEvents') {
      out.style = { ...(out.style ?? {}), pointerEvents: value }
      continue
    }
    if (key === 'onPress' || key === 'onClick') {
      out.onClick = value
      continue
    }
    if (key === 'accessibilityLabel') {
      out['aria-label'] = value
      continue
    }
    if (key === 'xlinkHref') {
      out['xlinkHref'] = value
      continue
    }
    if (key === 'href') {
      out.href = value
      continue
    }
    if (key === 'fill' || key === 'stroke') {
      out[key] = value
      continue
    }
    if (key === 'color') {
      // react-native-svg supports `color`; on the web the SVG `color` attribute
      // feeds `currentColor`.
      out.color = value
      continue
    }
    const alias = ATTR_ALIASES[key]
    out[alias ?? key] = value
  }
  return out
}

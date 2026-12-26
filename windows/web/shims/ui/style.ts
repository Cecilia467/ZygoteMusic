/**
 * Minimal React Native style -> DOM inline style conversion shared by the UI
 * shims (svg / slider / pager-view). Only what those components need, but
 * handles nested arrays, `flex`, percentage sizes and transforms so callers can
 * pass regular RN styles.
 *
 * EdgeHTML 15 notes: no `inset` shorthand, no `gap` for flexbox, no CSS custom
 * properties needed here. Flexbox is emitted with explicit flexGrow/Shrink/Basis
 * (unprefixed flexbox is supported by Edge 12+).
 */

import type * as React from 'react'

const UNITLESS = new Set([
  'flex', 'flexGrow', 'flexShrink', 'flexBasis', 'opacity', 'zIndex', 'fontWeight', 'lineHeight',
  'aspectRatio', 'order', 'elevation', 'scale', 'scaleX', 'scaleY', 'shadowOpacity', 'shadowRadius',
  'borderWidth', 'borderTopWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderRightWidth',
])

const PIXEL_PROPS = new Set([
  'width', 'height', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight',
  'top', 'right', 'bottom', 'left',
  'margin', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'marginHorizontal', 'marginVertical', 'marginStart', 'marginEnd',
  'padding', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'paddingHorizontal', 'paddingVertical', 'paddingStart', 'paddingEnd',
  'borderRadius', 'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomLeftRadius', 'borderBottomRightRadius',
  'borderTopWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderRightWidth',
  'fontSize', 'letterSpacing', 'rowGap', 'columnGap', 'gap',
])

export function flattenStyle(style: any): Record<string, any> {
  const out: Record<string, any> = {}
  const walk = (value: any) => {
    if (value == null || value === false) return
    if (Array.isArray(value)) {
      for (const item of value) walk(item)
      return
    }
    if (typeof value === 'object') {
      for (const key of Object.keys(value)) {
        if (value[key] !== undefined) out[key] = value[key]
      }
    }
  }
  walk(style)
  return out
}

function transformToCss(transform: any): string | undefined {
  if (!Array.isArray(transform)) return typeof transform === 'string' ? transform : undefined
  const parts: string[] = []
  for (const item of transform) {
    if (!item || typeof item !== 'object') continue
    for (const key of Object.keys(item)) {
      const value = item[key]
      if (typeof value !== 'number' && typeof value !== 'string') continue
      const px = (v: number | string) => (typeof v === 'number' ? `${v}px` : v)
      switch (key) {
        case 'translateX': parts.push(`translateX(${px(value)})`); break
        case 'translateY': parts.push(`translateY(${px(value)})`); break
        case 'translateZ': parts.push(`translateZ(${px(value)})`); break
        case 'scale': parts.push(`scale(${value})`); break
        case 'scaleX': parts.push(`scaleX(${value})`); break
        case 'scaleY': parts.push(`scaleY(${value})`); break
        case 'rotate': parts.push(`rotate(${value})`); break
        case 'rotateX': parts.push(`rotateX(${value})`); break
        case 'rotateY': parts.push(`rotateY(${value})`); break
        case 'rotateZ': parts.push(`rotateZ(${value})`); break
        case 'skewX': parts.push(`skewX(${value})`); break
        case 'skewY': parts.push(`skewY(${value})`); break
        case 'perspective': parts.push(`perspective(${px(value)})`); break
        case 'matrix': parts.push(`matrix(${Array.isArray(value) ? value.join(',') : value})`); break
        default: break
      }
    }
  }
  return parts.length ? parts.join(' ') : undefined
}

/**
 * Convert a React Native style (object or array) to a React DOM style object.
 */
export function rnStyleToCss(style: any): React.CSSProperties {
  const flat = flattenStyle(style)
  const out: Record<string, any> = {}
  for (const key of Object.keys(flat)) {
    const value = flat[key]
    if (value === undefined || value === null) continue
    switch (key) {
      case 'flex': {
        const n = Number(value)
        if (!Number.isFinite(n)) break
        if (n > 0) {
          out.flexGrow = n
          out.flexShrink = 1
          out.flexBasis = '0%'
        } else if (n === 0) {
          out.flexGrow = 0
          out.flexShrink = 0
          out.flexBasis = 'auto'
        } else {
          out.flexGrow = 0
          out.flexShrink = 1
          out.flexBasis = 'auto'
        }
        break
      }
      case 'transform': {
        const css = transformToCss(value)
        if (css) {
          out.transform = css
          out.WebkitTransform = css
        }
        break
      }
      case 'marginHorizontal': out.marginLeft = px(value); out.marginRight = px(value); break
      case 'marginVertical': out.marginTop = px(value); out.marginBottom = px(value); break
      case 'paddingHorizontal': out.paddingLeft = px(value); out.paddingRight = px(value); break
      case 'paddingVertical': out.paddingTop = px(value); out.paddingBottom = px(value); break
      case 'marginStart': out.marginLeft = px(value); break
      case 'marginEnd': out.marginRight = px(value); break
      case 'paddingStart': out.paddingLeft = px(value); break
      case 'paddingEnd': out.paddingRight = px(value); break
      case 'gap': out.gap = px(value); break
      case 'rowGap': out.rowGap = px(value); break
      case 'columnGap': out.columnGap = px(value); break
      case 'shadowColor':
      case 'shadowOffset':
      case 'shadowOpacity':
      case 'shadowRadius':
      case 'textShadowColor':
      case 'textShadowOffset':
      case 'textShadowRadius':
      case 'elevation':
      case 'textAlignVertical':
      case 'includeFontPadding':
      case 'fontVariant':
      case 'writingDirection':
      case 'resizeMode':
      case 'tintColor':
      case 'overlayColor':
      case 'underlayColor':
        break
      default: {
        if (typeof value === 'number') {
          if (UNITLESS.has(key)) out[key] = value
          else if (PIXEL_PROPS.has(key)) out[key] = `${value}px`
          else out[key] = value
        } else {
          out[key] = value
        }
      }
    }
  }
  return out as React.CSSProperties
}

function px(value: any): string | number {
  if (typeof value === 'number') return `${value}px`
  return value
}

/** Merge RN styles into a single CSS object: `mergeCss(base, styleOverride)`. */
export function mergeCss(base: React.CSSProperties, style: any): React.CSSProperties {
  return { ...base, ...rnStyleToCss(style) }
}

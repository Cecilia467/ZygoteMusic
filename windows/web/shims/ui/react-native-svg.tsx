/**
 * `react-native-svg` alias target for the web port.
 *
 * lucide-react-native v1.89 does `import * as NativeSvg from 'react-native-svg'`
 * and renders `<NativeSvg.Svg>` + `<NativeSvg.Path|Circle|Rect|Line|Ellipse|Polyline>`
 * elements. This shim renders real SVG DOM nodes with React, so lucide icons
 * work unchanged (and the alias also covers any direct react-native-svg use).
 *
 * The icon nodes only use path / circle / rect / line / ellipse / polyline, but
 * the usual primitives and containers are exported for completeness.
 *
 * EdgeHTML 15 renders inline SVG 1.1 fine. React DOM maps camelCase SVG props
 * (strokeWidth, strokeLinecap, fillRule, ...) to the correct attributes.
 */

import * as React from 'react'
import { rnStyleToCss } from './style'
// Prop translation lives in ./svg-props.ts (no JSX / React runtime imports) so
// it can be unit-tested directly with `node --test` (audit S-26).
import { toDomSvgProps, type AnyProps } from './svg-props.ts'

function makeSvgComponent(tag: string, displayName: string) {
  const Component = React.forwardRef<any, AnyProps>(function SvgShim(props, ref) {
    const domProps = toDomSvgProps(props)
    return React.createElement(tag, { ...domProps, ref }, props.children)
  })
  Component.displayName = displayName
  return Component
}

export interface SvgProps extends AnyProps {
  width?: number | string
  height?: number | string
  viewBox?: string
  color?: string
  fill?: string
  stroke?: string
  strokeWidth?: number | string
}

/**
 * Root <svg>. Defaults mirror react-native-svg (fill none / stroke currentColor
 * are only applied by lucide itself, so do not force them here).
 */
export const Svg = React.forwardRef<SVGSVGElement, SvgProps>(function Svg(props, ref) {
  const { children, ...rest } = props
  const domProps = toDomSvgProps(rest)
  return React.createElement(
    'svg',
    {
      xmlns: 'http://www.w3.org/2000/svg',
      ...domProps,
      ref,
    },
    children,
  )
})
Svg.displayName = 'Svg'

export const G = makeSvgComponent('g', 'G')
export const Path = makeSvgComponent('path', 'Path')
export const Circle = makeSvgComponent('circle', 'Circle')
export const Rect = makeSvgComponent('rect', 'Rect')
export const Line = makeSvgComponent('line', 'Line')
export const Ellipse = makeSvgComponent('ellipse', 'Ellipse')
export const Polyline = makeSvgComponent('polyline', 'Polyline')
export const Polygon = makeSvgComponent('polygon', 'Polygon')
export const Defs = makeSvgComponent('defs', 'Defs')
export const LinearGradient = makeSvgComponent('linearGradient', 'LinearGradient')
export const RadialGradient = makeSvgComponent('radialGradient', 'RadialGradient')
export const Stop = makeSvgComponent('stop', 'Stop')
export const ClipPath = makeSvgComponent('clipPath', 'ClipPath')
export const Mask = makeSvgComponent('mask', 'Mask')
export const Use = makeSvgComponent('use', 'Use')
export const Symbol = makeSvgComponent('symbol', 'Symbol')
export const Text = makeSvgComponent('text', 'Text')
export const TSpan = makeSvgComponent('tspan', 'TSpan')
export const Image = makeSvgComponent('image', 'Image')
export const Pattern = makeSvgComponent('pattern', 'Pattern')
export const Marker = makeSvgComponent('marker', 'Marker')
export const Filter = makeSvgComponent('filter', 'Filter')
export const ForeignObject = makeSvgComponent('foreignObject', 'ForeignObject')

/** react-native-svg's `SvgUri`/`SvgXml` are not used by the app; provide simple fallbacks. */
export const SvgXml = (props: { xml?: string, width?: any, height?: any, style?: any, [key: string]: any }) => {
  const { xml, width, height, style, ...rest } = props
  const __html = xml ?? ''
  return React.createElement('span', {
    ...rest,
    style: { display: 'inline-flex', width, height, ...rnStyleToCss(style) },
    dangerouslySetInnerHTML: { __html },
  })
}

export default Svg

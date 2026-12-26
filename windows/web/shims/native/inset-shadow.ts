// Web/UWP placeholder for react-native-inset-shadow. The app only imports this
// package in commented-out code; export a pass-through component so any future
// import does not crash the bundle.
import * as React from 'react'

export interface InsetShadowProps {
  children?: React.ReactNode
  [key: string]: any
}

const InsetShadow = ({ children, style, ...rest }: InsetShadowProps) =>
  React.createElement('div', { style, ...rest }, children)

export default InsetShadow

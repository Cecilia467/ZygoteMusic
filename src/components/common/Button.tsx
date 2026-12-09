import { forwardRef, useImperativeHandle, useMemo, useRef, type ComponentRef } from 'react'
import type { Pressable, PressableProps, ViewProps } from 'react-native'

import { Button as UniwindButton } from '@/components/ui/button'
import { cn } from '@/components/ui/utils'
import { useTheme } from '@/store/theme/hook'

export interface BtnProps extends PressableProps {
  ripple?: PressableProps['android_ripple']
  style?: ViewProps['style']
  onChangeText?: (value: string) => void
  onClearText?: () => void
  children: React.ReactNode
}

export interface BtnType {
  measure: (callback: (x: number, y: number, width: number, height: number, pageX: number, pageY: number) => void) => void
}

export default forwardRef<BtnType, BtnProps>(({ ripple: propsRipple = {}, disabled, children, className, style, ...props }, ref) => {
  const theme = useTheme()
  const btnRef = useRef<ComponentRef<typeof Pressable>>(null)
  const ripple = useMemo(() => ({
    color: theme['c-primary-light-200-alpha-700'],
    ...propsRipple,
  }), [theme, propsRipple])

  useImperativeHandle(ref, () => ({
    measure(callback) {
      btnRef.current?.measure(callback)
    },
  }))

  return (
    <UniwindButton
      variant={null}
      size={null}
      className={cn('flex-col items-stretch justify-start gap-0 rounded-none', className)}
      android_ripple={ripple}
      disabled={disabled}
      style={[{ opacity: disabled ? 0.3 : 1 }, style]}
      {...props}
      ref={btnRef}
    >
      {children}
    </UniwindButton>
  )
})

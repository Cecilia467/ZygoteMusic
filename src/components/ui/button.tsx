import { cva, type VariantProps } from 'class-variance-authority'
import { Pressable } from 'react-native'
import { Text, TextColorContext, TextContext } from './text'
import { cn } from './utils'
import { useTheme } from '@/store/theme/hook'

const buttonVariants = cva('group shrink-0', {
  variants: {
    variant: {
      default: '',
      play: '',
      outline: '',
      secondary: '',
      ghost: '',
      // Unframed content inside an existing control, e.g. the hit area of a list row.
      plain: '',
    },
    size: {
      default: 'h-10 px-4 py-2 sm:h-9',
      sm: 'h-9 gap-1.5 px-3 sm:h-8',
      lg: 'h-11 px-6 sm:h-10',
      icon: 'size-10',
      compact: 'min-h-8 px-2.5 py-1.5',
      auto: 'min-h-10 max-w-full shrink px-3 py-2',
    },
  },
})

export type ButtonRef = React.ComponentRef<typeof Pressable>
export type ButtonProps = React.ComponentPropsWithRef<typeof Pressable> & VariantProps<typeof buttonVariants>

export function Button({ variant = 'default', size = variant === 'plain' ? null : 'default', className, style, children, ...props }: ButtonProps) {
  const plain = variant === 'plain'
  const theme = useTheme()
  const disabled = props.disabled === true
  const stringLabel = typeof children === 'string' || typeof children === 'number'
  const usesStateLayer = theme['c-state-press'] !== 'transparent'
  // Material themes express disabled states through dedicated colours, so
  // `o-button-disabled` is 1 there. Plain buttons do not use those colours
  // (their content is arbitrary), so they still need a visible opacity.
  const disabledOpacity = theme['o-button-disabled'] < 1 ? theme['o-button-disabled'] : 0.45
  const useDisabledOpacity = disabled && (plain || theme['o-button-disabled'] < 1)

  const colors = (() => {
    if (variant === 'default') {
      return disabled && !useDisabledOpacity
        ? { bg: theme['c-button-filled-disabled-bg'], fg: theme['c-button-filled-disabled-fg'], border: theme['c-button-filled-disabled-border'], borderWidth: theme['b-button-border'] }
        : { bg: theme['c-button-filled-bg'], fg: theme['c-button-filled-fg'], border: theme['c-button-filled-border'], borderWidth: theme['b-button-border'] }
    }
    if (variant === 'play') {
      const border = theme['c-play-bg'] === 'transparent' ? theme['c-primary-border'] : 'transparent'
      return { bg: theme['c-play-bg'], fg: theme['c-play-fg'], border, borderWidth: border === 'transparent' ? 0 : 1 }
    }
    if (variant === 'secondary') {
      return disabled && !useDisabledOpacity
        ? { bg: theme['c-button-disabled-bg'], fg: theme['c-button-disabled-fg'], border: theme['c-button-disabled-border'], borderWidth: theme['b-button-border'] }
        : { bg: theme['c-button-tonal-bg'], fg: theme['c-button-tonal-fg'], border: theme['c-button-tonal-border'], borderWidth: theme['b-button-border'] }
    }
    if (variant === 'outline') {
      if (disabled && !useDisabledOpacity) {
        const bg = theme['c-button-outlined-bg'] === 'transparent' ? 'transparent' : theme['c-button-disabled-bg']
        return { bg, fg: theme['c-button-disabled-fg'], border: theme['c-button-disabled-border'], borderWidth: 1 }
      }
      return { bg: theme['c-button-outlined-bg'], fg: theme['c-button-outlined-fg'], border: theme['c-button-outlined-border'], borderWidth: 1 }
    }
    if (variant === 'ghost') {
      return {
        bg: 'transparent',
        fg: disabled && !useDisabledOpacity ? theme['c-button-disabled-fg'] : theme['c-button-text-fg'],
        border: 'transparent',
        borderWidth: 0,
      }
    }
    return { bg: 'transparent', fg: theme['c-font'], border: 'transparent', borderWidth: 0 }
  })()

  const textContext = plain
    ? 'body'
    : variant === 'default' || variant === 'play'
      ? 'primary'
      : variant === 'ghost' && stringLabel
        ? 'accent'
        : 'button'
  // Filled/tonal/outlined buttons carry their variant foreground to both label and icons.
  // Ghost text uses the accent context only for plain strings; custom children keep their own colour.
  const textColor = variant === 'ghost'
    ? (disabled && !useDisabledOpacity ? colors.fg : null)
    : variant === 'plain'
      ? null
      : colors.fg
  const ripple = !plain && usesStateLayer
    ? { color: theme['c-state-press'], borderless: false }
    : undefined

  return (
    <TextContext.Provider value={textContext}>
      <TextColorContext.Provider value={textColor}>
        <Pressable
          accessibilityRole="button"
          android_ripple={ripple}
          {...props}
          className={cn(
            !plain && 'flex-row items-center justify-center gap-2',
            buttonVariants({ variant, size }),
            className,
          )}
          style={state => [
            {
              backgroundColor: colors.bg,
              borderColor: colors.border,
              borderWidth: colors.borderWidth,
              borderRadius: plain ? undefined : variant === 'play' ? theme['r-play'] : theme['r-control'],
            },
            typeof style === 'function' ? style(state) : style,
            disabled && useDisabledOpacity ? { opacity: disabledOpacity } : {},
            !disabled && state.pressed && !usesStateLayer ? { opacity: 0.72 } : {},
            !disabled && state.pressed && usesStateLayer && theme['o-press-scale'] !== 1
              ? { transform: [{ scale: theme['o-press-scale'] }] }
              : {},
          ]}
        >
          {stringLabel
            ? <Text size={theme['s-button']} className="shrink text-center">{children}</Text>
            : children}
        </Pressable>
      </TextColorContext.Provider>
    </TextContext.Provider>
  )
}

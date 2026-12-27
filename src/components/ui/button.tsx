import { cva, type VariantProps } from 'class-variance-authority'
import { Pressable } from 'react-native'
import { Text, TextContext } from './text'
import { cn } from './utils'
import { useTheme } from '@/store/theme/hook'

const buttonVariants = cva('group shrink-0', {
  variants: {
    variant: {
      default: 'border border-primary-line bg-primary',
      outline: 'border border-border bg-panel',
      secondary: 'border border-secondary-line bg-secondary',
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
  return (
    <TextContext.Provider value={plain ? 'body' : variant === 'default' ? 'primary' : 'button'}>
      <Pressable
        accessibilityRole="button"
        {...props}
        className={cn(
          !plain && 'flex-row items-center justify-center gap-2',
          buttonVariants({ variant, size }),
          className,
        )}
        style={state => [
          { borderRadius: plain ? undefined : theme['r-control'] },
          typeof style === 'function' ? style(state) : style,
          props.disabled ? { opacity: 0.45 } : state.pressed && { opacity: 0.72 },
        ]}
      >
        {typeof children === 'string' || typeof children === 'number'
          ? <Text className="shrink text-center">{children}</Text>
          : children}
      </Pressable>
    </TextContext.Provider>
  )
}

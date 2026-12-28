import { cn } from '@/components/ui/utils'
import { Slot } from '@rn-primitives/slot'
import { cva, type VariantProps } from 'class-variance-authority'
import * as React from 'react'
import { Animated, Platform, Text as RNText, type ColorValue, type Role, type TextStyle } from 'react-native'
import { useFontFamily } from '@/theme/fontFamily'
import { setSpText } from '@/utils/pixelRatio'
import { useTheme } from '@/store/theme/hook'

const textVariants = cva(
  cn(
    'text-foreground text-sm',
    Platform.select({
      web: 'select-text',
    }),
  ),
  {
    variants: {
      variant: {
        default: '',
        h1: cn(
          'text-center text-4xl font-extrabold tracking-tight',
          Platform.select({ web: 'scroll-m-20 text-balance' }),
        ),
        h2: cn(
          'border-border border-b pb-2 text-3xl font-semibold tracking-tight',
          Platform.select({ web: 'scroll-m-20 first:mt-0' }),
        ),
        h3: cn('text-2xl font-semibold tracking-tight', Platform.select({ web: 'scroll-m-20' })),
        h4: cn('text-xl font-semibold tracking-tight', Platform.select({ web: 'scroll-m-20' })),
        p: 'mt-3 leading-7 sm:mt-6',
        blockquote: 'mt-4 border-l-2 pl-3 italic sm:mt-6 sm:pl-6',
        code: cn(
          'bg-muted relative rounded-none px-[0.3rem] py-[0.2rem] font-mono text-sm font-semibold',
        ),
        lead: 'text-muted-foreground text-xl',
        large: 'text-lg font-semibold',
        small: 'text-sm font-medium leading-none',
        muted: 'text-muted-foreground text-sm',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
)

type TextVariantProps = VariantProps<typeof textVariants>

type TextVariant = NonNullable<TextVariantProps['variant']>

const ROLE: Partial<Record<TextVariant, Role>> = {
  h1: 'heading',
  h2: 'heading',
  h3: 'heading',
  h4: 'heading',
  blockquote: Platform.select({ web: 'blockquote' as Role }),
  code: Platform.select({ web: 'code' as Role }),
}

export const TextContext = React.createContext<'body' | 'button' | 'primary' | 'accent'>('body')
/** Button/Icon buttons pass their resolved variant foreground down to text and icons. */
export const TextColorContext = React.createContext<ColorValue | null>(null)

export type TextProps = React.ComponentPropsWithRef<typeof RNText> & TextVariantProps & {
  asChild?: boolean
  size?: number
  color?: ColorValue
}

function Text({
  className,
  size,
  color,
  style,
  asChild = false,
  variant = 'default',
  ...props
}: TextProps) {
  const context = React.useContext(TextContext)
  const contextColor = React.useContext(TextColorContext)
  const theme = useTheme()
  const fontFamily = useFontFamily()
  const Component = asChild ? Slot : RNText
  const isButtonLabel = context === 'button' || context === 'primary' || context === 'accent'
  const hasExplicitWeight = /\bfont-(?:normal|medium|semibold|bold|extrabold)\b/.test(className ?? '')
  return (
    <Component
      className={cn(
        textVariants({ variant }),
        size != null && 'leading-[normal]',
        context === 'primary' && 'text-primary-foreground',
        context === 'accent' && 'text-accent',
        className,
      )}
      style={[
        {
          fontFamily,
          ...(isButtonLabel && !hasExplicitWeight ? { fontWeight: String(theme['w-button']) as TextStyle['fontWeight'] } : {}),
          ...(size != null && { fontSize: setSpText(size) }),
          ...(contextColor != null && { color: contextColor }),
          ...(color != null && { color }),
        },
        style,
      ]}
      // 字号由应用统一按 dp 计算，避免系统字体缩放与页面尺寸、应用内字号设置相互干扰
      allowFontScaling={false}
      role={variant ? ROLE[variant] : undefined}
      {...props}
    />
  )
}

export { Text }
export const AnimatedText = Animated.createAnimatedComponent(Text)

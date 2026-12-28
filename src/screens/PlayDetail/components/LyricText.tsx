import { type ComponentProps } from 'react'
import { Text } from '@/components/ui/text'
import { useTheme } from '@/store/theme/hook'

interface Props extends ComponentProps<typeof Text> {
  size: number
  opacity: number
}

/** Lyric emphasis is immediate; scrolling supplies optional motion. */
export default function LyricText({ size, opacity, style, ...props }: Props) {
  const theme = useTheme()
  return <Text {...props} size={size} style={[{ opacity, fontWeight: String(theme['w-lyric']) as any }, style]} />
}

import { type ComponentProps } from 'react'
import { Text } from '@/components/ui/text'

interface Props extends ComponentProps<typeof Text> {
  size: number
  opacity: number
}

/** Lyric emphasis is immediate; scrolling supplies optional motion. */
export default function LyricText({ size, opacity, style, ...props }: Props) {
  return <Text {...props} size={size} style={[{ opacity, fontWeight: '500' }, style]} />
}

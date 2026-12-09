import { type ComponentProps } from 'react'
import { Text } from '@/components/ui/text'
import { setSpText } from '@/utils/pixelRatio'

interface Props extends ComponentProps<typeof Text> {
  size: number
  color: string
  opacity: number
}

/** Lyric emphasis is immediate; scrolling supplies optional motion. */
export default function LyricText({ size, color, opacity, style, ...props }: Props) {
  return <Text {...props} style={[{ fontSize: setSpText(size), color, opacity, fontWeight: '500' }, style]} />
}

import { memo } from 'react'

import { Badge as UniwindBadge } from '@/components/ui/badge'
import { useTheme } from '@/store/theme/hook'
import Text from './Text'

export type BadgeType = 'normal' | 'secondary' | 'tertiary'

const badgeColorTokens = {
  normal: 'c-badge-primary',
  secondary: 'c-badge-secondary',
  tertiary: 'c-badge-tertiary',
} as const

export default memo(({ type = 'normal', children }: {
  type?: BadgeType
  children: string
}) => {
  const theme = useTheme()

  return (
    <UniwindBadge variant={null} className="mr-[5px] self-center overflow-visible rounded-none border-0 p-0">
      <Text size={9} color={theme[badgeColorTokens[type]]} style={{ fontWeight: '400' }}>
        {children}
      </Text>
    </UniwindBadge>
  )
})

import { memo, type ReactNode } from 'react'

import { Button, type ButtonProps } from '@/components/ui/button'
import { Text } from '@/components/ui/text'

type SettingsButtonProps = Omit<ButtonProps, 'children' | 'size'> & { children: ReactNode }

export default memo(({ children, ...props }: SettingsButtonProps) => (
  <Button {...props} className="h-auto min-h-10 max-w-full shrink rounded-none px-3 py-2 shadow-none">
    <Text className="shrink text-center">{children}</Text>
  </Button>
))

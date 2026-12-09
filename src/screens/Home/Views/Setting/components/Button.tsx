import { memo } from 'react'

import ButtonPrimary, { type ButtonProps } from '@/components/common/ButtonPrimary'

export default memo((props: ButtonProps) => <ButtonPrimary {...props} />)

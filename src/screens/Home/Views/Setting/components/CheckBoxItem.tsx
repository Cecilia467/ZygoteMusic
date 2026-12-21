import { memo } from 'react'
import { CheckBox, type CheckBoxProps } from '@/components/ui/checkbox'
import { Row } from '@/components/ui/row'

export default memo((props: CheckBoxProps) => (
  <Row className="justify-center py-2.5">
    <CheckBox {...props} />
  </Row>
))

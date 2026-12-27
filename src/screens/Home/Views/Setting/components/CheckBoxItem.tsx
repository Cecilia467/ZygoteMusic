import { memo } from 'react'
import { CheckBox, type CheckBoxProps } from '@/components/ui/checkbox'
import { Row } from '@/components/ui/row'

/** A standalone on/off setting: it owns a closing divider like any other single setting row. */
export default memo((props: CheckBoxProps) => (
  <Row className="justify-center py-2.5">
    <CheckBox {...props} fullWidth />
  </Row>
))

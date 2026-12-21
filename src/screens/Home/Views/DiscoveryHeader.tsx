import { type ReactNode } from 'react'
import { Row } from '@/components/ui/row'

export default function DiscoveryHeader({ children }: { children: ReactNode }) {
  return (
    <Row className="z-10 min-h-[38px] shrink-0 flex-row bg-panel">
      {children}
    </Row>
  )
}

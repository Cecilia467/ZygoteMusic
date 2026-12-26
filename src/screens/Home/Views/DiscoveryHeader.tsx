import { type ReactNode } from 'react'
import { SecondaryHeader } from '@/components/common/SecondaryHeader'

export default function DiscoveryHeader({ children }: { children: ReactNode }) {
  return (
    <SecondaryHeader className="z-10">
      {children}
    </SecondaryHeader>
  )
}

import { Card, CardContent } from '@/components/ui/card'

export default function Section({ children }: { children: React.ReactNode }) {
  return (
    <Card className="py-0">
      <CardContent className="px-4 py-2">{children}</CardContent>
    </Card>
  )
}

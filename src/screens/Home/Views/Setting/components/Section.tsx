import { Card, CardContent } from '@/components/ui/card'

export default function Section({ children }: { children: React.ReactNode }) {
  return (
    <Card className="border-border bg-card py-0">
      <CardContent className="px-4 py-2">{children}</CardContent>
    </Card>
  )
}

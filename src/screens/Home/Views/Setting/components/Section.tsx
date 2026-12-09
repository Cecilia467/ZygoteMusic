import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'


interface Props {
  title: string
  children: React.ReactNode | React.ReactNode[]
}

export default ({ title, children }: Props) => (
  <Card className="mb-5 gap-0 rounded-none border-border bg-card py-0 shadow-none">
    <CardHeader className="border-b border-border px-4 py-3">
      <CardTitle variant="h4" className="text-lg text-foreground">{title}</CardTitle>
    </CardHeader>
    <CardContent className="px-4 py-1">{children}</CardContent>
  </Card>
)

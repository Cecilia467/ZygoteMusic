import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'


interface Props {
  title: string
  children: React.ReactNode | React.ReactNode[]
}

export default ({ title, children }: Props) => (
  <Card className="mb-5 gap-0 rounded-none border-black/15 bg-white py-0 shadow-none dark:border-white/15 dark:bg-black">
    <CardHeader className="border-b border-black/10 px-4 py-3 dark:border-white/15">
      <CardTitle variant="h4" className="text-lg text-black dark:text-white">{title}</CardTitle>
    </CardHeader>
    <CardContent className="px-4 py-1">{children}</CardContent>
  </Card>
)

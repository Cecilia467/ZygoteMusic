import Progress from './Progress'

export default function ProgressBar(props: Omit<React.ComponentProps<typeof Progress>, 'full'>) {
  return <Progress {...props} full />
}

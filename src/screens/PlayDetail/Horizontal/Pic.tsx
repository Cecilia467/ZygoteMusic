import Artwork from '../components/Artwork'

export default function Pic({ componentId }: { componentId: string }) {
  return <Artwork componentId={componentId} landscape />
}

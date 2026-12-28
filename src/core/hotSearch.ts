import hotSearchState, { type Source } from '@/store/hotSearch/state'
import hotSearchActions from '@/store/hotSearch/action'
import musicSdk from '@/utils/musicSdk'

export const getList = async(source: Source): Promise<string[]> => {
  if (hotSearchState.sourceList[source]?.length) return hotSearchState.sourceList[source]
  if (!musicSdk[source]?.hotSearch) {
    hotSearchActions.setList(source, [])
    return []
  }
  return musicSdk[source]?.hotSearch.getList().catch((err: any) => {
    console.log(err)
    return { source, list: [] }
  // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
  }).then((data: { source: LX.OnlineSource, list: string[] }) => hotSearchActions.setList(source, data.list))
}

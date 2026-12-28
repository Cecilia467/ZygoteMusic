import hotSearchState, { type Source } from '@/store/hotSearch/state'
import hotSearchActions from '@/store/hotSearch/action'
import musicSdk from '@/utils/musicSdk'
import settingState from '@/store/setting/state'

export const getList = async(source: Source): Promise<string[]> => {
  if (source === 'bili' && !settingState.setting['bili.enable']) return []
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

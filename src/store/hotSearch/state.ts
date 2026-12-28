import musicSdk from '@/utils/musicSdk'

export declare type Source = LX.OnlineSource

type SourceLists = Partial<Record<Source, string[]>>

export interface InitState {
  sources: Source[]
  sourceList: SourceLists
}

const state: InitState = {
  sources: [],
  sourceList: {},
}

for (const source of musicSdk.sources) {
  if (!musicSdk[source.id as LX.OnlineSource]?.hotSearch) continue
  state.sources.push(source.id as LX.OnlineSource)
  state.sourceList[source.id as LX.OnlineSource] = []
}

export default state

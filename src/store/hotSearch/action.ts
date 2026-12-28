import state, { type Source } from './state'

const setList = (source: LX.OnlineSource, list: string[]): string[] => {
  const l = state.sourceList[source] = list.slice(0, 20)
  return l
}

export default {
  setList(source: Source, list: string[]) {
    return setList(source, list)
  },
  clearList(source: Source) {
    state.sourceList[source] = []
  },
}

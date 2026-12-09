export interface InitState {
  downloadList: LX.Download.ListItem[]
  isInitedList: boolean
}

const state: InitState = {
  downloadList: [],
  isInitedList: false,
}


export default state

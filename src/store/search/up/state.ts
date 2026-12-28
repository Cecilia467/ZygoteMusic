export interface UpItem {
  mid: string
  name: string
  sign: string
  fans: number
  videos: number
  face: string
  verified: boolean
  verifyDesc: string
  level: number
}

export interface ListInfo {
  list: UpItem[]
  total: number
  page: number
  maxPage: number
  limit: number
  key: string | null
}

export interface InitState {
  searchText: string
  listInfo: ListInfo
}

const state: InitState = {
  searchText: '',
  listInfo: {
    list: [],
    total: 0,
    page: 1,
    maxPage: 0,
    limit: 20,
    key: null,
  },
}

export default state

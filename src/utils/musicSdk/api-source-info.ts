// Support qualitys: 128k 320k flac wav
//
// 内置音源（kw/kg/tx/wy/mg）的能力表。
//
// 这张表是 `musicSdk.supportQuality` 的唯一来源（见 ./api-source.js），而
// `setApiSource()` 会把 `musicSdk.supportQuality[apiId]` 写入 `global.lx.qualityList`。
// 之前这里被清空后，内置音源的 `qualityList` 恒为 `{}`，导致：
// - `getPlayQuality()` 永远选不到 320k/flac（高音质设置失效）；
// - `assertApiSupport()` 对内置源恒为 false（跨源回退、本地歌曲在线补全全部被跳过）；
// - “我的列表”里在线歌曲被当成不支持而灰显。
//
// 内置音源 SDK 只负责解析自身源的歌曲链接（每个源各自走 `musicSdk[source].getMusicUrl`），
// 因此每个条目的 `supportQualitys` 只声明自身源；与用户脚本 init 时声明的
// `sources[source].qualitys` 语义一致。用户（自定义）音源的能力表仍由
// `src/core/init/userApi/index.ts` 在脚本初始化成功后写入 `global.lx.qualityList`，
// 不在此静态表中。
const builtinQualitys: LX.Quality[] = ['128k', '320k', 'flac', 'flac24bit']

const sources: Array<{
  id: string
  name: string
  disabled: boolean
  supportQualitys: Partial<Record<LX.OnlineSource, LX.Quality[]>>
}> = [
  {
    id: 'kw',
    name: '酷我音乐',
    disabled: false,
    supportQualitys: {
      kw: [...builtinQualitys],
    },
  },
  {
    id: 'kg',
    name: '酷狗音乐',
    disabled: false,
    supportQualitys: {
      kg: [...builtinQualitys],
    },
  },
  {
    id: 'tx',
    name: 'QQ音乐',
    disabled: false,
    supportQualitys: {
      tx: [...builtinQualitys],
    },
  },
  {
    id: 'wy',
    name: '网易音乐',
    disabled: false,
    supportQualitys: {
      wy: [...builtinQualitys],
    },
  },
  {
    id: 'mg',
    name: '咪咕音乐',
    disabled: false,
    supportQualitys: {
      mg: [...builtinQualitys],
    },
  },
]

export default sources

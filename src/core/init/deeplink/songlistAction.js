import { playSonglist } from './playSonglist'
import { dataVerify, sourceVerify } from './utils'

// const handleOpenSonglist = params => {
//   if (params.id) {
//     router[route.path == '/songList/detail' ? 'replace' : 'push']({
//       path: '/songList/detail',
//       query: {
//         source: params.source,
//         id: params.id,
//       },
//     })
//   } else if (params.url) {
//     router[route.path == '/songList/detail' ? 'replace' : 'push']({
//       path: '/songList/detail',
//       query: {
//         source: params.source,
//         id: params.url,
//       },
//     })
//   }
// }
// const openSonglist = () => {
//   return ({ paths, data }) => {
//     let songlistInfo = {
//       source: null,
//       id: null,
//       url: null,
//     }
//     if (data) {
//       songlistInfo = data
//     } else {
//       songlistInfo.source = paths[0]
//       songlistInfo.url = paths[1]
//     }

//     sourceVerify(songlistInfo.source)

//     songlistInfo = dataVerify([
//       { key: 'source', types: ['string'] },
//       { key: 'id', types: ['string', 'number'], max: 64 },
//       { key: 'url', types: ['string'], max: 500 },
//     ], songlistInfo)

//     if (!songlistInfo.id && !songlistInfo.url) throw new Error('id or url missing')
//     if (isShowPlayerDetail.value) setShowPlayerDetail(false)
//     handleOpenSonglist(songlistInfo)
//     focusWindow()
//   }
// }

const handlePlaySonglist = async({ paths, data }) => {
  let songlistInfo = {
    source: null,
    id: null,
    url: null,
    index: null,
  }
  const fromData = data != null
  if (data) {
    songlistInfo = data
  } else {
    songlistInfo.source = paths[0]
    songlistInfo.url = paths[1]
    songlistInfo.index = paths[2]
    if (songlistInfo.index != null) {
      songlistInfo.index = parseInt(songlistInfo.index)
      if (Number.isNaN(songlistInfo.index)) delete songlistInfo.index
    }
  }

  sourceVerify(songlistInfo.source)

  songlistInfo = dataVerify([
    { key: 'source', types: ['string'] },
    { key: 'id', types: ['string', 'number'], max: 64 },
    { key: 'url', types: ['string'], max: 500 },
    { key: 'index', types: ['number'], max: 1000000 },
  ], songlistInfo)

  if (!songlistInfo.id && !songlistInfo.url) throw new Error('id or url missing')

  // Path form has already been decoded by handleLinkAction; the JSON `data`
  // form has not. Decode it here once so playSonglist can use the value as-is.
  if (fromData) {
    const decodeValue = (value) => {
      if (value == null) return value
      try {
        return decodeURIComponent(String(value))
      } catch {
        return String(value)
      }
    }
    if (songlistInfo.id != null) songlistInfo.id = decodeValue(songlistInfo.id)
    if (songlistInfo.url != null) songlistInfo.url = decodeValue(songlistInfo.url)
  }

  await playSonglist(songlistInfo.source, songlistInfo.id ?? songlistInfo.url, songlistInfo.index)
}

export const handleSonglistAction = async(action, info) => {
  switch (action) {
    // case 'open':
    //   handleOpenSonglist(info)
    //   break
    case 'play':
      await handlePlaySonglist(info)
      break
    // default: throw new Error('Unknown action: ' + action)
  }
}
